<template>
  <div class="home-container">
    <header class="navbar">
      <div class="sidebar-header">
        <div class="sidebar-title-section">
          <div class="view-mode-toggle">
            <n-button-group size="small">
              <n-button
                size="small"
                @click="toggleSidebar"
                class="sidebar-toggle"
                :disabled="['history', 'downloads', 'highlights'].includes(currentViewMode)"
              >
                <template #icon>
                  <n-icon
                    :component="isSidebarHidden ? ArrowNext24Regular : ArrowPrevious24Regular"
                  />
                </template>
              </n-button>
              <n-button
                :type="currentViewMode === 'folders' ? 'primary' : 'default'"
                @click="currentViewMode = 'folders'"
              >
                本地目录
              </n-button>
              <n-button
                :type="currentViewMode === 'favorites' ? 'primary' : 'default'"
                @click="currentViewMode = 'favorites'"
              >
                我的收藏
              </n-button>
              <n-button
                v-if="enableHighlights"
                :type="currentViewMode === 'highlights' ? 'primary' : 'default'"
                @click="currentViewMode = 'highlights'"
              >
                精彩片段
              </n-button>
              <n-button
                :type="currentViewMode === 'history' ? 'primary' : 'default'"
                @click="currentViewMode = 'history'"
              >
                浏览历史
              </n-button>
              <n-button
                :type="currentViewMode === 'downloads' ? 'primary' : 'default'"
                @click="currentViewMode = 'downloads'"
              >
                最近下载
              </n-button>
            </n-button-group>
          </div>
        </div>
      </div>
      <div class="navbar-center">
        <n-input
          v-model:value="search.keyword"
          type="text"
          placeholder="搜索左侧目录与右侧作品..."
          clearable
          class="search-input"
          @input="handleSearchInput"
          @clear="handleSearchClear"
        >
          <template #prefix>
            <n-icon :component="SearchIcon" />
          </template>
        </n-input>
      </div>
      <div class="navbar-right">
        <n-button size="small" type="success" @click="onRefreshClick">刷新</n-button>
        <!-- 随机：主按钮=全范围随机；下拉=未读/收藏内/本页内随机 -->
        <n-button-group size="small">
          <n-button
            size="small"
            :loading="randomLoading"
            :disabled="currentViewMode === 'highlights'"
            title="全范围随机（未读/收藏/本页内随机见下拉箭头）"
            @click="emit('randomOpen', 'all')"
          >
            <template #icon><n-icon :component="DiceOutline" /></template>
            随机
          </n-button>
          <n-dropdown
            trigger="click"
            :options="randomScopeOptions"
            @select="(key: string) => emit('randomOpen', key as RandomScope)"
          >
            <n-button
              size="small"
              :disabled="currentViewMode === 'highlights' || randomLoading"
              class="random-scope-trigger"
              title="选择随机范围"
            >
              <n-icon :component="ChevronDown" size="14" />
            </n-button>
          </n-dropdown>
        </n-button-group>
        <n-button
          v-if="['favorites', 'history', 'downloads'].includes(currentViewMode)"
          size="small"
          type="error"
          @click="handleClearData"
        >
          清空
        </n-button>
        <n-dropdown trigger="click" :options="visibleSortOptions" @select="onSort">
          <n-button size="small">
            <template #icon><n-icon :component="ArrowSortDownLines24Regular" /></template>
            排序
          </n-button>
        </n-dropdown>
      </div>
    </header>

    <main class="main-content" v-if="resourcePaths && resourcePaths.length > 0">
      <!-- 精彩片段：左右分栏布局 -->
      <highlights-view
        v-if="enableHighlights && currentViewMode === 'highlights'"
        ref="highlightsRef"
        :search-keyword="search.keyword"
      />

      <template v-else>
        <aside class="sidebar" :class="{ 'sidebar-hidden': isSidebarHidden }">
          <div class="sidebar-content">
            <!-- 搜索结果树（顶栏关键字驱动，数据来自树缓存快照）：资源根 → 命中节点的祖先链 → 命中节点。
                 受控展开：容器全展开使命中可见，命中节点默认折叠、可手动展开（on-load 取真实子目录）；
                 无结果时让位空态 -->
            <template v-if="isTreeSearching">
              <n-tree
                v-if="searchTreeData.length"
                :data="searchTreeData"
                :node-props="nodeProps"
                :on-load="handleTreeLoad"
                key-field="treeKey"
                label-field="name"
                block-line
                class="folder-tree"
                :selected-keys="tree.currentKey ? [tree.currentKey] : []"
                :expanded-keys="searchExpandedKeys"
                :render-label="renderTreeNode"
                :indent="20"
                @update:expanded-keys="onSearchTreeExpandedUpdate"
              />
              <div v-else class="tree-search-empty">未找到匹配的文件夹</div>
              <div v-if="treeSearchTruncated" class="tree-search-more">
                仅显示前 {{ TREE_SEARCH_LIMIT }} 条，请输入更精确的关键词
              </div>
            </template>

            <!-- 目录树骨架：首份数据到位前用纯色行占位。此时不渲染 n-tree，否则会先
                 露出它的 "No Data" 空态（资源根总会产出节点，data 为空只可能是还没加载） -->
            <div
              v-else-if="currentViewMode === 'folders' && tree.data.length === 0"
              class="tree-skeleton"
              aria-hidden="true"
            >
              <div v-for="i in SKELETON_ROWS" :key="i" class="tree-skeleton__row"></div>
            </div>

            <!-- 文件夹树视图（treeKey 作 key：收藏分组内节点与原树同路径，用 bm: 前缀避免重复 key） -->
            <n-tree
              v-else-if="currentViewMode === 'folders'"
              :data="tree.data"
              :node-props="nodeProps"
              :on-load="handleTreeLoad"
              key-field="treeKey"
              label-field="name"
              block-line
              class="folder-tree"
              :selected-keys="tree.currentKey ? [tree.currentKey] : []"
              :default-expanded-keys="defaultExpandedTreeKeys"
              :render-label="renderTreeNode"
              :indent="20"
            />

            <!-- 标签树视图 -->
            <div v-else-if="currentViewMode === 'favorites'" class="tag-tree-view">
              <div class="tag-filter-header">
                <h4 class="tag-filter-title">
                  标签筛选
                  <n-tooltip trigger="hover">
                    左键单选，右键多选
                    <template #trigger>
                      <n-icon :component="QuestionCircle24Regular" size="12" />
                    </template>
                  </n-tooltip>
                </h4>

                <div class="tag-filter-controls">
                  <n-button size="tiny" @click="openTagManager"> 管理 </n-button>
                  <n-button size="tiny" @click="toggleAllTags">
                    {{ allTagsSelected ? '取消全选' : '全选' }}
                  </n-button>
                </div>
              </div>
              <div class="tag-filter-list">
                <div v-if="tags.length === 0" class="empty-tags">暂无标签</div>
                <div v-else>
                  <!-- 统一标签列表 -->
                  <div class="tag-items">
                    <div
                      v-for="tag in tags"
                      :key="tag.id"
                      class="tag-item"
                      :class="{ 'tag-selected': selectedTagIds.includes(tag.id) }"
                      @click="handleTagLeftClick(tag)"
                      @contextmenu.prevent="handleTagRightClick(tag, $event)"
                    >
                      <div class="tag-item-content">
                        <n-icon
                          :component="tag.type === 'folder' ? Folder24Regular : Tag20Regular"
                          class="folder-icon"
                          :size="16"
                        />

                        <span class="tag-label">{{ tag.label }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <section class="content-area">
          <!-- 最近下载的筛选 tag：全部 / 未读（未读 = 不在同模块浏览历史中） -->
          <div v-if="currentViewMode === 'downloads'" class="view-filter-bar">
            <n-tag
              size="small"
              checkable
              :checked="downloadFilter === 'all'"
              @update:checked="setDownloadFilter('all')"
            >
              全部
            </n-tag>
            <n-tag
              size="small"
              checkable
              :checked="downloadFilter === 'unread'"
              @update:checked="setDownloadFilter('unread')"
            >
              未读{{ unreadDownloadCount > 0 ? ` ${unreadDownloadCount}` : '' }}
            </n-tag>
          </div>
          <!-- 加载骨架：纯色卡片位占位（原先是一层带模糊的遮罩 + 菊花，首屏从未真正显示过）。
               与下面的 .grid-view 同在 .content-area 第 2 行的同一格：网格挂载后骨架盖在它上面，
               捂到封面就绪（isGridSkeletonHeld）再淡出（见 fadeOutGridSkeleton） -->
          <div
            v-if="showGridSkeleton || isGridSkeletonHeld || gridSkeletonLeaving"
            ref="gridSkeletonEl"
            class="grid-skeleton"
            :class="{ 'is-leaving': gridSkeletonLeaving }"
            aria-hidden="true"
          >
            <div v-for="i in SKELETON_CARDS" :key="i" class="grid-skeleton__card"></div>
          </div>
          <div
            v-if="!showGridSkeleton"
            ref="gridViewEl"
            class="grid-view"
            :class="{ 'fade-top': !gridAtTop, 'fade-bottom': !gridAtBottom }"
          >
            <div v-if="grid.filterRows.length === 0" class="empty-data-state">
              <n-empty description="没有找到匹配的内容"> </n-empty>
            </div>
            <responsive-virtual-grid
              ref="virtualGridRef"
              :items="grid.filterRows"
              key-field="fullPath"
              :overscan="3"
              :min-item-width="minItemWidth"
              :max-item-width="maxItemWidth"
              :aspect-ratio="aspectRatio"
              :gap="gridGap"
              @scroll="handleScroll"
            >
              <template #default="{ item }">
                <div
                  style="width: 100%; height: 100%"
                  @contextmenu="(e) => handleContextMenu(e, item)"
                  @click="handleCardClick(item, $event)"
                  :class="{
                    'selected-card': isMultiSelectMode && isCardSelected(item),
                    'multi-selecting': isMultiSelectMode,
                    'bookmarked-card': isMultiSelectMode && item.isBookmarked
                  }"
                >
                  <slot name="card" :item="item" />
                </div>
              </template>
            </responsive-virtual-grid>
          </div>
        </section>
      </template>
    </main>

    <div v-else class="empty-state">
      <n-empty description="请先在设置中配置资源路径">
        <template #extra>
          <n-button @click="handleSettingClick" type="primary"> 前往设置 </n-button>
        </template>
      </n-empty>
    </div>

    <!-- 标签对话框 -->
    <tag-dialog
      v-if="tagDialogObject.show"
      v-model:show="tagDialogObject.show"
      :media="tagDialogObject.data"
      :mode="tagDialogObject.mode"
      :namespace="namespace"
      @change="onTagsChange"
      @confirm="onTagsConfirm"
    />

    <!-- 分享对话框 -->
    <share-dialog
      v-if="shareDialogObject.show"
      v-model:show="shareDialogObject.show"
      :candidates="shareDialogObject.candidates"
      :keyword="shareDialogObject.keyword"
      :file-name="shareDialogObject.fileName"
      :loading="shareDialogObject.loading"
      @select="onShareCandidate"
      @search="onShareDialogSearch"
    />

    <!-- 移动对话框 -->
    <move-dialog
      ref="moveDialogRef"
      v-model:show="moveDialogObject.show"
      :namespace="namespace"
      :resource-paths="resourcePaths"
      :provide-tree="provideTree"
      :items="moveDialogObject.items"
      :invalid-destinations="moveDialogObject.invalidDestinations"
      :moving="moveDialogObject.moving"
      @confirm="handleMoveConfirm"
      @tree-changed="onMoveDialogTreeChanged"
    />
  </div>
</template>

<script setup lang="ts">
import type { FolderInfo } from '@/typings/file'
import {
  buildSearchTree,
  type SearchTreeNode,
  type TreeSearchResult
} from '@renderer/utils/full-tree'
import { isImageFilePath } from '@/typings/media'
import ResponsiveVirtualGrid from '@renderer/components/responsive-virtual-grid.vue'
import TagDialog from '@renderer/components/tag-dialog.vue'
import ShareDialog from '@renderer/components/share-dialog.vue'
import MoveDialog from '@renderer/components/move-dialog.vue'
import HighlightsView from '@renderer/components/highlights-view.vue'
import ContextMenu from '@imengyu/vue3-context-menu'
import {
  Bookmark as BookmarkIcon,
  Search as SearchIcon,
  Folder as FolderIcon,
  DiceOutline,
  ChevronDown
} from '@vicons/ionicons5'
import {
  ArrowSortDownLines24Regular,
  QuestionCircle24Regular,
  Folder24Regular,
  Tag20Regular,
  ArrowNext24Regular,
  ArrowPrevious24Regular,
  SquareMultiple24Regular,
  BookmarkAdd24Regular,
  BookmarkOff24Filled,
  TagLock24Regular,
  TagMultiple24Regular,
  NotepadEdit20Regular,
  FolderOpen24Regular,
  FolderArrowRight24Regular,
  Delete24Filled,
  Share24Regular,
  Copy24Regular,
  Rename20Regular
} from '@vicons/fluent'
import { NButton, NIcon, NButtonGroup, NInput, useMessage, useDialog } from 'naive-ui'
import { debounce } from 'lodash'
import { ref, reactive, onMounted, onBeforeUnmount, watch, nextTick, h } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSettingStore } from '@renderer/plugins/store'
import { queue } from '@renderer/plugins/store/downloadQueue'
import siteUtils from '@renderer/plugins/site-utils/index.js'
import { extractShareKeyword, normalizeForMatch } from '@renderer/utils/share-match'
import {
  prefersReducedMotion,
  revealBootSplash
} from '@renderer/utils/boot-splash'
import type { RandomScope } from '@renderer/composables/use-media-open'

interface ResourceBrowserProps {
  resourcePaths: string[]
  // 数据提供者
  // opts.rescan：App 内目录操作（改名/移动/删除）后的重取口径——提供方负责先让树缓存
  // 确定性补丁再返回，且与懒加载同一套显示口径（如书架过滤叶子/标显示叶）
  provideTree: (rootPath: string, opts?: { rescan?: boolean }) => Promise<any[]>
  /**
   * 树节点的显示叶判定（不渲染展开箭头）。同步判定；未知（如快照未就绪/路径不在树内）
   * 返回 null——按可展开兜底，展开时触发 on-load 懒加载。收藏分组节点用（它们无 children 信息）
   */
  isTreeDisplayLeaf?: (fullPath: string) => boolean | null
  /**
   * 左侧目录树搜索（顶栏搜索框驱动）：按名称在树缓存快照里找树上显示的节点。
   * 返回扁平命中（含祖先链）；快照未就绪返回 null——侧栏保持普通树
   */
  searchTree?: (keyword: string, limit: number) => TreeSearchResult | null
  provideList?: (folderPath: string) => Promise<FolderInfo[]>
  provideFavorites: () => Promise<FolderInfo[]>
  // 行为
  buildContextMenu?: (e: MouseEvent, item: FolderInfo) => void
  // 排序选项
  sortOptions?: Array<{ label: string; key: string }>
  // 虚拟网格参数（与 responsive-virtual-grid 对齐）
  minItemWidth?: number
  maxItemWidth?: number
  aspectRatio?: number
  gridGap?: number
  // 命名空间，用于区分不同模块的标签集合
  namespace?: string
  // 是否启用「精彩片段」视图（视频模块专用）
  enableHighlights?: boolean
  // 文件夹模块是否同时列出目录下的单独图片文件（书架用，支持单图封面与阅读）
  includeImageFiles?: boolean
  // 随机池扫描中（随机按钮 loading）
  randomLoading?: boolean
}

const props = withDefaults(defineProps<ResourceBrowserProps>(), {
  sortOptions: () => [
    { label: '名称升序', key: 'name_asc' },
    { label: '名称降序', key: 'name_desc' },
    { label: '创建时间升序', key: 'createTime_asc' },
    { label: '创建时间降序', key: 'createTime_desc' },
    { label: '评分从高到低', key: 'rating_desc' },
    { label: '评分从低到高', key: 'rating_asc' }
  ],
  minItemWidth: 160,
  maxItemWidth: 250,
  aspectRatio: 0.85,
  gridGap: 10,
  namespace: 'default',
  enableHighlights: false,
  randomLoading: false
})

const message = useMessage()
const dialog = useDialog()
const emit = defineEmits<{ randomOpen: [scope: RandomScope] }>()

// 随机范围下拉：收藏内随机（收藏表）；本页内随机（当前网格，空列表时禁用）
// 随机范围下拉：未读随机（排除浏览历史里打开过的）；收藏内随机（收藏表）；
// 本页内随机（当前网格，空列表时禁用）
const randomScopeOptions = computed(() => [
  { label: '未读随机', key: 'unread' },
  { label: '收藏内随机', key: 'favorites' },
  { label: '本页内随机', key: 'page', disabled: grid.filterRows.length === 0 }
])
const router = useRouter()
const settingStore = useSettingStore()
// 浏览历史/最近下载视图不提供评分排序（这两类视图保持最近优先的默认顺序）
const visibleSortOptions = computed(() =>
  ['history', 'downloads'].includes(currentViewMode.value)
    ? props.sortOptions.filter((o) => !o.key.startsWith('rating'))
    : props.sortOptions
)
const _isSidebarHidden = ref(false)
const initialViewMode = settingStore.setting.defaultViewMode || 'favorites'
const currentViewMode = ref<'folders' | 'favorites' | 'history' | 'downloads' | 'highlights'>(
  initialViewMode === 'highlights' && !props.enableHighlights ? 'favorites' : initialViewMode
)
// 精彩片段视图引用（用于刷新）
const highlightsRef = ref()
// 顶栏搜索同时驱动左侧目录树：树搜索关键字（与 search.keyword 同步，走同一防抖节拍）
const treeSearchKeyword = ref('')
// 搜索时点过左侧命中节点 → 右侧暂不按关键字过滤（显示所点目录的全部内容）；
// 修改/清空关键字、切换视图时恢复过滤
const gridFilterSuspended = ref(false)
watch(currentViewMode, () => {
  toggleMultiSelectMode(false)
  grid.filterRows = grid.rows = []
  gridFilterSuspended.value = false
  refresh()
})
// 性能优化
const isLoading = ref(false)
const loadingMore = ref(false)
const hasMore = ref(true)
const virtualGridRef = ref()
const isGridReady = ref(false)

// 标签筛选加载状态
const isTagFilterLoading = ref(false)

// 网格加载骨架的显示条件：数据加载中；或收藏视图首次加载——标签筛选的数据是异步补的，
// 这段时间网格还是空的，不盖住会先露出"没有找到匹配的内容"。已有内容时再次筛选
// 维持原样，不闪骨架
const showGridSkeleton = computed(
  () => isLoading.value || (isTagFilterLoading.value && grid.filterRows.length === 0)
)
// 骨架占位块数量：够铺满大窗口（约 8 列 × 6 行的卡片、36 行目录），多出的被裁掉不绘制。
// 与 index.html 启动画面的数量一致，两者交接时占位才对得上
const SKELETON_ROWS = 36
const SKELETON_CARDS = 48

// 网格骨架 → 网格的过渡：网格挂到骨架原来的位置后，骨架盖在它上面原地淡出（约 150ms）再移除
// （目录树不做：骨架行很淡，直接换看不出接缝）。
// 按实际呈现的帧数推进，而不是墙上时钟：内容要等 GPU 画完才有新帧，中间一卡就是几百毫秒，
// 按时钟走的 CSS 动画会在画面还停在旧帧的时候就跑完。淡出只减不增、卡顿后接着淡——
// 不能在卡顿恢复时从头重淡：封面已经露出来之后再把骨架拉回不透明，看到的就是内容暗闪一下
// （首屏出帧成簇，封面出现后还会再卡两三次）。也不让网格自己淡入——那要在首帧把 3D 卡片
// 压平重新栅格化，而且淡入一开始、骨架下面露出的是空画布
const SKELETON_FADE_FRAMES = 9
const SKELETON_FADE_WATCHDOG_MS = 3000
const gridSkeletonEl = ref<HTMLElement>()
const gridSkeletonLeaving = ref(false)
let gridSkeletonFadeFrame = 0
let gridSkeletonFadeWatchdog = 0

// 数据到位后先把骨架捂住，等详情落到卡片上、封面图解码完再淡出（isGridSkeletonHeld）。
// 不捂的话骨架一撤，露出来的是一排深色的"加载中"卡面：首屏出帧成簇，要等几百毫秒
// 封面才接上，中间就是一段发暗的卡片。只捂"详情渐进补全"这一条链路（fetchGridData 调
// holdGridSkeletonUntil），并且有上限——详情多 / 磁盘慢时到点就撤，不让骨架赖着
const SKELETON_HOLD_MAX_MS = 500
const SKELETON_HOLD_COVER_WAIT_MS = 250
const isGridSkeletonHeld = ref(false)
// 待用的捂住（fetchGridData 登记，数据到位时取用）与正在显示的那一次（回调靠对象身份
// 判断自己是否已被新一轮加载作废——不能用全局序号：连点目录时后一次登记会把序号顶掉，
// 正在显示的那次就被误判成作废，骨架再也撤不掉）
let pendingGridSkeletonHold: { released: Promise<void> } | null = null
let activeGridSkeletonHold: { released: Promise<void> } | null = null

/** 等网格里此刻已挂出的封面图解码完（隔两张 rAF：等详情落到卡片上、<img> 挂出来） */
function waitForGridCovers(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const pending = [
          ...(gridViewEl.value?.querySelectorAll<HTMLImageElement>('img.cover-image') ?? [])
        ].filter((img) => !img.complete)
        if (pending.length === 0) {
          resolve()
          return
        }
        // 单张封面迟迟不加载（冷缓存读原图等）时不一直等
        const timer = window.setTimeout(resolve, SKELETON_HOLD_COVER_WAIT_MS)
        let left = pending.length
        const done = (): void => {
          if (--left <= 0) {
            clearTimeout(timer)
            resolve()
          }
        }
        for (const img of pending) {
          img.addEventListener('load', done, { once: true })
          img.addEventListener('error', done, { once: true })
        }
      })
    )
  })
}

function holdGridSkeletonUntil(details: Promise<void>): void {
  const cap = new Promise<void>((resolve) => window.setTimeout(resolve, SKELETON_HOLD_MAX_MS))
  pendingGridSkeletonHold = {
    released: Promise.race([details.then(() => waitForGridCovers()), cap]).catch(() => {})
  }
}

function fadeOutGridSkeleton(): void {
  const el = gridSkeletonEl.value
  if (!el) {
    gridSkeletonLeaving.value = false
    return
  }
  let frames = 0
  const tick = () => {
    // 骨架已经不在页面里（组件卸载）：停止
    if (!el.isConnected) return
    frames++
    const t = Math.min(1, frames / SKELETON_FADE_FRAMES)
    el.style.opacity = String(1 - t)
    if (t < 1) {
      gridSkeletonFadeFrame = requestAnimationFrame(tick)
    } else {
      gridSkeletonLeaving.value = false
    }
  }
  gridSkeletonFadeFrame = requestAnimationFrame(tick)
  // rAF 不来（窗口被完全遮挡等）时的兜底：骨架不能一直盖着网格
  gridSkeletonFadeWatchdog = window.setTimeout(
    () => (gridSkeletonLeaving.value = false),
    SKELETON_FADE_WATCHDOG_MS
  )
}

function cancelGridSkeletonFade(): void {
  cancelAnimationFrame(gridSkeletonFadeFrame)
  clearTimeout(gridSkeletonFadeWatchdog)
  if (gridSkeletonEl.value) gridSkeletonEl.value.style.opacity = ''
}

// 开始淡出；系统开了"减少动画"时不留过渡，直接撤
function startGridSkeletonFade(): void {
  if (prefersReducedMotion()) return
  gridSkeletonLeaving.value = true
  // 等这一轮渲染把网格挂出来之后再去驱动骨架
  nextTick(fadeOutGridSkeleton)
}

watch(showGridSkeleton, (loading, wasLoading) => {
  if (loading) {
    // 淡出 / 捂住途中又开始加载：骨架回到常驻态，别淡没了；正在显示的那次捂住随之作废
    // （它的回调靠对象身份认出来，直接返回），没人再登记的待用捂住一并丢弃
    cancelGridSkeletonFade()
    activeGridSkeletonHold = null
    pendingGridSkeletonHold = null
    isGridSkeletonHeld.value = false
    gridSkeletonLeaving.value = false
    return
  }
  if (!wasLoading) return
  const hold = pendingGridSkeletonHold
  pendingGridSkeletonHold = null
  if (!hold) {
    startGridSkeletonFade()
    return
  }
  const active = { released: hold.released }
  activeGridSkeletonHold = active
  isGridSkeletonHeld.value = true
  void hold.released.then(() => {
    // 捂住期间又开始了一轮加载（已作废）：这一轮交给新的过渡
    if (activeGridSkeletonHold !== active) return
    activeGridSkeletonHold = null
    isGridSkeletonHeld.value = false
    startGridSkeletonFade()
  })
})

// 数据状态
const tree = reactive<{ data: any[]; currentNode: any; currentKey: string }>({
  data: [],
  currentNode: {},
  currentKey: ''
})
const grid = reactive<{ rows: FolderInfo[]; filterRows: FolderInfo[] }>({
  rows: [],
  filterRows: []
})
const search = reactive<{ keyword: string; sort: string }>({ keyword: '', sort: 'rating_desc' })

// 最近下载视图的未读筛选：未读 = 下载记录不在同模块浏览历史中
const downloadFilter = ref<'all' | 'unread'>('all')
const readPathsInDownloads = ref<Set<string>>(new Set())
const unreadDownloadCount = computed(
  () => grid.rows.filter((folder) => !readPathsInDownloads.value.has(folder.fullPath)).length
)
const setDownloadFilter = (filter: 'all' | 'unread') => {
  if (downloadFilter.value === filter) return
  downloadFilter.value = filter
  query()
}

// 评分映射：fullPath -> rating（用于按评分排序）
const ratingsMap = ref<Record<string, number>>({})
const loadRatings = async () => {
  if (!props.namespace) {
    ratingsMap.value = {}
    return
  }
  try {
    ratingsMap.value = await window.rating.getAllRatings(props.namespace)
  } catch (error) {
    console.error('加载评分失败:', error)
    ratingsMap.value = {}
  }
}

// 虚拟标签 id：已评分（点击后按评分倒序展示所有已评分的收藏）
const tags = ref<any[]>([])
const selectedTagIds = ref<(number | string)[]>([])
const allTagsSelected = ref(false)
const tagDialogObject = reactive({ show: false, data: {} as FolderInfo | null })

// Multi-select mode state
const isMultiSelectMode = ref(false)
const selectedCards = ref<FolderInfo[]>([])

// 侧边栏折叠
const toggleSidebar = () => {
  _isSidebarHidden.value = !_isSidebarHidden.value
}
const isSidebarHidden = computed(() => {
  return _isSidebarHidden.value || ['history', 'downloads'].includes(currentViewMode.value)
})

const refreshFolderData = async () => {
  if (props.resourcePaths && props.resourcePaths.length > 0) {
    // 树与网格并行，这里只等网格：refresh() 靠它把 isLoading 维持到首屏数据到位。
    // （以前两者都不等，isLoading 在同一个 tick 里就被 refresh 的 finally 清掉，
    // 加载态从未真正显示过，首屏直接露出空态文案）
    void fetchTreeData()
    await fetchGridData(tree.currentKey || props.resourcePaths[0])
  }
}

// 处理搜索输入
const handleSearchInput = (value: string) => {
  search.keyword = value
  applyKeywordChange()
}

// 处理搜索清空
const handleSearchClear = () => {
  search.keyword = ''
  applyKeywordChange()
}
// 设置按钮回调
const handleSettingClick = () => {
  router.push({ name: 'setting', query: { tab: 'resource' } })
}
// 排序
function onSort(key: string | number) {
  search.sort = String(key)
  debounceQuery()
}

// 搜索/排序
const SORT_FNS: Record<string, (a: FolderInfo, b: FolderInfo) => number> = {
  name_asc: (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }),
  name_desc: (a, b) =>
    b.name.localeCompare(a.name, 'zh-CN', { numeric: true, sensitivity: 'base' }),
  createTime_asc: (a, b) => a.createdTime.getTime() - b.createdTime.getTime(),
  createTime_desc: (a, b) => b.createdTime.getTime() - a.createdTime.getTime(),
  rating_desc: (a, b) => (ratingsMap.value[b.fullPath] || 0) - (ratingsMap.value[a.fullPath] || 0),
  rating_asc: (a, b) => (ratingsMap.value[a.fullPath] || 0) - (ratingsMap.value[b.fullPath] || 0)
}

const query = async (keyword?: string) => {
  isLoading.value = true
  try {
    let list = [...grid.rows]
    const kw = (keyword ?? search.keyword).trim()
    // 搜索时点过左侧命中节点 → 右侧显示所点目录的全部内容，不按关键字过滤
    if (kw && !gridFilterSuspended.value) {
      const _kw = kw.toLowerCase()
      list = list.filter((folder) => folder.name?.toLowerCase().includes(_kw))
    }

    // 最近下载视图的未读筛选：剔除浏览历史中已有的作品
    if (currentViewMode.value === 'downloads' && downloadFilter.value === 'unread') {
      list = list.filter((folder) => !readPathsInDownloads.value.has(folder.fullPath))
    }

    // 浏览历史/最近下载不按评分排序（保持数据库的最近优先顺序），其余视图正常
    const isHistoryLike = ['history', 'downloads'].includes(currentViewMode.value)
    const sortFn = SORT_FNS[search.sort]
    if (sortFn && !(isHistoryLike && search.sort.startsWith('rating'))) list.sort(sortFn)
    grid.filterRows = list
  } catch (e) {
    console.error('查询失败', e)
  } finally {
    isLoading.value = false
  }
}
const debounceQuery = debounce(query, 300)
// 关键字变化：左侧切搜索结果树 + 右侧恢复按关键字过滤，两者同一防抖节拍
const applyKeywordChange = debounce(() => {
  treeSearchKeyword.value = search.keyword.trim()
  gridFilterSuspended.value = false
  void query()
}, 300)
const refresh = async () => {
  if (!props.resourcePaths || props.resourcePaths.length === 0) return
  isLoading.value = true
  // 重置网格准备状态
  isGridReady.value = false
  // 预加载评分映射（用于按评分排序）
  loadRatings()
  try {
    switch (currentViewMode.value) {
      case 'folders':
        await refreshFolderData()
        break
      case 'history':
        await getBrowseHistory()
        break
      case 'downloads':
        await getDownloadHistory()
        break
      case 'highlights':
        // 精彩片段视图自管理数据；已挂载时刷新，首次切换由组件 onMounted 自动加载
        highlightsRef.value?.reload?.()
        break
      case 'favorites':
      default:
        await getFavorites()
        break
    }
  } finally {
    isLoading.value = false
    // 如果数据加载完成但网格仍未准备好，设置一个超时来确保网格最终会被标记为准备就绪
    setTimeout(() => {
      if (!isGridReady.value && grid.filterRows.length > 0) {
        isGridReady.value = true
      }
    }, 1000)
  }
}

// 顶栏"刷新"按钮：重载当前视图，并兼作树缓存校验兜底——触发主进程全量复扫（后台），
// 快照与缓存随后更新。全量重扫只留给这里（挂载 / 切换视图 / 清空收藏历史走的 refresh 不再
// 重扫）：启动约 3 秒后本就有一次后台启动校验，外部改动另有 watcher 增量同步，书库大时
// 一次重扫要好几秒，每次进书架都无条件扫一遍纯浪费
const onRefreshClick = () => {
  if (!props.resourcePaths || props.resourcePaths.length === 0) return
  void window.treeCache
    .refresh(props.namespace, props.resourcePaths.filter(Boolean))
    .catch(() => {})
  return refresh()
}

// 处理清空数据
const handleClearData = () => {
  const viewModeConfig = {
    favorites: {
      title: '收藏',
      clearFn: () => window.favorite.clearFavorites(props.namespace)
    },
    history: {
      title: '浏览历史',
      clearFn: () => window.browseHistory.clearBrowseHistory(props.namespace)
    },
    downloads: {
      title: '最近下载',
      clearFn: () => window.downloadHistory.clearDownloadHistory(props.namespace)
    }
  }

  const config = viewModeConfig[currentViewMode.value]
  if (!config) return

  dialog.error({
    title: `清空${config.title}`,
    content: `确定要清空所有${config.title}记录吗？此操作不可撤销。`,
    positiveText: '确定',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        const success = await config.clearFn()
        if (success) {
          message.success('清空成功')
          await refresh()
        } else {
          message.error('清空失败')
        }
      } catch (error: any) {
        message.error(`清空失败: ${error.message}`)
      }
    }
  })
}

// 树节点属性
const nodeProps = ({ option }: { option: any }) => {
  return {
    onClick(e: MouseEvent) {
      // 收藏分组是虚拟节点，点击只做展开/折叠，不进入目录
      if (option.fullPath === BOOKMARK_GROUP_KEY) return
      // 检查点击的是否是展开/折叠图标区域
      const target = e.target as HTMLElement
      const isExpandIcon = target.closest('.n-tree-node-switcher')

      // 如果点击的是展开图标，不执行点击逻辑
      if (isExpandIcon) {
        return
      }
      tree.currentKey = option.fullPath
      currentViewMode.value = 'folders'
      tree.currentNode = option
      // 搜索结果树里点节点 = 进该目录看全部内容：右侧暂不按关键字过滤（再改关键字后恢复）
      if (isTreeSearching.value) gridFilterSuspended.value = true
      fetchGridData(option.fullPath as string)
    },
    onContextmenu(e: MouseEvent) {
      e.preventDefault()
      // 收藏分组根节点无右键菜单
      if (option.fullPath === BOOKMARK_GROUP_KEY) return
      handleFolderContextMenu(e, option)
    }
  }
}

// 节点标签：搜索命中节点把命中片段高亮，其余原样
const renderTreeLabel = (option: any) => {
  const name = String(option.name ?? '')
  const kw = treeSearchKeyword.value.toLowerCase()
  const idx = option.isSearchHit && kw ? name.toLowerCase().indexOf(kw) : -1
  const labelClass = ['tree-node-label', option.isRoot ? 'root-node-label' : '']
  if (idx < 0) return h('span', { class: labelClass }, name)
  return h('span', { class: labelClass }, [
    name.slice(0, idx),
    h('span', { class: 'tree-search-hit' }, name.slice(idx, idx + kw.length)),
    name.slice(idx + kw.length)
  ])
}

// 渲染树节点
const renderTreeNode = ({ option }: { option: any }) => {
  const isRoot = option.isRoot
  return h(
    'div',
    {
      class: {
        'tree-node-content': true,
        'root-tree-node': isRoot
      }
    },
    [
      isRoot
        ? h(NIcon, {
            component: option.isBookmarkGroup ? BookmarkIcon : FolderIcon,
            class: option.isBookmarkGroup ? 'bookmark-icon' : 'root-folder-icon',
            size: 16
          })
        : option.isBookmarked
          ? h(NIcon, { component: BookmarkIcon, class: 'bookmark-icon', size: 16 })
          : null,
      renderTreeLabel(option)
    ]
  )
}
// 懒加载处理
const handleTreeLoad = async (node: any) => {
  try {
    // 子目录与文件夹标签并行取：展开一次只查一次库（原先每个子节点各查一次 isFolderTagged）
    const [res, folderTags] = await Promise.all([
      props.provideTree(node.fullPath),
      loadFolderTags()
    ])
    markBookmarked(res, folderTags ? toTaggedPathSet(folderTags) : null)

    // 收藏节点不再在树内置顶（统一进顶部分组），仅保留书签图标状态
    assignTreeKeys(res)
    node.children = res
    // 展开结果为空（收藏分组里状态未知的叶子、或首帧实时链路建出的"子目录全是被过滤
    // 叶子"的目录）→ 标叶收掉空箭头；treemate 判叶只认节点上的显式 isLeaf
    node.isLeaf = res.length === 0
  } catch (error: any) {
    message.error(`加载子节点失败: ${error.message}`)
  }
}

// 收藏
const getFavorites = async () => {
  try {
    // 加载标签列表
    await loadTags()
    // 视图整体加载时直接执行筛选，不走 500ms 防抖：否则这段时间网格是空的，
    // 会先露出"没有找到匹配的内容"
    await runTagFilter()
  } catch (error: any) {
    message.error(`获取收藏失败: ${error.message}`)
  }
}

// 将历史记录转换为 FolderInfo 格式（浏览历史 / 下载历史共用）
const buildHistoryFolders = async (
  records: any[],
  options: { useCoverAsPath?: boolean } = {}
): Promise<FolderInfo[]> => {
  const { useCoverAsPath } = options
  const folders: FolderInfo[] = []
  for (const record of records) {
    try {
      let folderInfo
      // TODO 不够优雅的区分方式，后续考虑改进
      if (props.provideList) {
        folderInfo = await window.media.getFileInfo(record.fullPath)
        if (useCoverAsPath) folderInfo.coverPath = folderInfo.fullPath
      } else {
        folderInfo = await window.media.getFolderInfo(record.fullPath)
      }
      if (folderInfo) {
        folders.push({
          ...folderInfo,
          id: record.id,
          fullPath: record.fullPath,
          isBookmarked: false
        })
      }
    } catch (error) {
      console.warn(`Failed to load folder info for ${record.fullPath}:`, error)
      // 即使获取详细信息失败，也添加基本信息
      const name = record.fullPath.split(/[/\\]/).pop() || record.fullPath
      folders.push({
        name,
        fullPath: record.fullPath,
        fileCount: 0,
        createdTime: new Date(record.created_at || Date.now()),
        isBookmarked: false,
        contentType: 'empty'
      })
    }
  }
  return folders
}

// 获取浏览历史
const getBrowseHistory = async () => {
  try {
    const records = await window.browseHistory.getBrowseHistory(
      settingStore.setting.historyMaxCount || 100,
      props.namespace
    )
    grid.filterRows = grid.rows = await buildHistoryFolders(records)
  } catch (error: any) {
    message.error(`获取浏览历史失败: ${error.message}`)
  }
}

// 获取下载历史
const getDownloadHistory = async () => {
  try {
    const records = await window.downloadHistory.getDownloadHistory(
      settingStore.setting.downloadMaxCount || 100,
      props.namespace
    )
    // 并行构建下载列表与已读路径集合（取全量浏览历史，limit 传大数）
    const [folders, browseRecords] = await Promise.all([
      buildHistoryFolders(records, { useCoverAsPath: true }),
      window.browseHistory.getBrowseHistory(1000000, props.namespace)
    ])
    readPathsInDownloads.value = new Set(browseRecords.map((r) => r.fullPath))
    grid.rows = folders
    await query()
  } catch (error: any) {
    message.error(`获取下载历史失败: ${error.message}`)
  }
}

const onTagsChange = async () => {
  if (currentViewMode.value === 'favorites') {
    await loadTags()
    applyTagFilter()
  }
}
const onTagsConfirm = async () => {
  applyTagFilter()
  toggleMultiSelectMode(false)
}
// 加载所有标签
const loadTags = async () => {
  try {
    tags.value = await window.tag.getTags('sort_order ASC', props.namespace)
    tags.value.unshift({
      label: '默认分组',
      id: '',
      type: 'normal'
    })
    tags.value.unshift({
      label: '已评分',
      id: 'rated',
      type: 'normal'
    })
    selectedTagIds.value = selectedTagIds.value.filter((tagId) =>
      tags.value.some((tag) => tag.id === tagId)
    )
  } catch (error: any) {
    message.error(`加载标签失败: ${error.message}`)
  }
}

// 检查标签筛选加载状态并提示用户
const checkTagFilterLoading = () => {
  if (isTagFilterLoading.value) {
    message.warning('标签筛选正在进行中，请稍候...')
    return true
  }
  return false
}

// 处理标签左键点击（单选）
const handleTagLeftClick = async (tag: any) => {
  // 如果正在加载中，提示用户并忽略操作
  if (checkTagFilterLoading()) return

  // 只选中当前点击的标签
  selectedTagIds.value = [tag.id]

  // 更新全选状态
  allTagsSelected.value = selectedTagIds.value.length === tags.value.length

  // 应用标签筛选
  applyTagFilter()
}

// 处理标签右键点击（多选）
const handleTagRightClick = async (tag: any, event: MouseEvent) => {
  event.preventDefault()

  // 如果正在加载中，提示用户并忽略操作
  if (checkTagFilterLoading()) return

  // 切换当前标签的选中状态
  if (selectedTagIds.value.includes(tag.id)) {
    const index = selectedTagIds.value.indexOf(tag.id)
    if (index > -1) {
      selectedTagIds.value.splice(index, 1)
    }
  } else {
    selectedTagIds.value.push(tag.id)
  }

  // 更新全选状态
  allTagsSelected.value = selectedTagIds.value.length === tags.value.length

  // 应用标签筛选
  applyTagFilter()
}

// 全选/反选标签
const toggleAllTags = async () => {
  // 如果正在加载中，提示用户并忽略操作
  if (checkTagFilterLoading()) return

  if (allTagsSelected.value) {
    // 反选
    selectedTagIds.value = []
    allTagsSelected.value = false
  } else {
    // 全选
    selectedTagIds.value = tags.value.map((tag) => tag.id)
    allTagsSelected.value = true
  }

  // 应用标签筛选
  applyTagFilter()
}

// 应用标签筛选（真正执行的部分；点击标签等交互入口走下面带防抖的 applyTagFilter）
const runTagFilter = async () => {
  if (currentViewMode.value !== 'favorites') return
  // 如果正在加载中，忽略操作
  if (isTagFilterLoading.value) return

  try {
    isTagFilterLoading.value = true

    if (selectedTagIds.value.length === 0) {
      // 没有选择任何标签，显示空列表
      grid.filterRows = []
      return
    }

    // 是否选中了虚拟标签「已评分」
    const hasRatedTag = selectedTagIds.value.some((id) => id === 'rated')
    if (hasRatedTag) await loadRatings()

    // 仅查询真实存在的标签（排除虚拟标签 id：'' 与 'rated'）
    const realTagIds = selectedTagIds.value.filter((id) => id !== '' && id !== 'rated')
    let selectedTagsInfo = realTagIds.length
      ? await window.tag.getTagsByIds(realTagIds.join(','), props.namespace)
      : []
    if (selectedTagIds.value.some((id) => id === '')) {
      selectedTagsInfo.push({
        id: '',
        label: '默认分组',
        type: 'normal'
      })
    }
    // 分离文件夹标签和普通标签
    const folderTags = selectedTagsInfo.filter((tag) => tag.type === 'folder')
    const normalTags = selectedTagsInfo.filter((tag) => tag.type === 'normal')

    let allItems: any[] = []

    // 处理文件夹标签：获取每个文件夹标签下的所有作品
    for (const folderTag of folderTags) {
      if (folderTag.folderPath) {
        const folderItems = await window.media.getFolderListBasic(folderTag.folderPath)
        allItems = allItems.concat(folderItems)
        await loadDetailsProgressively(allItems, folderItems)
      }
    }

    // 「已评分」：以评分映射为数据源，展示该模块下所有已评分作品（不限于收藏）
    if (hasRatedTag) {
      const isFileModule = !!props.provideList
      const ratedPaths = Object.keys(ratingsMap.value).filter((p) => (ratingsMap.value[p] || 0) > 0)
      const ratedItems = ratedPaths.map((fullPath) => {
        const base: any = {
          fullPath,
          name: fullPath.split(/[/\\]/).pop() || fullPath,
          isBookmarked: false
        }
        if (isFileModule || isImageFilePath(fullPath)) {
          // 文件条目（视频模块或书架散图）：封面即文件本身，立即设置以便卡片即时生成缩略图
          base.coverPath = fullPath
        } else {
          // 文件夹模块：标记为加载中，等待渐进式详情补全封面与内容类型
          base.contentType = 'loading'
        }
        return base
      })
      allItems = allItems.concat(ratedItems)
      // 渐进式补全封面等详情：文件模块用 getFileInfo；其余统一交给 loadFolderDetails——
      // 它按路径的真实类型返回（单文件返回文件信息，文件夹返回文件夹信息）。不能按扩展名分流：
      // 名字以 .gif 等结尾的文件夹（Pixiv 动图作品）会被当成文件，封面取到文件夹自身
      const getDetail = (p: string) =>
        isFileModule ? window.media.getFileInfo(p) : window.media.loadFolderDetails(p)
      loadDetailsProgressively(ratedItems, ratedItems, getDetail)
    }

    // 处理普通标签：获取收藏列表并筛选
    if (normalTags.length > 0) {
      // 使用props.namespace作为module参数
      const favorites = await window.favorite.getFavorites('id DESC', props.namespace || 'default')

      for (const favorite of favorites) {
        try {
          // 获取收藏的标签
          const favoriteTags = await window.favorite.getFavoriteTags(favorite.id)
          const favoriteTagIds = favoriteTags.map((tag) => tag.id)
          // 检查是否包含所有选中的普通标签
          let match
          if (!favoriteTagIds.length) {
            match = normalTags.some((tag) => tag.id === '')
          } else {
            match = normalTags.some((tag) => favoriteTagIds.includes(tag.id))
          }

          if (match) {
            // 添加收藏信息
            const favInfo =
              props.namespace === 'video'
                ? await window.media.getFileInfo(favorite.fullPath)
                : await window.media.getFolderInfo(favorite.fullPath)
            allItems.push({ ...favorite, ...favInfo })
          }
        } catch (error) {
          console.error('获取收藏列表失败:', error)
        }
      }
    }

    // 去重（基于fullPath）
    const seen = new Set<string>()
    const uniqueItems = allItems.filter((item) => {
      if (seen.has(item.fullPath)) return false
      seen.add(item.fullPath)
      return true
    })

    // 选中「已评分」时，按评分倒序排列
    if (hasRatedTag) {
      uniqueItems.sort(
        (a, b) => (ratingsMap.value[b.fullPath] || 0) - (ratingsMap.value[a.fullPath] || 0)
      )
    }

    // 更新显示内容
    grid.filterRows = grid.rows = uniqueItems
    // 滚动到顶部
  } catch (error: any) {
    console.log('🚀 应用标签筛选失败 error:', error)
    message.error(`应用标签筛选失败: ${error.message}`)
  } finally {
    isTagFilterLoading.value = false
  }
}
// 交互入口：500ms 防抖
const applyTagFilter = debounce(runTagFilter, 500)

// 打开标签管理对话框
const openTagManager = () => {
  tagDialogObject.data = {
    fullPath: '',
    name: '标签管理'
  }
  tagDialogObject.mode = 'manage'
  tagDialogObject.show = true
}

// 树节点点击
const fetchGridData = async (folderPath: string) => {
  if (virtualGridRef.value) {
    virtualGridRef.value.saveScrollPosition()
  }
  isLoading.value = true
  tree.currentKey = folderPath
  await loadRatings()

  try {
    if (props.provideList) {
      grid.rows = await props.provideList(folderPath)
    } else {
      // 第一阶段：快速加载基本信息
      const basicFolders = await window.media.getFolderListBasic(folderPath)
      let rows = basicFolders
      if (props.includeImageFiles) {
        // 同时列出目录下的单独图片文件（FileInfo，封面即自身路径），与文件夹混合展示
        const imageFiles = await window.media.getFiles(folderPath, undefined, undefined, 'image')
        rows = rows.concat(imageFiles)
      }
      grid.rows = rows
      // 第二阶段：渐进式加载详细信息（仅文件夹条目需要补全详情）
      const details = loadDetailsProgressively(grid.rows, basicFolders)
      // 骨架捂到详情落到卡片上再撤
      holdGridSkeletonUntil(details)
    }
    await query()
  } catch (error: any) {
    message.error(`获取子文件夹失败: ${error.message}`)
  } finally {
    isLoading.value = false
  }
}

// 渐进式加载详细信息
const loadDetailsProgressively = async (
  rows: any[],
  folders: any[],
  getDetail: (fullPath: string) => Promise<any> = (p) => window.media.loadFolderDetails(p)
) => {
  if (folders.length === 0) return
  const indexByPath = new Map<string, number>()
  for (let i = 0; i < rows.length; i++) indexByPath.set(rows[i].fullPath, i)

  const batchSize = Math.min(20, folders.length) // 每批处理20个文件夹
  for (let i = 0; i < folders.length; i += batchSize) {
    const batch = folders.slice(i, i + batchSize)
    await Promise.all(
      batch.map(async (folder) => {
        try {
          const details = await getDetail(folder.fullPath)
          const index = indexByPath.get(folder.fullPath)
          if (index !== undefined) {
            // 使用 Object.assign 原地更新对象，保留 rows 与 filterRows 之间的共享引用，
            // 否则展开运算符会创建新对象，导致 filterRows 仍引用旧的 loading 状态
            Object.assign(rows[index], details)
          }
        } catch (error) {
          console.warn(`Failed to load details for ${folder.fullPath}:`, error)
        }
      })
    )
    // 批间让出主线程（setTimeout(0)），渲染层趁这个空档把这一批卡片画出来。
    // 原先是固定等 50ms：这段时间主线程本来就闲着，纯属拖慢首屏
    if (i + batchSize < folders.length) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
}

// 预加载下一页数据
const preloadNextPage = async () => {
  if (loadingMore.value || !hasMore.value || !tree.currentKey) return
  loadingMore.value = true
  try {
    const nextPage = await window.media.getFolderListPaginated(
      tree.currentKey,
      Math.ceil(grid.rows.length / 50),
      50
    )
    grid.rows.push(...nextPage.folders)
    hasMore.value = nextPage.hasMore
    query()
  } catch (error) {
    console.error('预加载失败:', error)
  } finally {
    loadingMore.value = false
  }
}

// ===== 网格边缘淡出状态：滚动贴合上/下边缘时隐藏对应淡出带（内容不足一屏则都不显示） =====
const gridViewEl = ref<HTMLElement>()
const gridAtTop = ref(true)
const gridAtBottom = ref(true)

const updateGridEdgeState = (scroller: HTMLElement | null) => {
  if (!scroller) {
    gridAtTop.value = true
    gridAtBottom.value = true
    return
  }
  gridAtTop.value = scroller.scrollTop <= 0
  // 页面缩放会产生小数像素，物理滚动到底可能仍差几个像素，留 4px 容差
  gridAtBottom.value = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4
}

// 直接监听滚动容器：virtual-grid 的 scroll 事件经节流后逐层 emit，滞后明显，
// 这里绕开整条链路对 .virtual-grid-container 挂原生监听，边缘态随每帧滚动即时更新
let gridScrollerEl: HTMLElement | null = null
const onGridScrollerScroll = () => {
  updateGridEdgeState(gridScrollerEl)
  // 滚动事件可能被合并，rAF 后按静止终态再校一次
  requestAnimationFrame(() => updateGridEdgeState(gridScrollerEl))
}

const bindGridScroller = () => {
  const scroller = gridViewEl.value?.querySelector('.virtual-grid-container') as HTMLElement | null
  if (scroller === gridScrollerEl) return
  if (gridScrollerEl) gridScrollerEl.removeEventListener('scroll', onGridScrollerScroll)
  gridScrollerEl = scroller
  if (scroller) {
    scroller.addEventListener('scroll', onGridScrollerScroll, { passive: true })
    updateGridEdgeState(scroller)
  }
}

// 滚动事件处理
const handleScroll = (event: Event) => {
  updateGridEdgeState(event.target as HTMLElement)
  if (currentViewMode.value !== 'folders') return
  const target = event.target as HTMLElement
  const { scrollTop, scrollHeight, clientHeight } = target

  // 当滚动到底部60%时开始预加载
  if (scrollTop + clientHeight >= scrollHeight * 0.6) {
    preloadNextPage()
  }
}

// 数据/视图切换后重新绑定并判定（grid-view 随加载/视图重建，滚动容器会换新元素）
watch([() => grid.filterRows, showGridSkeleton, currentViewMode], () => {
  nextTick(bindGridScroller)
})

onMounted(bindGridScroller)

onBeforeUnmount(() => {
  if (gridScrollerEl) gridScrollerEl.removeEventListener('scroll', onGridScrollerScroll)
})

// 递归补 treeKey（n-tree 的 key-field；收藏分组内的同路径节点由调用方加前缀避免重复 key）
const assignTreeKeys = (nodes: any[], prefix = '') => {
  for (const node of nodes) {
    node.treeKey = prefix + node.fullPath
    if (Array.isArray(node.children)) assignTreeKeys(node.children, prefix)
  }
}

// 默认展开各资源根（treeKey 与根路径一致）
const defaultExpandedTreeKeys = computed(() => props.resourcePaths.filter(Boolean))

// ===== 目录树搜索（顶栏搜索框驱动；命中来自树缓存快照，见 full-tree.ts searchSnapshot）=====
// 有关键字且快照就绪时，用"搜索结果树"替换懒加载树：资源根 → 命中节点的祖先链 → 命中节点。
// 结果树是派生数据：快照更新（外部变动/应用内改名移动删除同步回来）或关键字变化即整体重算。
const TREE_SEARCH_LIMIT = 300
const normTreePath = (p: string) => p.replace(/[\\/]+$/, '').replace(/\\/g, '/')

const treeSearch = computed<{ data: SearchTreeNode[]; containers: string[]; truncated: boolean } | null>(
  () => {
    // 仅"本地目录"视图有目录树
    if (currentViewMode.value !== 'folders') return null
    const kw = treeSearchKeyword.value
    if (!kw || !props.searchTree) return null
    const result = props.searchTree(kw, TREE_SEARCH_LIMIT) // 快照未就绪返回 null → 保持普通树
    if (!result) return null

    // 根节点用设置里的原始路径字符串，与普通树的根 treeKey/标签一致
    const rawResourcePath = (p: string) =>
      props.resourcePaths.find((r) => r && normTreePath(r) === p) ?? p
    const { data, containers } = buildSearchTree(result.hits, rawResourcePath)
    // 必须是响应式：命中节点懒加载后 handleTreeLoad 就地写 children/isLeaf，n-tree 靠它重建
    return { data: reactive(data), containers, truncated: result.truncated }
  }
)

const isTreeSearching = computed(() => treeSearch.value !== null)
const searchTreeData = computed(() => treeSearch.value?.data ?? [])
const treeSearchTruncated = computed(() => treeSearch.value?.truncated ?? false)

// 受控展开：容器（资源根/祖先链）全展开使命中可见，命中节点默认折叠、可手动展开；
// 结果树重算即重置；结果内手动展开/折叠同步回 ref
const searchExpandedKeys = ref<string[]>([])
watch(treeSearch, (result) => {
  searchExpandedKeys.value = result?.containers ?? []
})
const onSearchTreeExpandedUpdate = (keys: Array<string | number>) => {
  searchExpandedKeys.value = keys as string[]
}

// 收藏分组：虚拟根节点汇总全部文件夹标签，显示在所有资源树上方
const BOOKMARK_GROUP_KEY = '__bookmarked_group__'

/**
 * 一次取回本模块的全部文件夹标签——树上所有收藏标记的数据源：收藏分组的成员、
 * 目录树节点的书签图标都从这一份派生（原先树节点逐个调用 tag.isFolderTagged，
 * 首屏 280 个节点就是 280 次查库，现在每取一批子目录只查 1 次）。
 * 读取失败返回 undefined（与"没有收藏"区分：调用方保留原有状态不动）
 */
const loadFolderTags = async (): Promise<any[] | undefined> => {
  try {
    return (await window.tag.getFolderTags(undefined, props.namespace)) || []
  } catch (error) {
    console.warn('加载文件夹收藏失败:', error)
    return undefined
  }
}

/**
 * 已收藏路径集合。标记口径与原先的 tag.isFolderTagged 完全一致：
 * 同一字符串精确匹配，不做归一化（大小写 / 斜杠方向都原样比对）
 */
const toTaggedPathSet = (folderTags: any[]): Set<string> =>
  new Set(folderTags.map((t: any) => t.folderPath))

// 按文件夹标签集合标记一批树节点的收藏状态；标签读取失败（tagged 为 null）一律按未收藏
const markBookmarked = (nodes: any[], tagged: Set<string> | null): void => {
  for (const node of nodes) node.isBookmarked = tagged ? tagged.has(node.fullPath) : false
}

/**
 * 由文件夹标签生成收藏分组节点（不改动树）。返回 null = 没有文件夹标签
 */
const buildBookmarkGroup = (folderTags: any[]): any | null => {
  const children = folderTags
    .filter((t: any) => t.folderPath)
    .map((t: any) => {
      // 快照已知是显示叶（真叶子，或书架口径下子目录全是叶子的目录）→ 标叶，不渲染空箭头；
      // 未知（快照未就绪/路径不在树内）保持可展开，展开时触发 on-load 懒加载
      const displayLeaf = props.isTreeDisplayLeaf?.(t.folderPath)
      return {
        name: String(t.folderPath).split(/[\\/]/).pop() || t.folderPath,
        fullPath: t.folderPath,
        // 分组内节点与原树同路径，key 加前缀避免 n-tree 重复 key
        treeKey: `bm:${t.folderPath}`,
        // treemate 规则：无 children 且未显式 isLeaf:false 的节点算叶子（不渲染箭头）；
        // 显式声明非叶子才会显示展开按钮并在展开时触发 on-load 懒加载
        isLeaf: displayLeaf === true,
        isBookmarked: true
      }
    })
  if (children.length === 0) return null
  return {
    name: '已收藏',
    fullPath: BOOKMARK_GROUP_KEY,
    treeKey: BOOKMARK_GROUP_KEY,
    isRoot: true,
    isBookmarkGroup: true,
    children
  }
}

// 收藏分组原地更新（收藏增删 / 改名 / 移动后调用）；无文件夹标签时移除分组节点。
// 标签读取失败时保留原有分组不动
const loadBookmarkGroup = async () => {
  const folderTags = await loadFolderTags()
  if (folderTags === undefined) return
  const group = buildBookmarkGroup(folderTags)
  const index = tree.data.findIndex((n) => n.fullPath === BOOKMARK_GROUP_KEY)
  if (group) {
    if (index > -1) {
      tree.data[index].children = group.children
    } else {
      tree.data.unshift(group)
    }
  } else if (index > -1) {
    tree.data.splice(index, 1)
  }
}

// 加载树（支持多个根路径）
const fetchTreeData = async () => {
  if (!props.resourcePaths || props.resourcePaths.length === 0) return
  try {
    // 资源根与文件夹标签并行取，拿到后一次性赋值
    const [rootEntries, folderTags] = await Promise.all([
      // 并行加载各根路径，保持输入顺序
      Promise.all(
        (props.resourcePaths.filter(Boolean) as string[]).map(async (path) => {
          try {
            return { path, treeData: (await props.provideTree(path)) as any[] | null }
          } catch (error: any) {
            console.warn(`Failed to load tree for path ${path}:`, error)
            // 即使某个路径加载失败，仍然添加根节点（无子节点）
            return { path, treeData: null }
          }
        })
      ),
      loadFolderTags()
    ])

    const tagged = folderTags ? toTaggedPathSet(folderTags) : null
    const rootNodes = rootEntries.map(({ path, treeData }) => {
      if (!treeData) {
        return {
          name: path,
          fullPath: path,
          treeKey: path,
          isRoot: true,
          children: []
        }
      }
      // 标记顶层节点的收藏状态
      markBookmarked(treeData, tagged)

      assignTreeKeys(treeData)
      return {
        name: path,
        fullPath: path,
        treeKey: path,
        isRoot: true,
        // 资源根同理：无可显示子节点（如书架口径下作品直接放在根下、全被过滤）不渲染空箭头
        isLeaf: treeData.length === 0,
        children: treeData
      }
    })

    // 收藏分组置顶（所有资源树上方），与资源根同一次赋值：树第一次渲染时分组就已就位，
    // 不会等树画出来之后才插到顶部、把整棵树顶下去一格
    const bookmarkGroup = folderTags ? buildBookmarkGroup(folderTags) : undefined
    tree.data = bookmarkGroup ? [bookmarkGroup, ...rootNodes] : rootNodes
  } catch (error: any) {
    message.error(`获取文件夹失败: ${error.message}`)
  }
}

// 右键菜单
async function handleContextMenu(e: MouseEvent, folder: FolderInfo) {
  e.preventDefault()
  // 检查文件夹是否已被收藏
  const isFavorited = await window.favorite.isFavorited(folder.fullPath, props.namespace)

  // 否则显示默认菜单
  ContextMenu.showContextMenu({
    x: e.x,
    y: e.y,
    theme: 'mac',
    items: [
      {
        label: isMultiSelectMode.value ? '退出多选' : '多选',
        icon: h(NIcon, {
          component: SquareMultiple24Regular
        }),
        onClick: () => {
          toggleMultiSelectMode()
          handleCardClick(folder)
        }
      },
      {
        label: '取消收藏',
        icon: h(NIcon, {
          component: BookmarkOff24Filled
        }),
        // 非多选模式下，收藏状态为true时显示
        // 多选模式下，标签为我的收藏时显示
        hidden: !(
          (!isMultiSelectMode.value && isFavorited) ||
          (isMultiSelectMode.value && currentViewMode.value === 'favorites')
        ),
        onClick: async () => {
          try {
            let folderList = [folder]
            if (isMultiSelectMode.value && selectedCards.value.length > 0) {
              folderList = [...selectedCards.value]
            }
            for (const f of folderList) {
              await window.favorite.deleteFavoriteByPath(f.fullPath, props.namespace)
            }
            applyTagFilter()
            toggleMultiSelectMode(false)
            message.success('已取消收藏')
          } catch (error: any) {
            message.error(`取消收藏失败: ${error.message || error}`)
          }
        }
      },
      {
        label: '修改标签',
        icon: h(NIcon, {
          component: NotepadEdit20Regular
        }),
        // 非多选模式下，收藏状态为true时显示
        // 多选模式下，不显示
        hidden: !(!isMultiSelectMode.value && isFavorited),
        onClick: () => {
          tagDialogObject.data = folder
          tagDialogObject.mode = 'assign'
          tagDialogObject.show = true
        }
      },
      {
        label: '添加到收藏',
        icon: h(NIcon, {
          component: BookmarkAdd24Regular
        }),
        // 非多选模式下，收藏状态为false时显示
        // 多选模式下，标签不为我的收藏时显示
        hidden: !(
          !isFavorited ||
          (isMultiSelectMode.value && currentViewMode.value !== 'favorites')
        ),
        children: [
          {
            label: '默认分组',
            icon: h(NIcon, {
              component: TagLock24Regular
            }),
            onClick: async () => {
              try {
                let folderList = [folder]
                if (isMultiSelectMode.value && selectedCards.value.length > 0) {
                  for (let f of selectedCards.value) {
                    f.isBookmarked = await window.favorite.isFavorited(f.fullPath, props.namespace)
                  }
                  folderList = [...selectedCards.value]
                }
                if (folderList.some((_) => _.isBookmarked)) {
                  throw new Error('部分作品已在收藏中')
                }
                for (const f of folderList) {
                  await window.favorite.addFavorite(f.fullPath, props.namespace, '')
                }
                toggleMultiSelectMode(false)
                message.success('已添加到收藏')
              } catch (error: any) {
                message.error(`添加到收藏失败: ${error.message || error}`)
              }
            }
          },
          {
            label: '选择分组',
            icon: h(NIcon, {
              component: TagMultiple24Regular
            }),
            onClick: async () => {
              try {
                if (isMultiSelectMode.value && selectedCards.value.length > 0) {
                  for (let f of selectedCards.value) {
                    f.isBookmarked = await window.favorite.isFavorited(f.fullPath, props.namespace)
                  }
                  if (selectedCards.value.some((_) => _.isBookmarked)) {
                    throw new Error('部分作品已在收藏中')
                  }
                  tagDialogObject.data = [...selectedCards.value]
                } else {
                  tagDialogObject.data = folder
                }
                tagDialogObject.mode = 'assign'
                tagDialogObject.show = true
              } catch (error: any) {
                message.error(`添加到收藏失败: ${error.message || error}`)
              }
            }
          }
        ]
      },
      {
        label: '移动到...',
        icon: h(NIcon, {
          component: FolderArrowRight24Regular
        }),
        // 多选模式下未选中任何卡片时不显示
        hidden: isMultiSelectMode.value && selectedCards.value.length === 0,
        onClick: () => {
          const items =
            isMultiSelectMode.value && selectedCards.value.length > 0
              ? [...selectedCards.value]
              : [folder]
          moveDialogObject.items = items
          moveDialogObject.invalidDestinations = items.map((item) => item.fullPath)
          moveDialogObject.show = true
        }
      },
      {
        label: '重命名',
        icon: h(NIcon, {
          component: Rename20Regular
        }),
        // 多选模式下不显示（重命名是单项操作）
        hidden: isMultiSelectMode.value,
        onClick: () => openRenameDialog(folder, () => onCardRenamed(folder))
      },
      {
        label: '在文件管理器中打开',
        icon: h(NIcon, {
          component: FolderOpen24Regular
        }),
        // 多选模式下，不显示
        hidden: isMultiSelectMode.value,
        onClick: () => {
          window.systemInterface.openExplorer(folder.fullPath)
        }
      },
      {
        label: '复制标题',
        icon: h(NIcon, {
          component: Copy24Regular
        }),
        // 多选模式下，不显示
        hidden: isMultiSelectMode.value,
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(folder.name || '')
            message.success('已复制标题')
          } catch (error: any) {
            message.error(`复制失败: ${error.message || error}`)
          }
        }
      },
      {
        label: '分享',
        icon: h(NIcon, {
          component: Share24Regular
        }),
        // 多选模式下，不显示
        hidden: isMultiSelectMode.value,
        onClick: () => {
          handleShare(folder)
        }
      },
      {
        label: '删除',
        icon: h(NIcon, {
          component: Delete24Filled,
          color: '#e74c3c'
        }),
        onClick: () => {
          // 显示确认对话框
          const foldersToDelete =
            isMultiSelectMode.value && selectedCards.value.length > 0
              ? selectedCards.value
              : [folder]

          dialog.warning({
            title: '删除确认',
            content: () => {
              const count = foldersToDelete.length
              return h('div', [
                h('p', `确定要删除以下 ${count} 个作品吗？`),
                h(
                  'div',
                  { style: 'max-height:300px;overflow:auto;margin:5px;' },
                  foldersToDelete.map((f) => h('li', { style: 'font-size:12px' }, f.name))
                ),
                h(
                  'p',
                  { style: 'color: #e74c3c;font-weight: bold' },
                  '此操作不可撤销，对应的本地文件/文件夹将被永久删除。'
                )
              ])
            },
            positiveText: '确定',
            negativeText: '取消',
            onPositiveClick: () => {
              if (isMultiSelectMode.value && selectedCards.value.length > 0) {
                // 多选模式，删除所有选中的文件夹
                selectedCards.value.forEach((folder) => {
                  deleteFolder(folder)
                })
                toggleMultiSelectMode(false)
              } else {
                deleteFolder(folder)
              }
            }
          })
        }
      }
    ]
  })
}
function deleteFolder(folder: any) {
  window.systemInterface.deleteFolder(folder.fullPath).then((success: boolean) => {
    if (success) {
      message.success(`"${folder.name}"已成功删除`)
      moveDialogRef.value?.invalidateCache()
      if (currentViewMode.value === 'history') {
        window.browseHistory.deleteBrowseHistory(folder.id)
      } else if (currentViewMode.value === 'downloads') {
        window.downloadHistory.deleteDownloadHistory(folder.id)
      }
      grid.rows = grid.rows.filter((f) => f.fullPath !== folder.fullPath)
      grid.filterRows = grid.filterRows.filter((f) => f.fullPath !== folder.fullPath)
    } else {
      message.error(`删除"${folder.name}"失败`)
    }
  })
}

// 重新加载指定树节点的子节点（收藏分组内同路径副本不刷：共享同一份 children
// 会造成 treeKey 重复，分组由 loadBookmarkGroup 整体重建）
const reloadTreeNodeChildren = async (folderPath: string) => {
  const findNodes = (nodes: any[], inGroup: boolean, acc: any[]): any[] => {
    for (const node of nodes) {
      if (node.fullPath === folderPath && !inGroup) acc.push(node)
      if (node.children) {
        findNodes(node.children, inGroup || node.fullPath === BOOKMARK_GROUP_KEY, acc)
      }
    }
    return acc
  }
  const nodes = findNodes(tree.data, false, [])
  if (nodes.length === 0) return
  try {
    // 经 provideTree 的 rescan 口径取数：提供方先让树缓存做确定性补丁（App 内改名/移动/
    // 删除立即生效，不等 watcher 防抖），且与懒加载同一套显示口径；provideTree 自带回退
    const children = await props.provideTree(folderPath, { rescan: true })
    assignTreeKeys(children)
    for (const node of nodes) {
      node.children = children
      // 重判自身的显示叶（显示子节点为空 ⟺ 自身是显示叶；treemate 判叶只认显式 isLeaf）：
      // 覆盖"最后一个可展开子目录被移走"（收箭头）与"显示叶目录移入了可展开子目录"（恢复箭头）
      node.isLeaf = children.length === 0
    }
  } catch (error: any) {
    console.warn(`刷新树节点失败: ${folderPath}`, error)
  }
}

// 移动弹窗关闭时一次性汇报的树结构变化（新建/删除空文件夹）：
// 直接重建整树；当前目录受影响时同步刷新网格
const onMoveDialogTreeChanged = (parentPaths: string[]) => {
  if (!parentPaths.filter(Boolean).length) return
  fetchTreeData()
  if (parentPaths.includes(tree.currentKey)) {
    fetchGridData(tree.currentKey)
  }
}

// 获取父目录路径
const getParentPath = (fullPath: string): string => {
  const p = fullPath.replace(/[\\/]+$/, '')
  const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return idx > 0 ? p.slice(0, idx) : ''
}

// 重命名弹窗：改名（文件与目录通用）并同步迁移关联记录，完成后携带新名回调刷新
const openRenameDialog = (
  item: { fullPath: string; name: string },
  onRenamed: (newName: string) => void
) => {
  const newName = ref(item.name || '')
  dialog.create({
    title: '重命名',
    content: () =>
      h('div', { style: 'display: flex;flex-direction: column;gap: 8px;' }, [
        h(
          'p',
          { style: 'color: #6b7280;font-size: 12px;margin: 0;' },
          `${getParentPath(item.fullPath) || item.fullPath}${getParentPath(item.fullPath) ? ' 下' : ''}`
        ),
        h(NInput, {
          value: newName.value,
          'onUpdate:value': (v: string) => (newName.value = v),
          placeholder: '输入新名称',
          autofocus: true,
          onKeydown: (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
              // naive dialog 无内置回车确认，代点主按钮
              ;(e.target as HTMLElement)
                ?.closest('.n-modal')
                ?.querySelector<HTMLButtonElement>('.n-dialog__action .n-button--primary-type')
                ?.click()
            }
          }
        })
      ]),
    positiveText: '确定',
    negativeText: '取消',
    onPositiveClick: async () => {
      const name = newName.value.trim()
      if (!name) {
        message.error('名称不能为空')
        return false
      }
      if (name === item.name) return true
      const res = await window.systemInterface.renamePath(item.fullPath, name)
      if (!res.success) {
        message.error(`重命名失败: ${res.error}`)
        return false
      }
      // 文件已改名，同步迁移收藏/评分/历史等关联记录（失败不影响改名结果，仅提示）
      try {
        await window.pathMigration.migrateByRename(item.fullPath, name)
      } catch (error) {
        console.warn(`迁移关联记录失败: ${item.fullPath}`, error)
        message.warning('已重命名，但关联记录迁移失败，收藏/评分引用的仍是旧路径')
      }
      message.success('已重命名')
      moveDialogRef.value?.invalidateCache()
      onRenamed(name)
      return true
    }
  })
}

// 卡片（作品）重命名后的刷新：目录视图刷新当前目录，其余视图整体重载（行内路径已变）
const onCardRenamed = (item: { fullPath: string; name: string }) => {
  const parent = getParentPath(item.fullPath)
  if (parent) reloadTreeNodeChildren(parent)
  if (currentViewMode.value === 'folders') {
    fetchGridData(tree.currentKey)
  } else {
    refresh()
  }
}

// 树节点重命名后的刷新：父节点重建子树；当前浏览目录是被改名节点或其子孙时跟随切换到新路径
const onTreeNodeRenamed = (node: { fullPath: string }, newName: string) => {
  const parent = getParentPath(node.fullPath)
  if (parent) reloadTreeNodeChildren(parent)
  // 被改名的可能是收藏分组里的节点，重建分组取最新路径
  loadBookmarkGroup()
  const oldKey = node.fullPath.replace(/[\\/]+$/, '')
  const cur = tree.currentKey?.replace(/[\\/]+$/, '')
  if (currentViewMode.value === 'folders' && cur && parent) {
    const norm = (p: string) => p.replaceAll('\\', '/').toLowerCase()
    if (norm(cur) === norm(oldKey) || norm(cur).startsWith(norm(oldKey) + '/')) {
      tree.currentKey =
        parent +
        (tree.currentKey.includes('\\') ? '\\' : '/') +
        newName +
        tree.currentKey.slice(oldKey.length)
    }
  }
  if (currentViewMode.value === 'folders') fetchGridData(tree.currentKey)
}

// 移动弹窗状态
const moveDialogRef = ref<any>(null)
const moveDialogObject = reactive<{
  show: boolean
  items: any[]
  invalidDestinations: string[]
  moving: boolean
}>({
  show: false,
  items: [],
  invalidDestinations: [],
  moving: false
})

// 路径迁移影响项的展示标签（与 path-migration 服务返回的字段对应）
const AFFECTED_LABELS = [
  ['favorites', '收藏'],
  ['ratings', '评分'],
  ['folderTags', '文件夹标签'],
  ['browseHistory', '浏览历史'],
  ['downloadHistory', '下载历史'],
  ['videoBookmarks', '精彩片段'],
  ['videoCovers', '视频封面缓存'],
  ['readingSessions', '阅读统计']
] as const

type AffectedSummary = Awaited<ReturnType<typeof window.pathMigration.countAffected>>

// 移动确认弹窗：总是弹出，展示移动作品数、文件总数与目标位置；有关联记录时附上分表条数
const confirmPathMigration = (
  summary: AffectedSummary,
  itemCount: number,
  fileCount: number,
  destFolderPath: string
): Promise<boolean> => {
  const entries = AFFECTED_LABELS.filter(([key]) => summary[key] > 0)
  const total = entries.reduce((sum, [key]) => sum + summary[key], 0)
  // 全是单文件（无文件夹）时直接说文件数，否则标注作品内文件总数
  const moveLine = `即将移动 ${fileCount === itemCount ? itemCount : fileCount} 个文件到：`
  return new Promise((resolve) => {
    dialog.info({
      title: '确认移动',
      content: () =>
        h('div', [
          h('p', moveLine),
          h(
            'p',
            {
              title: destFolderPath,
              style:
                'margin: 4px 0 8px;padding: 6px 10px;background: #f5f5f5;border-radius: 6px;font-size: 12px;color: #374151;white-space: nowrap;overflow: hidden;text-overflow: ellipsis;'
            },
            destFolderPath
          ),
          ...(total > 0
            ? [
                h('p', `检测到 ${total} 条记录引用了这些作品的路径，移动后将自动改为新位置：`),
                h(
                  'ul',
                  { style: 'margin: 8px 0;padding-left: 20px;' },
                  entries.map(([key, label]) => h('li', `${label} ${summary[key]} 条`))
                ),
                h(
                  'p',
                  { style: 'color: #6b7280;font-size: 12px;' },
                  '记录本身不会丢失，仅更新其中的路径。'
                )
              ]
            : [])
        ]),
      positiveText: '移动',
      negativeText: '取消',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false)
    })
  })
}

// 移动完成后：刷新树/网格并提示结果（含部分失败场景）
// itemLabel：提示文案中的条目单位（队列移动为「作品」，单文件直移为「文件」）
// viaQueue：是否经任务队列执行，决定失败提示是否引导查看队列
const onMoveTaskFinished = (
  succeeded: Array<{ fullPath: string; name: string }>,
  failCount: number,
  destFolderPath: string,
  itemLabel = '作品',
  viaQueue = true
) => {
  if (succeeded.length) {
    message.success(`已移动 ${succeeded.length} 个${itemLabel}到目标文件夹`)
    if (failCount > 0)
      message.error(
        viaQueue ? `${failCount} 个${itemLabel}移动失败，详情见任务队列` : `${failCount} 个${itemLabel}移动失败`
      )
  } else if (failCount > 0) {
    message.error(viaQueue ? '移动失败，详情见任务队列' : '移动失败')
  } else {
    return // 未移动任何作品即取消
  }

  // 目录结构已变化，失效移动弹窗的全量树缓存（下次打开重扫）
  moveDialogRef.value?.invalidateCache()

  // 移动会改写收藏标签路径，重建顶部分组
  loadBookmarkGroup()

  // 刷新树：源目录与目标目录
  const pathsToReload = new Set<string>([destFolderPath])
  succeeded.forEach((item) => {
    const parent = getParentPath(item.fullPath)
    if (parent) pathsToReload.add(parent)
  })
  pathsToReload.forEach((p) => reloadTreeNodeChildren(p))

  // 网格：本地移除已移动条目（不整表重拉，保持滚动位置与当前浏览状态）；
  // 仅当前正在浏览的目录本身被移动时才切换到父目录（或第一个资源根）并加载
  const movedPaths = new Set(succeeded.map((item) => item.fullPath))
  if (currentViewMode.value === 'folders' && movedPaths.has(tree.currentKey)) {
    const fallback =
      getParentPath(tree.currentKey) ||
      (props.resourcePaths && props.resourcePaths.length > 0 ? props.resourcePaths[0] : '')
    if (fallback) {
      tree.currentKey = fallback
    }
    fetchGridData(tree.currentKey)
  } else {
    grid.rows = grid.rows.filter((f) => !movedPaths.has(f.fullPath))
    grid.filterRows = grid.filterRows.filter((f) => !movedPaths.has(f.fullPath))
  }
}

// 判定移动条目是否为单文件卡片：FileInfo 带 extension 字段直接判定；
// 详情未加载的条目（没有 contentType，如收藏 / 评分视图刚重建的）按图片扩展名兜底；
// 已加载详情的文件夹条目一律按文件夹处理，即使名字以图片扩展名结尾
// （Pixiv 动图作品文件夹 "xxx.gif"），其余走队列路径，行为不变
const isFileCard = (item: any) =>
  !!item.extension || (item.contentType === undefined && isImageFilePath(item.fullPath))

// 单文件直移：逐文件 movePath + 关联记录迁移，返回成功列表与失败数（同步执行，不走任务队列）
const moveFilesDirectly = async (
  fileItems: Array<{ fullPath: string; name: string }>,
  destFolderPath: string
) => {
  const succeeded: Array<{ fullPath: string; name: string }> = []
  let failCount = 0
  for (const item of fileItems) {
    try {
      const res = await window.systemInterface.movePath(item.fullPath, destFolderPath)
      if (!res.success) throw new Error(res.error)
      succeeded.push(item)
      // 文件已到位，同步迁移收藏/评分/历史等关联记录（失败不影响移动，仅记日志）
      try {
        await window.pathMigration.migrateByMove(item.fullPath, destFolderPath)
      } catch (e) {
        console.warn(`迁移关联记录失败: ${item.fullPath}`, e)
      }
    } catch (e) {
      failCount++
      console.error(`移动文件失败: ${item.fullPath}`, e)
    }
  }
  return { succeeded, failCount }
}

// 单文件移动后检查各源父文件夹：父文件夹已无同类内容时提示可删除（删除逻辑与目录树右键一致）
// 视频模块判「剩余视频文件」，漫画模块判「剩余子文件夹（作品）」
const promptDeleteEmptyParents = async (movedFiles: Array<{ fullPath: string }>) => {
  const normalizePath = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  // 资源根目录不提示删除
  const roots = new Set((props.resourcePaths || []).map(normalizePath))
  const parents = [
    ...new Set(movedFiles.map((f) => getParentPath(f.fullPath)).filter(Boolean))
  ]
  for (const parent of parents) {
    if (roots.has(normalizePath(parent))) continue
    let remaining = 0
    let checkLabel = ''
    try {
      if (props.namespace === 'video') {
        remaining = (await window.media.getFiles(parent, undefined, undefined, 'video')).length
        checkLabel = '视频文件'
      } else {
        remaining = (await window.media.getFolderListBasic(parent)).length
        checkLabel = '文件夹'
      }
    } catch (error) {
      console.warn(`检查父文件夹剩余内容失败: ${parent}`, error)
      continue
    }
    if (remaining > 0) continue
    const name = parent.split(/[\\/]/).pop() || parent
    const confirmed = await new Promise<boolean>((resolve) => {
      dialog.warning({
        title: '删除空文件夹',
        content: () =>
          h('div', [
            h('p', `文件夹"${name}"中已没有其他${checkLabel}，是否删除该文件夹？`),
            h(
              'p',
              { style: 'color: #e74c3c;font-weight: bold' },
              '其中的全部文件与子文件夹将被永久删除，此操作不可撤销。'
            )
          ]),
        positiveText: '删除',
        negativeText: '保留',
        onPositiveClick: () => resolve(true),
        onNegativeClick: () => resolve(false),
        onClose: () => resolve(false)
      })
    })
    if (confirmed) await performFolderDelete({ name, fullPath: parent })
  }
}

// 确认移动：文件夹作品进后台队列执行（任务面板显示进度），完成后同步迁移收藏/评分等关联记录；
// 纯单文件移动体量小，直接同步执行不走队列，完成后检查源父文件夹是否已无视频文件
const handleMoveConfirm = async (destFolderPath: string) => {
  const items = moveDialogObject.items
  if (!items.length) return
  moveDialogObject.moving = true
  try {
    // 预统计：关联记录条数（弹窗明细用）+ 逐作品递归文件数与大小（弹窗展示规模，size 供任务面板累计已移动字节）
    const [stats, itemFileStats] = await Promise.all([
      Promise.all(items.map((item) => window.pathMigration.countAffected(item.fullPath))),
      Promise.all(items.map((item) => window.systemInterface.countFiles([item.fullPath])))
    ])
    const fileCount = itemFileStats.reduce((sum, r) => sum + r.count, 0)
    const emptySummary = () =>
      Object.fromEntries(AFFECTED_LABELS.map(([key]) => [key, 0])) as AffectedSummary
    const summary = stats.reduce((acc, cur) => {
      for (const [key] of AFFECTED_LABELS) acc[key] += cur[key]
      return acc
    }, emptySummary())
    // 总是弹窗确认：展示移动文件数与目标位置，有关联记录时附上分表条数
    moveDialogObject.moving = false
    const confirmed = await confirmPathMigration(summary, items.length, fileCount, destFolderPath)
    if (!confirmed) return

    // 纯单文件移动：直接执行，量小无需队列
    if (items.every(isFileCard)) {
      moveDialogObject.moving = true
      const { succeeded, failCount } = await moveFilesDirectly(items, destFolderPath)
      onMoveTaskFinished(succeeded, failCount, destFolderPath, '文件', false)
      moveDialogObject.show = false
      toggleMultiSelectMode(false)
      if (succeeded.length) await promptDeleteEmptyParents(succeeded)
      return
    }

    // 文件夹（或文件+文件夹混合）移动：加入后台任务队列，逐作品移动并迁移关联记录，任务面板显示进度
    queue.addTask({
      site: 'local-move',
      title: '[文件移动] ' + (items.length > 1 ? `移动 ${items.length} 个作品` : items[0].name),
      type: props.namespace,
      payload: {
        items: items.map((item, i) => ({
          fullPath: item.fullPath,
          name: item.name,
          size: itemFileStats[i].size
        })),
        destFolderPath
      },
      onFinish: (succeeded: Array<{ fullPath: string; name: string }>, failCount: number) =>
        onMoveTaskFinished(succeeded, failCount, destFolderPath)
    })
    message.info('已加入任务队列')

    moveDialogObject.show = false
    toggleMultiSelectMode(false)
  } finally {
    moveDialogObject.moving = false
  }
}
// 分享：使用文件名在各站点搜索作品，列出候选结果供用户选择后复制到剪切板
const SHARE_SEARCH_TYPES = ['jmtt', 'pixiv', 'picaman']
// 分享弹窗状态
const shareDialogObject = reactive<{
  show: boolean
  candidates: any[]
  keyword: string
  fileName: string
  loading: boolean
}>({
  show: false,
  candidates: [],
  keyword: '',
  fileName: '',
  loading: false
})

// 计算标题与关键字的匹配可信度（越大越可信）
// 站点标题先提取核心标题（去除作者、汉化组、原作等修饰），避免长标题稀释相似度
const scoreMatch = (title: string, keyword: string): number => {
  const a = normalizeForMatch(extractShareKeyword(title))
  const b = normalizeForMatch(keyword)
  if (!a || !b) return 0
  if (a === b) return 1000
  const la = a.toLowerCase()
  const lb = b.toLowerCase()
  if (la === lb) return 900
  if (la.includes(lb) || lb.includes(la))
    return 500 + (Math.min(la.length, lb.length) / Math.max(la.length, lb.length)) * 100
  // Dice 系数：基于二元字符组的相似度
  const bigrams = (s: string) => {
    const set = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2)
      set.set(g, (set.get(g) || 0) + 1)
    }
    return set
  }
  const mapA = bigrams(la)
  const mapB = bigrams(lb)
  let overlap = 0
  mapA.forEach((count, g) => {
    const cb = mapB.get(g)
    if (cb) overlap += Math.min(count, cb)
  })
  const total = la.length - 1 + lb.length - 1
  return total > 0 ? (overlap * 2 * 100) / total : 0
}

const copyShareInfo = async (info: any): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(
      `作品名:${info.title}
作品ID: ${info.artworkId}
作者: ${info.author}
来源: ${info.source}`
    )
    message.success('已复制分享信息')
    return true
  } catch (error: any) {
    message.error(`复制失败: ${error.message || error}`)
    return false
  }
}

const handleShare = async (folder: FolderInfo) => {
  // 提取核心标题作为搜索关键字（去除作者、汉化组、原作、版本等修饰信息）
  const keyword = extractShareKeyword(folder.name || '')
  if (!keyword) {
    message.error('无法获取作品名称')
    return
  }

  // 立即打开弹窗，在弹窗内显示搜索中状态
  shareDialogObject.candidates = []
  shareDialogObject.keyword = keyword
  shareDialogObject.fileName = folder.name || ''
  shareDialogObject.show = true
  await searchShareCandidates(keyword)
}

// 弹窗内二次编辑关键字后重新搜索
const onShareDialogSearch = async (keyword: string) => {
  shareDialogObject.candidates = []
  shareDialogObject.keyword = keyword
  await searchShareCandidates(keyword)
}

// 各站点搜索作品并填充候选列表（按可信度排序）
const searchShareCandidates = async (keyword: string) => {
  shareDialogObject.loading = true
  try {
    // 各站点并行搜索，取前几个结果获取详情
    const results = await Promise.all(
      SHARE_SEARCH_TYPES.map(async (type) => {
        try {
          const ids = await siteUtils.searchArtworks(type, keyword, 1)
          if (!ids || !Array.isArray(ids) || ids.length === 0) return []
          const topIds = ids.slice(0, 3)
          const infos = await Promise.all(
            topIds.map((id: any) => siteUtils.getArtworkInfo(type, id).catch(() => null))
          )
          return infos.filter(Boolean)
        } catch (error) {
          console.warn(`搜索 ${type} 关键字 ${keyword} 失败:`, error)
          return []
        }
      })
    )

    // 去重（来源+作品ID）并按可信度排序
    const seen = new Set<string>()
    const candidates = results
      .flat()
      .filter((info: any) => {
        if (!info || !info.artworkId) return false
        const key = `${info.source}_${info.artworkId}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map((info: any) => ({ info, score: scoreMatch(info.title, keyword) }))
      .sort((a, b) => b.score - a.score)

    // 填充候选列表（无结果时弹窗内显示空状态）
    shareDialogObject.candidates = candidates
  } catch (error: any) {
    message.error(`搜索作品失败: ${error.message || error}`)
  } finally {
    shareDialogObject.loading = false
  }
}

// 用户在分享弹窗中选择某条候选后复制分享信息
const onShareCandidate = async (info: any) => {
  if (await copyShareInfo(info)) {
    shareDialogObject.show = false
  }
}

// 文件夹右键菜单
async function handleFolderContextMenu(e: MouseEvent, folder: any) {
  e.preventDefault()

  try {
    // 检查文件夹是否已被收藏为标签
    const isFolderTagged = await window.tag.isFolderTagged(folder.fullPath, props.namespace)

    ContextMenu.showContextMenu({
      x: e.x,
      y: e.y,
      theme: 'mac',
      items: [
        {
          label: '移动到...',
          icon: h(NIcon, {
            component: FolderArrowRight24Regular
          }),
          onClick: () => {
            moveDialogObject.items = [folder]
            moveDialogObject.invalidDestinations = [folder.fullPath]
            moveDialogObject.show = true
          }
        },
        {
          label: '重命名',
          icon: h(NIcon, {
            component: Rename20Regular
          }),
          // 根节点是设置里的资源路径，改名会导致配置失配
          hidden: folder.isRoot,
          onClick: () => openRenameDialog(folder, (newName) => onTreeNodeRenamed(folder, newName))
        },
        {
          label: isFolderTagged ? '取消收藏' : '添加到收藏',
          icon: h(NIcon, {
            component: isFolderTagged ? BookmarkOff24Filled : BookmarkAdd24Regular
          }),
          onClick: async () => {
            try {
              if (isFolderTagged) {
                // 取消收藏为标签
                const tag = await window.tag.getTagByFolderPath(folder.fullPath, props.namespace)
                if (tag && tag.id) {
                  await window.tag.deleteTag(tag.id)
                  message.success('已取消收藏为标签')
                  // 更新节点状态并同步顶部分组
                  updateNodeBookmarkStatus(folder.fullPath, false)
                  loadBookmarkGroup()
                }
              } else {
                // 收藏为标签
                const folderName = folder.name || folder.label || '未命名文件夹'
                await window.tag.addFolderTag(folderName, folder.fullPath, props.namespace)
                message.success('已收藏为标签')
                // 更新节点状态并同步顶部分组
                updateNodeBookmarkStatus(folder.fullPath, true)
                loadBookmarkGroup()
              }
            } catch (error: any) {
              message.error(`操作失败: ${error.message || error}`)
            }
          }
        },
        {
          label: '删除',
          icon: h(NIcon, { component: Delete24Filled, color: '#e74c3c' }),
          // 根节点是设置里的资源路径，删除会导致配置失配
          hidden: folder.isRoot,
          onClick: () => confirmTreeDelete(folder)
        }
      ]
    })
  } catch (error: any) {
    message.error(`操作失败: ${error.message || error}`)
  }
}

// 全树剔除指定路径的节点（含收藏分组内的同路径副本）：原地 splice，
// 确定触发响应更新，不依赖父节点重载的间接效果
const removeTreeNodeEverywhere = (folderPath: string) => {
  const strip = (nodes: any[]) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (nodes[i].fullPath === folderPath) {
        nodes.splice(i, 1)
      } else if (Array.isArray(nodes[i].children)) {
        strip(nodes[i].children)
      }
    }
  }
  strip(tree.data)
}

// 清理指向被删文件夹（及其子孙）的收藏标签：不清的话分组重建时死路径
// 节点会被原样建回来
const cleanupDeletedFolderTags = async (folderPath: string) => {
  try {
    const folderTags = (await window.tag.getFolderTags(undefined, props.namespace)) || []
    const norm = (p: string) =>
      p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
    const gone = norm(folderPath)
    await Promise.all(
      folderTags
        .filter((t: any) => {
          const p = norm(String(t.folderPath || ''))
          return p === gone || p.startsWith(gone + '/')
        })
        .map((t: any) => window.tag.deleteTag(t.id))
    )
  } catch (error) {
    console.warn('清理被删文件夹的收藏标签失败:', error)
  }
}

// 执行文件夹删除与全树清理：递归删除文件夹及其全部内容（rm -rf 语义），全树剔除
// 节点、清理收藏标签后重建分组；当前浏览目录在被删子树内时切回父目录
// （树右键删除与单文件移动后的空父文件夹提示共用）
const performFolderDelete = async (folder: { name: string; fullPath: string }) => {
  const success = await window.systemInterface.deleteFolder(folder.fullPath)
  if (!success) {
    message.error(`删除"${folder.name}"失败`)
    return
  }
  message.success(`"${folder.name}"已删除`)
  moveDialogRef.value?.invalidateCache()
  // 全树剔除节点（含收藏分组副本），再清收藏标签、重建分组
  removeTreeNodeEverywhere(folder.fullPath)
  await cleanupDeletedFolderTags(folder.fullPath)
  loadBookmarkGroup()
  // 父节点重载一次取磁盘事实（分组安全版，不再误刷副本）
  const parent = getParentPath(folder.fullPath)
  if (parent) reloadTreeNodeChildren(parent)
  // 当前浏览目录是被删节点或其子孙：切回父目录；父目录是资源根（或不存在）时不跳转，
  // 保持原位由用户自行导航（避免删除后强制回到根节点）
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  const gone = folder.fullPath.replace(/[\\/]+$/, '')
  const cur = tree.currentKey?.replace(/[\\/]+$/, '')
  if (
    currentViewMode.value === 'folders' &&
    cur &&
    (norm(cur) === norm(gone) || norm(cur).startsWith(norm(gone) + '/'))
  ) {
    const parentIsRoot = (props.resourcePaths || []).some((r) => norm(r) === norm(parent))
    if (parent && !parentIsRoot) {
      tree.currentKey = parent
      fetchGridData(parent)
    }
  }
}

// 树节点删除：确认后执行 performFolderDelete
const confirmTreeDelete = (folder: any) => {
  dialog.warning({
    title: '删除确认',
    content: () =>
      h('div', [
        h('p', `确定要删除文件夹"${folder.name}"吗？`),
        h(
          'p',
          { style: 'color: #e74c3c;font-weight: bold' },
          '其中的全部文件与子文件夹将被永久删除，此操作不可撤销。'
        )
      ]),
    positiveText: '确定',
    negativeText: '取消',
    onPositiveClick: () => performFolderDelete(folder)
  })
}

// 更新节点收藏状态
const updateNodeBookmarkStatus = (folderPath: string, isBookmarked: boolean) => {
  // 递归查找并更新树中匹配的节点
  const updateNodeInTree = (nodes: any[]) => {
    for (const node of nodes) {
      if (node.fullPath === folderPath) {
        node.isBookmarked = isBookmarked
        return true // 找到并更新了节点
      }
      if (node.children && updateNodeInTree(node.children)) {
        return true // 在子节点中找到并更新了
      }
    }
    return false // 未找到匹配的节点
  }

  // 更新树数据
  updateNodeInTree(tree.data)
}

// 切换多选模式
const toggleMultiSelectMode = (data?: boolean) => {
  isMultiSelectMode.value = data ?? !isMultiSelectMode.value
  if (!isMultiSelectMode.value) {
    // 退出多选模式时清空选中状态
    selectedCards.value = []
  }
}

// 处理卡片点击事件（用于多选）
const handleCardClick = async (folder: FolderInfo) => {
  if (isMultiSelectMode.value) {
    // 多选模式下切换卡片选中状态
    const index = selectedCards.value.findIndex((card) => card.fullPath === folder.fullPath)
    if (index > -1) {
      selectedCards.value.splice(index, 1)
    } else {
      selectedCards.value.push(folder)
    }
  } else {
    // 非多选模式下执行原有逻辑
    // 这里可以触发原有的点击事件
  }
}

// 检查卡片是否被选中
const isCardSelected = (folder: FolderInfo) => {
  return selectedCards.value.some((card) => card.fullPath === folder.fullPath)
}

// 事件与生命周期
onMounted(async () => {
  refresh()
  // 等自己这一帧渲染完就撤启动画面（index.html 的 #boot-splash）：让真实外壳 + 加载骨架
  // 尽早露面，不等数据。合成器在新一帧画好之前会继续显示已上屏的旧帧，所以这里不需要
  // 等"确实画出来了"——撤早了也只是多显示一会儿启动画面
  await nextTick()
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  revealBootSplash()
})

// 暴露方法
defineExpose({
  scrollToTop: () => virtualGridRef.value?.scrollToTop(),
  scrollToIndex: (index: number) => virtualGridRef.value?.scrollToIndex(index),
  saveScrollPosition: () => virtualGridRef.value?.saveScrollPosition(),
  restoreScrollPosition: () => virtualGridRef.value?.restoreScrollPosition(),
  getScrollPosition: () => virtualGridRef.value?.getScrollPosition() || 0,
  setScrollPosition: (position: number) => virtualGridRef.value?.setScrollPosition(position),
  getStats: () => virtualGridRef.value?.getStats(),
  onTagsChange,
  fetchGridData,
  // 暴露多选模式相关的方法和状态
  isMultiSelectMode: () => isMultiSelectMode.value,
  selectedCards: () => selectedCards.value,
  toggleMultiSelectMode,
  // 暴露当前网格数据
  getFilterRows: () => grid.filterRows,
  // 当前视图模式（随机池范围判定用）
  getViewMode: () => currentViewMode.value
})
</script>

<style lang="scss">
/* 斑点淡出带 SVG 平铺单元（20x28）：四行圆点向边缘渐大（r=0.9/1.7/2.6/3.4），
   首行半圆贴边，行间 5px 错位；x=0 与 x=20 各画一份圆保证平铺接缝处合成整圆。
   以画布底色实心圆点叠加在内容边缘（配合 backdrop 模糊）模拟「蛀空」——
   不用 CSS mask（多层遮罩在 Blink 下渲染不稳），显隐与模糊条同机制 */
$dot-circles: 'M1.6 0a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0z' +
  ' M11.6 0a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0z' +
  ' M-2.6 10.5a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0z' +
  ' M7.4 10.5a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0z' +
  ' M17.4 10.5a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0z' +
  ' M3.3 17.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z' +
  ' M13.3 17.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z' +
  ' M-0.9 24.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0z' +
  ' M9.1 24.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0z' +
  ' M19.1 24.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0z';
$dot-overlay-top: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='28'%3E%3Cpath fill='%234a4656' d='#{$dot-circles}'/%3E%3C/svg%3E");
/* 底带 = 顶带单元垂直翻转（半圆贴底边，点径向内容方向渐大） */
$dot-overlay-bottom: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='28'%3E%3Cg transform='translate(0 28) scale(1 -1)'%3E%3Cpath fill='%234a4656' d='#{$dot-circles}'/%3E%3C/g%3E%3C/svg%3E");
/* 浅色界面主题的同款单元：圆点换成浅色画布底色 #f4f2f7（= 令牌 --ui-canvas 的浅色值）。
   SVG data URI 里引用不了 CSS 变量，故整段 URL 经局部变量 --dot-overlay-* 下发，
   浅色主题在本文件末尾覆盖 */
$dot-overlay-top-light: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='28'%3E%3Cpath fill='%23f4f2f7' d='#{$dot-circles}'/%3E%3C/svg%3E");
$dot-overlay-bottom-light: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='28'%3E%3Cg transform='translate(0 28) scale(1 -1)'%3E%3Cpath fill='%23f4f2f7' d='#{$dot-circles}'/%3E%3C/g%3E%3C/svg%3E");

/* 复用原页面的样式类名以避免大面积改动 */
/* 画布 / 面板 / 文字 / 滚动条配色走界面主题令牌（styles/theme.css），深色即原黑橙画布 */
.home-container {
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
  /* 网格淡出带的圆点单元（默认深色画布底色） */
  --dot-overlay-top: #{$dot-overlay-top};
  --dot-overlay-bottom: #{$dot-overlay-bottom};
  /* 黑橙画布：#4A4656（主题 hover 亮阶）底 + #FF9205 辉光（径向）+ 橙色点阵图案，不使用线性渐变 */
  background-color: var(--ui-canvas);
  background-image: radial-gradient(
      ellipse 85% 65% at 15% 8%,
      var(--ui-glow-a),
      transparent 60%
    ),
    radial-gradient(ellipse 75% 60% at 92% 96%, var(--ui-glow-b), transparent 62%),
    radial-gradient(circle, var(--ui-dot) 1px, transparent 1.6px);
  background-size:
    100% 100%,
    100% 100%,
    26px 26px;
  color: var(--ui-text);

  .navbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 20px;
    /* 悬浮暗色毛玻璃横梁 */
    background: linear-gradient(
        115deg,
        transparent 0%,
        var(--ui-panel-sheen) 100%,
        transparent 50%
      ),
      rgba(var(--ui-panel-rgb), 0.75);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border: 1px solid rgba(var(--ui-overlay-rgb), 0.22);
    border-radius: 16px;
    box-shadow:
      inset 0 1px 0 var(--ui-panel-top-light),
      var(--ui-panel-shadow);
    height: 60px;
    margin: 8px 8px 0;
    flex-shrink: 0;

    &-center {
      flex: 1 1 0%;
      max-width: 28rem;

      .search-input {
        width: 100%;
      }
    }

    &-right {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex: 0 0 auto;
    }
  }

  /* 玻璃面板上的 naive 组件适配（随界面主题令牌翻转）：操作栏按钮/输入框 +
     侧栏标签管理按钮（交互色以内联 CSS 变量下发，需 !important 覆盖） */
  .navbar,
  .tag-filter-controls {
    .n-button--default-type {
      --n-color: rgba(var(--ui-overlay-rgb), 0.08) !important;
      --n-color-hover: rgba(var(--ui-overlay-rgb), 0.16) !important;
      --n-color-pressed: rgba(var(--ui-overlay-rgb), 0.22) !important;
      --n-color-focus: rgba(var(--ui-overlay-rgb), 0.16) !important;
      --n-color-disabled: rgba(var(--ui-overlay-rgb), 0.04) !important;
      --n-text-color: var(--ui-text) !important;
      --n-text-color-hover: var(--ui-accent-text) !important;
      --n-text-color-pressed: var(--ui-accent-text) !important;
      --n-text-color-focus: var(--ui-accent-text) !important;
      --n-text-color-disabled: var(--ui-text-3) !important;
      --n-border: 1px solid rgba(var(--ui-overlay-rgb), 0.18) !important;
      --n-border-hover: 1px solid rgba(255, 146, 5, 0.55) !important;
      --n-border-pressed: 1px solid rgba(255, 146, 5, 0.75) !important;
      --n-border-focus: 1px solid rgba(255, 146, 5, 0.55) !important;
      --n-border-disabled: 1px solid rgba(var(--ui-overlay-rgb), 0.1) !important;
      --n-icon-color: var(--ui-text-2) !important;
      --n-icon-color-hover: var(--ui-accent-text) !important;
      --n-icon-color-pressed: var(--ui-accent-text) !important;
      --n-icon-color-focus: var(--ui-accent-text) !important;
    }

    /* 激活态视图按钮：品牌橙实底（同 theme-config 的 orange 预设） */
    .n-button--primary-type {
      --n-color: #ff9205 !important;
      --n-color-hover: #ffa740 !important;
      --n-color-pressed: #e67e00 !important;
      --n-color-focus: #ffa740 !important;
      --n-text-color: #ffffff !important;
      --n-text-color-hover: #ffffff !important;
      --n-text-color-pressed: #ffffff !important;
      --n-text-color-focus: #ffffff !important;
      --n-border: 1px solid transparent !important;
      --n-border-hover: 1px solid transparent !important;
      --n-border-pressed: 1px solid transparent !important;
      --n-border-focus: 1px solid transparent !important;
    }

    .n-input {
      --n-color: rgba(var(--ui-overlay-rgb), 0.08) !important;
      /* 悬停不变底色（覆盖 naive 默认的浅灰 --n-color-hover），只保留边框反馈 */
      --n-color-hover: rgba(var(--ui-overlay-rgb), 0.08) !important;
      --n-color-focus: rgba(var(--ui-overlay-rgb), 0.12) !important;
      --n-border: 1px solid rgba(var(--ui-overlay-rgb), 0.18) !important;
      --n-border-hover: 1px solid rgba(255, 146, 5, 0.55) !important;
      --n-border-focus: 1px solid rgba(255, 146, 5, 0.75) !important;
      --n-text-color: var(--ui-text) !important;
      --n-caret-color: #ff9205 !important;
      --n-placeholder-color: var(--ui-text-placeholder) !important;
      --n-icon-color: var(--ui-text-2) !important;
      --n-icon-color-hover: var(--ui-accent-text) !important;
      --n-clear-color: var(--ui-text-placeholder) !important;
      --n-clear-color-hover: var(--ui-accent-text) !important;
      --n-clear-color-pressed: var(--ui-accent-text) !important;
    }
  }

  .main-content {
    display: flex;
    flex: 1 1 0%;
    padding: 8px;
    overflow: hidden;
    gap: 10px;
  }

  .sidebar {
    /* 悬浮暗色毛玻璃面板（不带反光条，避免白光突兀） */
    background: linear-gradient(
        115deg,
        transparent 0%,
        var(--ui-panel-sheen) 100%,
        transparent 50%
      ),
      rgba(var(--ui-panel-rgb), 0.75);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border: 1px solid rgba(var(--ui-overlay-rgb), 0.1);
    border-radius: 16px 0 0 16px;
    box-shadow:
      inset 0 1px 0 var(--ui-panel-top-light-soft),
      var(--ui-panel-shadow-side);
    display: flex;
    flex-direction: column;
    width: 20%;
    min-width: 240px;
    overflow: hidden;

    &-hidden {
      display: none;
    }

    &-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      // padding-left: 1rem;
      // padding-right: 1rem;
      // padding-top: 0.75rem;
      // padding-bottom: 0.75rem;
      // border-bottom-width: 1px;
      // border-bottom-color: #e5e7eb;
      flex-shrink: 0;
    }

    &-title-section {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      flex: 1;
    }

    &-title {
      font-size: 0.875rem;
      line-height: 1.25rem;
      font-weight: 500;
      color: var(--ui-accent-text);
      text-shadow: var(--ui-accent-shadow);
      margin: 0;
    }

    &-content {
      flex: 1 1 0%;
      overflow: auto;
      padding: 0.5rem;
    }
  }

  /* 暗色滚动条：橙色胶囊滑块，槽完全透明；作用于 home-container 内全部滚动区域
     （track-piece 不一并置透明的话，Chromium 会给滑块两侧画默认底色） */
  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
    background: transparent;
  }

  ::-webkit-scrollbar-thumb {
    background: var(--ui-scroll);
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--ui-scroll-ring);
  }

  ::-webkit-scrollbar-thumb:hover {
    background: var(--ui-scroll-hover);
  }

  ::-webkit-scrollbar-track,
  ::-webkit-scrollbar-track-piece,
  ::-webkit-scrollbar-corner {
    background: transparent;
    border: none;
    box-shadow: none;
  }

  .folder-tree {
    font-size: 0.875rem;
    line-height: 1.25rem;

    /* 换肤为 #322F3B + #FF9205 配色：naive-ui 将交互色以内联 CSS 变量下发，需 !important 覆盖 */
    --n-node-color-hover: rgba(var(--ui-overlay-rgb), 0.08) !important;
    --n-node-color-pressed: rgba(var(--ui-overlay-rgb), 0.14) !important;
    --n-node-color-active: rgba(255, 146, 5, 0.25) !important;
    --n-node-text-color: var(--ui-text) !important;
    --n-node-text-color-disabled: var(--ui-text-3) !important;
    --n-arrow-color: var(--ui-text-2) !important;
    --n-loading-color: #ff9205 !important;
    --n-line-color: rgba(255, 146, 5, 0.28) !important;
    --n-node-border-radius: 6px !important;

    .n-tree-node {
      transition: background-color 0.2s ease;
    }

    /* 选中节点：#FF9205 辉光缎带 + 暖白加粗标题 */
    .n-tree-node--selected {
      position: relative;

      &::before {
        content: '';
        position: absolute;
        left: 0;
        top: 5px;
        bottom: 5px;
        width: 3px;
        border-radius: 2px;
        background: linear-gradient(to bottom, #ffb457, #ff9205);
        box-shadow:
          1px 0 0 rgba(255, 220, 170, 0.3),
          2px 0 6px rgba(255, 146, 5, 0.5);
      }

      .tree-node-label {
        color: var(--ui-accent-text-bright);
        font-weight: 600;
        text-shadow: var(--ui-strong-shadow);
      }
    }
  }

  .content-area {
    flex: 1 1 0%;
    overflow: hidden;
    position: relative;
    /* 两行：筛选栏（仅最近下载视图有）+ 网格位。加载骨架与真实网格都放在第 2 行的同一格：
       骨架淡出时盖在网格上、位置不变（交叉过渡见 grid-skeleton 的 is-leaving） */
    display: grid;
    grid-template:
      auto minmax(0, 1fr) /
      minmax(0, 1fr);
  }

  .grid-view {
    grid-area: 2 / 1;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    position: relative;
    // border-radius: 16px 0 0 16px;
    /* 淡出带：边缘 28px 的「磨砂 + 画布色圆点」叠加层——磨砂虚化内容，
       圆点以画布底色覆盖其上模拟蛀空；显隐由 gridAtTop/gridAtBottom 驱动，随类
       切换同帧生效。backdrop-filter 只在激活态开启（避免常驻合成层） */
    &::before,
    &::after {
      content: '';
      position: absolute;
      left: 0;
      right: 10px;
      height: 28px;
      z-index: 3;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.25s ease;
      background-repeat: repeat-x;
      background-size: 20px 28px;
    }

    &::before {
      top: 0;
      background-image: var(--dot-overlay-top);
    }

    &::after {
      bottom: 0;
      background-image: var(--dot-overlay-bottom);
    }

    &.fade-top::before,
    &.fade-bottom::after {
      opacity: 1;
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
    }
  }

  /* 最近下载视图的筛选 tag 栏 */
  .view-filter-bar {
    grid-area: 1 / 1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-bottom: 1px solid rgba(255, 146, 5, 0.25);
    background: rgba(var(--ui-bar-rgb), 0.55);
  }

  .empty-state {
    flex: 1 1 0%;
    display: flex;
    align-items: center;
    justify-content: center;

    /* 暗色画布上的空状态文字提亮（naive 默认是深灰） */
    .n-empty__description {
      color: var(--ui-text-placeholder);
    }
  }

  .empty-data-state {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    width: 100%;
    padding: 2rem;

    .n-empty__description {
      color: var(--ui-text-placeholder);
    }
  }

  /* 标签树视图样式 */
  .tag-tree-view {
    padding: 0.5rem;
    height: 100%;
    display: flex;
    flex-direction: column;
    color: var(--ui-text);
  }

  .tag-filter-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.75rem;
    flex-shrink: 0;
  }

  .tag-filter-title {
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--ui-accent-text);
    letter-spacing: 1px;
    text-shadow: var(--ui-accent-shadow);
    margin: 0;
  }

  .tag-filter-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .hint-text {
    white-space: nowrap;
  }

  .tag-filter-list {
    flex: 1;
    overflow: auto;
  }

  .empty-tags {
    text-align: center;
    color: var(--ui-text-placeholder);
    padding-top: 1rem;
    padding-bottom: 1rem;
  }

  .tag-items {
    & > :not([hidden]) ~ :not([hidden]) {
      margin-top: 4px;
    }
  }

  /* 文件夹标签样式 */
  .tag-section {
    margin-bottom: 1rem;
  }

  .tag-section-title {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ui-text-placeholder);
    margin-bottom: 0.5rem;
    padding-left: 0.25rem;
  }

  .folder-tag {
    cursor: pointer;
    transition: background-color 0.2s;

    &:hover {
      background-color: rgba(var(--ui-overlay-rgb), 0.08);
      border-radius: 4px;
    }
  }

  .folder-tag-content {
    display: flex;
    align-items: center;
    padding: 0.5rem;
    width: 100%;
  }

  .folder-icon {
    // margin-right: 2px;
    color: var(--ui-text-2);
  }

  .folder-tag-label {
    font-weight: 500;
  }

  /* 树节点图标样式 */
  .tree-node-content {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  /* 根节点：琥珀色铭牌（#FF9205 亮调） */
  .root-tree-node {
    font-weight: 600;
    font-size: 13px;
    color: var(--ui-accent-text);
    padding: 4px 0;
    letter-spacing: 1px;
    text-shadow: var(--ui-accent-shadow);

    .root-folder-icon {
      color: #ff9205;
      flex-shrink: 0;
    }

    .root-node-label {
      font-size: 12px;
      color: var(--ui-accent-text);
      font-weight: 600;
      letter-spacing: 1px;
      text-shadow: var(--ui-accent-shadow);
    }
  }

  /* 收藏书签：#FF9205 徽记 */
  .bookmark-icon {
    color: #ff9205;
    filter: drop-shadow(0 0 4px rgba(255, 146, 5, 0.45));
    flex-shrink: 0;
  }

  .tree-node-label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 搜索命中片段：琥珀高亮（与书签/根铭牌同色系） */
  .tree-search-hit {
    color: #ff9205;
    font-weight: 600;
  }

  /* 目录树搜索：无结果空态 / 超出上限的截断提示 */
  .tree-search-empty,
  .tree-search-more {
    padding: 24px 8px;
    text-align: center;
    font-size: 12px;
    color: rgba(var(--ui-overlay-rgb), 0.55);
  }

  .tree-search-more {
    padding: 6px 8px 2px;
  }

  /* 根节点之间的分隔线：naive-ui 无 --root 修饰类，根节点行由 .root-tree-node 锚定（子树渲染在前一个 wrapper 内，兄弟 wrapper 即相邻根） */
  .folder-tree {
    .n-tree-node-wrapper
      + .n-tree-node-wrapper
      > .n-tree-node:has(> .n-tree-node-content .root-tree-node) {
      border-top: 1px solid rgba(255, 146, 5, 0.28);
      box-shadow: var(--ui-groove);
      margin-top: 6px;
      padding-top: 4px;
    }
  }

  /* 标签项样式 */
  .tag-item {
    cursor: pointer;
    padding: 4px;
    border-radius: 4px;
    transition: background-color 0.2s;
    user-select: none;

    &:hover {
      background-color: rgba(var(--ui-overlay-rgb), 0.08);
    }

    /* 选中标签：同目录树的 #FF9205 缎带 */
    &.tag-selected {
      background-color: rgba(255, 146, 5, 0.25);
      border-left: 3px solid #ff9205;
      color: var(--ui-accent-text-bright);
    }
  }

  .tag-item-content {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }

  .tag-label {
    flex: 1;
    margin-left: 0.5rem;
  }
  .multi-selecting {
    div {
      pointer-events: none;
    }
  }
  /* 多选模式样式 */
  .selected-card {
    position: relative;

    &::after {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      border: 3px solid #18a058;
      border-radius: 12px;
      pointer-events: none;
      z-index: 1;
    }

    &::before {
      content: '✓';
      position: absolute;
      top: 8px;
      left: 8px;
      width: 24px;
      height: 24px;
      background-color: #18a058;
      color: white;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      font-weight: bold;
      z-index: 2;
      pointer-events: none;
    }
  }
  .bookmarked-card {
    position: relative;
    &::before {
      content: '已在收藏中';
      position: absolute;
      top: 40%;
      left: 0;
      width: 100%;
      height: 30px;
      background-color: #18a058;
      color: white;
      border-radius: 0px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      font-weight: bold;
      z-index: 2;
      pointer-events: none;
    }
  }

  /* 加载骨架（目录树行 / 网格卡片位）：纯色块 + 不透明度呼吸。原先这里是"半透明纱 +
     模糊 + 菊花"的遮罩——首屏用到的每种绘制效果（模糊 / 渐变 / 阴影）都要 GPU 现编
     shader，会把真正的内容一起拖晚，加载态自己也得尽量便宜。
     几何与 index.html 的启动画面（#boot-splash）保持一致，两者交接时不跳动 */

  .tree-skeleton {
    /* 高度钉为侧栏可视高度：骨架行数是按大窗口备的，不钉住会在侧栏里顶出一根滚动条 */
    height: 100%;
    display: flex;
    flex-direction: column;
    /* 行距 30 = 真实目录树节点的行距；第二行对应收藏分组下的第一个资源根
       （分组标题下方间距更大），都与真实树对齐 */
    gap: 16px;
    padding: 10px 2px 0;
    overflow: hidden;

    &__row {
      // 定高容器里行不能被压扁（多出的行靠上面的 overflow 裁掉）
      flex-shrink: 0;
      height: 14px;
      border-radius: 6px;
      background: rgba(var(--ui-overlay-rgb), 0.1);
      animation: rb-breathe 1.4s ease-in-out infinite alternate;

      &:nth-child(2) {
        margin-top: 14px;
      }

      &:nth-child(4n + 1) {
        width: 62%;
      }
      &:nth-child(4n + 2) {
        width: 78%;
      }
      &:nth-child(4n + 3) {
        width: 54%;
        margin-left: 12%;
      }
      &:nth-child(4n + 4) {
        width: 70%;
        margin-left: 12%;
      }
    }
  }

  .grid-skeleton {
    grid-area: 2 / 1;
    min-height: 0;
    min-width: 0;
    display: grid;
    /* 列数 / 行高 / 间距同 virtual-grid 的网格（尺寸见 theme.css 的 --grid-cell-*） */
    grid-template-columns: repeat(auto-fill, minmax(var(--grid-cell-w), 1fr));
    grid-auto-rows: var(--grid-cell-h);
    gap: var(--grid-cell-gap);
    align-content: start;
    /* 右侧 18 = 网格自身的 10 + 真实网格给滚动条预留的 8（scrollbar-gutter: stable） */
    padding: 1px 18px 5px 0;
    overflow: hidden;

    /* 网格挂载后的淡出（is-leaving 由 JS 加上，透明度由 fadeOutGridSkeleton 逐帧写）：
       盖住网格连同它上下边缘的淡出带（z-index 3）。色块保持半透明——下面的卡片隔着色块
       隐约可见、随色块淡出亮起来；呼吸停在最浓一档，免得内容跟着一起闪 */
    &.is-leaving {
      z-index: 4;
      pointer-events: none;

      .grid-skeleton__card {
        animation: none;
      }
    }

    &__card {
      width: 100%;
      height: 100%;
      border-radius: 12px;
      background: rgba(var(--ui-panel-rgb), 0.55);
      animation: rb-breathe 1.4s ease-in-out infinite alternate;
    }
  }
}

/* 骨架的呼吸：只动不透明度（骨架的淡出由 JS 逐帧写 opacity，不走关键帧） */
@keyframes rb-breathe {
  from {
    opacity: 0.55;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  /* 网格的淡出在 JS 侧已直接跳过（prefersReducedMotion），这里只管呼吸 */
  .home-container .tree-skeleton__row,
  .home-container .grid-skeleton__card {
    animation: none;
  }
}

/* 浅色界面主题：淡出带圆点换成浅色画布底色（见文件头部说明） */
:root[data-theme='light'] .home-container {
  --dot-overlay-top: #{$dot-overlay-top-light};
  --dot-overlay-bottom: #{$dot-overlay-bottom-light};
}
</style>
