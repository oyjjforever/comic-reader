<template>
  <!-- reader-host：卡片打开过渡的飞行目标矩形 = 阅读器覆盖层区域（use-media-card 取此边界） -->
  <div class="library-container reader-host">
    <resource-browser
      ref="resourceBrowserRef"
      :resource-paths="resourcePaths"
      :provide-tree="provideTree"
      :is-tree-display-leaf="isTreeDisplayLeaf"
      :search-tree="searchTree"
      :provide-list="mode === 'video' ? provideVideoList : undefined"
      :provide-favorites="provideFavorites"
      :namespace="namespace"
      :enable-highlights="mode === 'video'"
      :include-image-files="mode === 'book'"
      :random-loading="randomLoading"
      @random-open="openRandomMedia"
    >
      <template #card="{ item }">
        <unified-media-card
          :item="toMediaItem(item)"
          class="grid-item"
          :namespace="namespace"
          @open="openMedia"
        />
      </template>
    </resource-browser>

    <!-- 全屏阅读器覆盖层：书本打开过渡期间 Teleport 进内容舞台、从书位放大到
         全屏（舞台与覆盖层矩形一致，过渡结束归还原位，见 use-media-card 的
         flyStageEl）；沉浸式盖住模式下平时也 Teleport 到 body 钉在视口，
         直接盖住侧栏与顶部栏 -->
    <Teleport :to="overlayTarget || 'body'" :disabled="!overlayTarget">
      <div v-if="isOpen" class="reader-overlay" :class="{ 'immersive-cover': immersiveCover }">
        <reader-view
          :key="currentItem?.path"
          v-bind="
            readerMode === 'file'
              ? { filePath: encodeURIComponent(currentItem?.path || '') }
              : { folderPath: encodeURIComponent(currentItem?.path || '') }
          "
          :module="namespace"
          :has-next="hasNext"
          :has-prev="hasPrev"
          @close="handleCloseMedia"
          @next="nextMedia"
          @prev="prevMedia"
        />
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts" name="library">
import type { FolderInfo } from '@/typings/file'
import { toMediaItem, type MediaItem } from '@/typings/media'
import UnifiedMediaCard from '@renderer/components/unified-media-card.vue'
import ResourceBrowser from '@renderer/components/resource-browser.vue'
import ReaderView from '@renderer/views/reader/index.vue'
import { useMediaOpen } from '@renderer/composables/use-media-open'
import { flyStageEl, flyBookClose, flyDiscClose } from '@renderer/composables/use-media-card'
import { immersiveCover } from '@renderer/views/reader/reader-state'
import { useSettingStore } from '@renderer/plugins/store'
import {
  ensureSnapshot,
  getSnapshotChildren,
  getSnapshotLeafState,
  searchSnapshot,
  type TreeSearchResult
} from '@renderer/utils/full-tree'

const route = useRoute()
const settingStore = useSettingStore()

// ===== 阅读器 overlay 挂载点 =====
// 飞行动画期间进内容舞台（flyStageEl）；沉浸式盖住模式下平时 Teleport 到
// body 钉在视口；其余时间原地待在内容区。库视图被 keep-alive 切走时
// 收回原地（跟随库视图进缓存容器），避免钉在视口的 overlay 浮在别的页面上
const libActive = ref(true)
onActivated(() => (libActive.value = true))
onDeactivated(() => (libActive.value = false))
const overlayTarget = computed(
  () => flyStageEl.value || (immersiveCover.value && libActive.value ? 'body' : null)
)

// 同一组件服务 book/video 两个路由，按路由名区分行为
const mode = computed(() => (route.name === 'video' ? 'video' : 'book'))
const namespace = computed(() => mode.value)

const resourcePaths = computed(() =>
  mode.value === 'video'
    ? settingStore.setting.videoResourcePaths || []
    : settingStore.setting.resourcePaths || []
)

// ===== 数据提供者 =====
// 目录树走主进程缓存快照（library 挂载时后台预热，外部文件变动由 watcher 增量同步）。
// 快照未就绪（冷启动首帧）先等缓存文件水合（毫秒级）再取一次；仍未命中（无缓存/扫描中/
// 缓存不可用）才回退逐层 IPC——尽量让整棵树来自同一份数据，排序/路径/显示叶口径才一致
const noLeaf = computed(() => mode.value === 'book')
const provideTree = async (rootPath: string, opts?: { rescan?: boolean }) => {
  // App 内目录操作后（改名/移动/删除）：先让主进程确定性补丁（不等 watcher 防抖）。
  // 必须用它的返回值——渲染层快照要等 onUpdated 通知才重取，此刻还是旧的
  if (opts?.rescan) {
    const patched = await window.treeCache
      .rescanDir(namespace.value, rootPath, noLeaf.value)
      .catch(() => null)
    if (patched) return patched
  }
  const hit = getSnapshotChildren(namespace.value, rootPath, noLeaf.value)
  if (hit) return hit
  await ensureSnapshot(namespace.value, (resourcePaths.value || []).filter(Boolean))
  const retry = getSnapshotChildren(namespace.value, rootPath, noLeaf.value)
  if (retry) return retry
  return await window.media.getFolderTree(rootPath, noLeaf.value)
}

// 收藏分组节点的显示叶判定（快照已知才给结论；未知按可展开兜底）
const isTreeDisplayLeaf = (fullPath: string) =>
  getSnapshotLeafState(namespace.value, fullPath, noLeaf.value)

// 顶栏搜索同时搜左侧树：在快照里找树上显示的节点（快照未就绪返回 null，侧栏保持普通树）
const searchTree = (keyword: string, limit: number): TreeSearchResult | null =>
  searchSnapshot(namespace.value, keyword, noLeaf.value, limit)

// 后台预热树缓存：读本地缓存秒回（顺带在主进程启动 watcher）；无缓存触发一次
// 主进程全量扫描（秒级）。roots/模块变化（设置里改目录、切书架/视频）时重预热
watch(
  [namespace, resourcePaths],
  ([ns, paths]) => {
    void ensureSnapshot(ns, (paths || []).filter(Boolean))
  },
  { immediate: true }
)

// 预热阅读器的按需加载 chunk（视频 / PDF / EPUB，见 views/reader/index.vue）：书架挂载几秒后、
// 主线程空闲时读进来，首次打开这三类作品不吃加载延迟。让出前 3 秒是因为那正是首屏
// 数据与封面最忙的时候，读取 + 执行这几个 chunk 要占一段主线程
const READER_PREFETCH_DELAY_MS = 3000
const READER_PREFETCH_IDLE_TIMEOUT_MS = 5000
let readerPrefetchTimer: number | undefined
onMounted(() => {
  readerPrefetchTimer = window.setTimeout(
    () =>
      window.requestIdleCallback(
        () => {
          void import('@renderer/views/reader/type/video/index.vue').catch(() => {})
          void import('@renderer/views/reader/type/pdf.vue').catch(() => {})
          void import('@renderer/views/reader/type/epub.vue').catch(() => {})
        },
        { timeout: READER_PREFETCH_IDLE_TIMEOUT_MS }
      ),
    READER_PREFETCH_DELAY_MS
  )
})
onBeforeUnmount(() => window.clearTimeout(readerPrefetchTimer))
const provideVideoList = async (folderPath: string) => {
  return await window.media.getFiles(folderPath, undefined, undefined, 'video')
}
const provideFavorites = async () => {
  const favorites = await window.favorite.getFavorites('id DESC', mode.value)
  const promises = favorites.map(async (fav) => {
    try {
      // book 收藏是文件夹，video 收藏是文件
      if (mode.value === 'book') {
        const info = await window.media.getFolderInfo(fav.fullPath)
        // 对tags进行处理，确保是数字数组
        fav.tags = fav.tags?.split(',').map(Number) || []
        return info ? { ...fav, ...info, isBookmarked: true } : null
      }
      const info = await window.media.getFileInfo(fav.fullPath)
      return info ? { ...info, isBookmarked: true } : null
    } catch (e) {
      console.warn(`Failed to load favorite: ${fav.fullPath}`, e)
      return null
    }
  })
  const results = await Promise.all(promises)
  return results.filter(Boolean) as FolderInfo[]
}

const resourceBrowserRef = ref()

// ===== 随机 =====
// 两级随机：从资源根开始随机游走——每层随机选一个子目录，直到无子目录（叶子），
// 每次随机只花树深几次目录请求，无需预建全量树。
// 落点按模块区分：书架=叶子文件夹（作品）；视频=叶子目录内随机一个视频文件（随机到文件级）。
// 落点无内容（空目录/无视频）时整条重来，最多 3 次；带排除集（未读随机）时放宽到 15 次。
// 收藏/历史/下载视图优先从当前网格随机，列表为空回退全库游走
const randomWalkItem = async (exclude?: Set<string>): Promise<MediaItem | null> => {
  const roots = [...resourcePaths.value].filter(Boolean)
  if (roots.length === 0) return null

  const walkOnce = async (): Promise<string> => {
    let current = roots[Math.floor(Math.random() * roots.length)]
    // 防御性深度上限，正常库 2~4 层就会落到叶子
    for (let depth = 0; depth < 20; depth++) {
      let children: FolderInfo[] = []
      try {
        children = await window.media.getFolderTree(current, false)
      } catch {
        break
      }
      if (children.length === 0) break
      current = children[Math.floor(Math.random() * children.length)].fullPath
    }
    return current
  }

  let result: MediaItem | null = null
  const maxAttempts = exclude ? 15 : 3
  for (let attempt = 0; attempt < maxAttempts && !result; attempt++) {
    const path = await walkOnce()
    const name = path.split(/[\\/]/).pop() || path
    try {
      if (mode.value === 'video') {
        // 视频模块：叶子目录内随机一个视频文件，播放器按单文件打开；
        // 排除集命中时在同目录剩余文件里随机（整条重走会浪费已走到位的好落点）
        const files = await window.media.getFiles(path, undefined, undefined, 'video')
        const pool = exclude
          ? files.filter((f: any) => !exclude.has(f.fullPath))
          : files
        if (pool.length > 0) {
          const file = pool[Math.floor(Math.random() * pool.length)]
          result = {
            id: file.fullPath,
            kind: 'video',
            source: 'local',
            title: file.name,
            path: file.fullPath,
            videoPath: file.fullPath,
            fileCount: files.length
          }
        }
      } else {
        // 已读的文件夹路径直接命中排除，省一次 getFolderInfo
        if (exclude?.has(path)) continue
        const info = await window.media.getFolderInfo(path)
        if (info && info.contentType !== 'empty') {
          result = {
            id: path,
            kind: 'comic',
            source: 'local',
            title: info.name || name,
            path,
            coverPath: info.coverPath,
            fileCount: info.fileCount
          }
        }
      }
    } catch {
      /* 该落点信息获取失败，重走一条 */
    }
  }
  return result
}

const provideRandomItem = randomWalkItem

// 未读随机：浏览历史（按模块过滤）没有记录过的作品。"已读"以 browse_history
// 为准（卡片点击与随机打开都会写入；该表按设置上限裁剪，超出的旧记录会被
// 清理，对未读随机的实际影响只是极早以前读过的作品可能再次出现）
const randomUnreadItem = async (): Promise<MediaItem | null> => {
  try {
    const records = await window.browseHistory.getBrowseHistory(1000000, namespace.value)
    return await randomWalkItem(new Set(records.map((r: any) => r.fullPath)))
  } catch (e) {
    console.warn('读取浏览历史失败，未读随机退化为全范围', e)
    return randomWalkItem()
  }
}

// 随机打开也计入浏览历史：卡片点击本就记录，不记的话未读随机会反复喂同一部
const onRandomOpen = (item: MediaItem) => {
  void window.browseHistory.addBrowseHistory(item.path || '', namespace.value).catch((e) => {
    console.error('记录浏览历史失败:', e)
  })
}

// 收藏内随机：从收藏表随机挑一条并取详情，路径失效（已被移动/删除）时换一条重试
const randomFavoriteItem = async (): Promise<MediaItem | null> => {
  const favorites = await window.favorite.getFavorites('id DESC', mode.value)
  if (!favorites || favorites.length === 0) return null
  for (let attempt = 0; attempt < Math.min(5, favorites.length); attempt++) {
    const fav = favorites[Math.floor(Math.random() * favorites.length)]
    try {
      const info =
        mode.value === 'video'
          ? await window.media.getFileInfo(fav.fullPath)
          : await window.media.getFolderInfo(fav.fullPath)
      if (info) return toMediaItem({ ...info, isBookmarked: true })
    } catch {
      /* 详情获取失败（路径可能已失效），换一条 */
    }
  }
  return null
}

// ===== 打开分发 + 阅读器 overlay 状态 =====
const {
  isOpen,
  currentItem,
  readerMode,
  hasNext,
  hasPrev,
  openMedia,
  openRandomMedia,
  randomLoading,
  closeMedia,
  nextMedia,
  prevMedia
} = useMediaOpen({
  getList: () =>
    (resourceBrowserRef.value?.getFilterRows() || []).map((folder: FolderInfo) =>
      toMediaItem(folder)
    ),
  getRandomItem: provideRandomItem,
  getRandomFavoriteItem: randomFavoriteItem,
  getRandomUnreadItem: randomUnreadItem,
  onRandomOpen
})

// ===== 关闭阅读器：按卡片类型走对应倒放 =====
// 按当前作品路径回查网格里的卡片（data-media-path）；卡片不在 DOM（虚拟滚动
// 离屏、随机打开等）则直接关闭不走动画。光盘卡走盘片倒放（盒子原地不动，
// 黑洞收拢 + 盘缩回 + 合封面），书本卡走原地合书（内容缩回书位 + 封面合上）。
// isStillClosing 防飞行途中点击穿透网格重新打开其它作品时误卸载新阅读器
const handleCloseMedia = () => {
  const path = currentItem.value?.path
  const cardEl = path
    ? document.querySelector<HTMLElement>(
        `.reader-host [data-media-path="${CSS.escape(path)}"]`
      )
    : null
  if (!cardEl) {
    closeMedia()
    return
  }
  const stillClosing = () => isOpen.value && currentItem.value?.path === path
  if (cardEl.querySelector('.cd-disc')) {
    flyDiscClose(cardEl, closeMedia, stillClosing)
  } else {
    flyBookClose(cardEl, closeMedia, stillClosing)
  }
}
</script>

<style lang="scss" scoped>
.library-container {
  height: 100%;
  width: 100%;
  position: relative;
}

.reader-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 100;
  background: #000;

  /* 沉浸式（盖住式）：Teleport 到 body 后 fixed 钉在视口盖住侧栏与顶部栏；
     飞行期间在内容舞台内（transform 祖先）时 fixed 退化为相对舞台锚定，
     舞台矩形即视口矩形，两种锚定位置一致 */
  &.immersive-cover {
    position: fixed;
    inset: 0;
    z-index: 2000;
  }
}
</style>
