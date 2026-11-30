<template>
  <div class="actor-video-container">
    <!-- 视图切换按钮 -->
    <div v-if="!onlinePlayer.show && !isReading" class="view-toggle">
      <n-button size="small" type="success" @click="toggleView">
        {{ viewMode === 'webview' ? '切换到应用视图' : '切换到网页视图' }}
      </n-button>
    </div>

    <!-- 网页视图 -->
    <webview
      v-if="viewMode === 'webview'"
      ref="mainWebviewRef"
      class="main-webview"
      src="https://missav.ws"
      partition="persist:thirdparty"
      allowpopups
    />

    <!-- 应用视图 -->
    <template v-else>
      <!-- 左侧演员列表 -->
      <div class="actor-sidebar">
        <div class="actor-sidebar__header">
          <n-input v-model:value="keyword" placeholder="搜索演员..." clearable size="small">
            <template #prefix>
              <n-icon :component="Search24Regular" />
            </template>
          </n-input>
          <div class="actor-sidebar__add">
            <n-input
              v-model:value="newActressName"
              placeholder="添加演员名称..."
              size="small"
              @keyup.enter="addActress"
            />
            <n-button size="small" :disabled="!newActressName.trim()" @click="addActress">
              <template #icon>
                <n-icon :component="Add24Regular" />
              </template>
            </n-button>
          </div>
        </div>
        <div class="actor-sidebar__body">
          <div class="actor-list">
            <div
              v-for="item in filteredActresses"
              :key="item.slug"
              class="actor-item"
              :class="{ 'actor-item--active': currentSlug === item.slug }"
              @click="onSelectActress(item)"
            >
              <n-icon
                class="actor-item__fav"
                :class="{ 'actor-item__fav--active': isFavorited(item.slug) }"
                :component="isFavorited(item.slug) ? Star24Filled : Star24Regular"
                size="14"
                @click.stop="toggleFavorite(item)"
              />
              <span class="actor-item__name" :title="item.name">{{ item.name }}</span>
            </div>
            <n-empty
              v-if="!filteredActresses.length && !actressLoading"
              description="暂无演员数据"
              style="margin-top: 40px"
            />
          </div>
        </div>
      </div>

      <!-- 右侧作品列表 -->
      <div class="video-pane">
        <div class="video-pane__header">
          <div class="video-pane__title">
            <template v-if="currentActress"> {{ currentActress.name }} 的作品 </template>
            <template v-else>请选择左侧演员</template>
          </div>
          <div class="video-pane__actions">
            <n-select
              v-model:value="sort"
              :options="sortOptions"
              size="small"
              style="width: 120px"
              @update:value="reloadVideos"
            />
            <n-button size="small" :disabled="!currentSlug" @click="reloadVideos">刷新</n-button>
          </div>
        </div>

        <div class="video-pane__body">
          <n-spin :show="videoLoading && videos.length === 0">
            <template v-if="currentSlug">
              <responsive-virtual-grid
                v-if="videos.length"
                ref="videoListRef"
                :items="videos"
                key-field="url"
                :overscan="3"
                :min-item-width="280"
                :max-item-width="280"
                :aspect-ratio="1"
                :gap="12"
                class="video-virtual-grid"
                @scroll="onVideoScroll"
              >
                <template #default="{ item }">
                  <div class="video-card" @contextmenu.prevent>
                    <div class="video-card__cover">
                      <img
                        v-if="item.coverUrl"
                        :src="getCoverSrc(item)"
                        referrerpolicy="no-referrer"
                        @error="onVideoCoverError(item, $event)"
                      />
                      <div v-else class="video-card__cover-placeholder">
                        <n-icon :component="VideoClipMultiple24Regular" size="28" color="#cbd5e1" />
                      </div>
                      <div
                        v-if="item.dvdId"
                        class="video-card__badge video-card__badge--left"
                        @click.stop="copyText(item.dvdId)"
                      >
                        {{ item.dvdId }}
                      </div>
                      <div
                        v-if="item.isUncensored"
                        class="video-card__badge video-card__badge--right"
                      >
                        无码
                      </div>
                      <div
                        v-if="isDownloaded(item)"
                        class="video-card__badge video-card__badge--downloaded"
                        title="已下载到本地，点击打开"
                        @click.stop="openLocal(item)"
                      >
                        <n-icon :component="CheckmarkCircle24Filled" size="12" />
                        已下载
                      </div>
                    </div>
                    <div class="video-card__info">
                      <div class="video-card__title" :title="item.title">{{ item.title }}</div>
                      <div class="video-card__actions">
                        <n-button
                          size="tiny"
                          secondary
                          :loading="item._ptLoading"
                          @click="openBtDialog(item)"
                        >
                          <template #icon>
                            <n-icon :component="CloudDownload" />
                          </template>
                          BT
                        </n-button>
                        <n-button
                          size="tiny"
                          secondary
                          type="success"
                          :loading="item._playLoading"
                          @click="playOnline(item)"
                        >
                          <template #icon>
                            <n-icon :component="PlayCircle" />
                          </template>
                          播放
                        </n-button>
                        <n-button size="tiny" secondary @click="openVideo(item)">
                          <template #icon>
                            <n-icon :component="Open24Regular" />
                          </template>
                        </n-button>
                      </div>
                    </div>
                  </div>
                </template>
              </responsive-virtual-grid>
              <n-empty v-else-if="!videoLoading" description="暂无作品" style="margin-top: 60px" />
              <div v-if="videoLoading && videos.length > 0" class="load-more-tip">
                <n-spin size="small" /> 加载更多...
              </div>
              <div v-else-if="!hasMore && videos.length > 0" class="load-more-tip">没有更多了</div>
            </template>
            <n-empty v-else description="请选择左侧演员查看作品" style="margin-top: 60px" />
          </n-spin>
        </div>
      </div>

      <bt-links-dialog
        v-model:show="btDialog.show"
        :dvdId="btDialog.dvdId"
        :title="btDialog.title"
      />

      <!-- Cloudflare 人机验证覆盖层 -->
      <div v-if="needVerify" class="verify-overlay">
        <div class="verify-overlay__bar">
          <span class="verify-overlay__tip">
            <template v-if="verifyPassed">已通过验证，点击下方按钮继续</template>
            <template v-else>正在打开 missav.ws，请在页面中完成人机验证…</template>
          </span>
          <div class="verify-overlay__actions">
            <n-button size="small" :disabled="!verifyPassed" type="primary" @click="onVerifyDone">
              完成验证
            </n-button>
            <n-button size="small" @click="onVerifyCancel">取消</n-button>
          </div>
        </div>
        <webview
          ref="verifyWebviewRef"
          class="verify-overlay__webview"
          src="https://missav.ws"
          partition="persist:thirdparty"
          allowpopups
        />
      </div>

      <!-- 全屏播放器覆盖层：沉浸式盖住模式下 Teleport 到 body 钉在视口，
           盖住侧栏与顶部栏；平时原地铺满内容区 -->
      <Teleport to="body" :disabled="!immersiveCover">
        <div v-if="isReading" class="reader-overlay" :class="{ 'immersive-cover': immersiveCover }">
          <reader-view
            :key="currentFilePath"
            :file-path="encodeURIComponent(currentFilePath)"
            module="video"
            :has-next="hasNext"
            :has-prev="hasPrev"
            @close="closeReader"
            @next="loadNext"
            @prev="loadPrev"
          />
        </div>
      </Teleport>

      <!-- 在线流媒体播放器覆盖层 -->
      <div v-if="onlinePlayer.show" class="online-player">
        <div class="online-player__bar">
          <n-button size="small" type="primary" @click="closeOnlinePlayer">返回</n-button>
          <span class="online-player__title" :title="onlinePlayer.title">{{
            onlinePlayer.title
          }}</span>
          <div class="online-player__bar-right">
            <div class="online-player__auto-next" title="播完当前作品自动播放列表中的下一个">
              <span>连播</span>
              <n-switch size="small" :value="autoNext" @update:value="setAutoNext" />
            </div>
            <div v-if="onlinePlayer.sources.length > 1" class="online-player__quality">
              <n-button
                v-for="(s, i) in onlinePlayer.sources"
                :key="s.url"
                size="tiny"
                :type="i === onlinePlayer.currentIndex ? 'success' : 'primary'"
                @click="switchSource(i)"
              >
                {{ s.label }}
              </n-button>
            </div>
          </div>
        </div>
        <div class="online-player__stage">
          <n-spin v-if="onlinePlayer.loading" size="large" class="online-player__spin" />
          <video
            v-show="!onlinePlayer.loading"
            ref="onlineVideoRef"
            class="online-player__video"
            controls
            autoplay
            @error="onOnlineVideoError"
            @ended="onOnlineVideoEnded"
          />
          <div v-if="onlinePlayer.error" class="online-player__error">
            <n-empty :description="onlinePlayer.error" />
          </div>
        </div>

        <!-- 缩略图抽屉：复用阅读器的 thumbnail-panel（拉手/单列/全屏三态交互一致），
             数据源是当前演员已加载的作品列表，点击缩略图切换播放 -->
        <thumbnail-panel
          :items="panelVideoItems"
          :resolve="resolveVideoThumb"
          :current-keys="onlinePlayer.currentKey ? [onlinePlayer.currentKey] : []"
          :title="currentActress?.name || '作品列表'"
          :reset-key="currentSlug || undefined"
          empty-text="该演员下暂无作品"
          thumb-ratio="16 / 9"
          @jump="onPanelVideoJump"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts" name="actorVideo">
import {
  Search24Regular,
  Person24Regular,
  Open24Regular,
  VideoClipMultiple24Regular,
  Star24Regular,
  Star24Filled,
  Add24Regular,
  CheckmarkCircle24Filled
} from '@vicons/fluent'
import { CloudDownload, PlayCircle } from '@vicons/ionicons5'
import Hls from 'hls.js'
import ResponsiveVirtualGrid from '@renderer/components/responsive-virtual-grid.vue'
import BtLinksDialog from '@renderer/components/bt-links-dialog.vue'
import ThumbnailPanel from '@renderer/components/thumbnail-panel.vue'
import type { ThumbPanelItem } from '@renderer/components/thumbnail-panel.vue'
import ReaderView from '@renderer/views/reader/index.vue'
import { immersiveCover } from '@renderer/views/reader/reader-state'
import { useSettingStore } from '@renderer/plugins/store'

interface Actress {
  name: string
  slug: string
  coverUrl: string
}
interface VideoItem {
  title: string
  href: string
  url: string
  coverUrl: string
  dvdId?: string
  isUncensored?: boolean
  _ptLoading?: boolean
  _playLoading?: boolean
  _retry?: number
}

const message = useMessage()
const settingStore = useSettingStore()

// 视图模式：默认进入显示网页
const viewMode = ref<'webview' | 'native'>('native')
const mainWebviewRef = ref<any>(null)
const nativeInited = ref(false)

async function toggleView() {
  if (viewMode.value === 'webview') {
    viewMode.value = 'native'
    if (!nativeInited.value) {
      nativeInited.value = true
      const ok = await ensureAccess()
      if (ok) loadActresses()
    }
  } else {
    viewMode.value = 'webview'
  }
}

const actresses = ref<Actress[]>([])
const actressLoading = ref(false)
const keyword = ref('')

// Cloudflare 人机验证状态
const needVerify = ref(false)
const verifyPassed = ref(false)
const verifyWebviewRef = ref<any>(null)

const CHALLENGE_TITLES = ['just a moment', '请注意', '请稍候', 'checking your browser']

async function isChallengePage(wv: any): Promise<boolean> {
  try {
    const title: string = await wv.executeJavaScript('document.title')
    const t = (title || '').trim().toLowerCase()
    if (!t) return true
    return CHALLENGE_TITLES.some((c) => t.includes(c))
  } catch {
    return true
  }
}

async function setupVerifyWebview() {
  await nextTick()
  const wv = verifyWebviewRef.value
  if (!wv) return
  const check = async () => {
    const blocked = await isChallengePage(wv)
    verifyPassed.value = !blocked
  }
  wv.addEventListener('dom-ready', check)
  wv.addEventListener('did-navigate', check)
  wv.addEventListener('did-navigate-in-page', check)
}

function onVerifyDone() {
  needVerify.value = false
  verifyPassed.value = false
  loadActresses()
}

function onVerifyCancel() {
  needVerify.value = false
  verifyPassed.value = false
  message.warning('未通过验证，数据可能无法加载')
}

async function ensureAccess(): Promise<boolean> {
  try {
    const ok = await window.missav.checkAccess()
    if (ok) return true
  } catch {
    // 检测失败时继续弹出验证窗口
  }
  needVerify.value = true
  await setupVerifyWebview()
  return false
}

const FAV_STORAGE_KEY = 'actor-video:favorites'
const CUSTOM_STORAGE_KEY = 'actor-video:custom-actresses'
const favoriteSlugs = ref<string[]>(loadFavorites())
const customActresses = ref<Actress[]>(loadCustomActresses())

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function loadCustomActresses(): Actress[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(favoriteSlugs.value))
  } catch (e) {
    console.error(e)
  }
}

function saveCustomActresses() {
  try {
    localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(customActresses.value))
  } catch (e) {
    console.error(e)
  }
}

function isCustom(slug: string) {
  return customActresses.value.some((a) => a.slug === slug)
}

function isFavorited(slug: string) {
  return favoriteSlugs.value.includes(slug)
}

function toggleFavorite(item: Actress) {
  const idx = favoriteSlugs.value.indexOf(item.slug)
  if (idx >= 0) {
    favoriteSlugs.value.splice(idx, 1)
    // 自定义添加的演员取消收藏后移除
    const cIdx = customActresses.value.findIndex((a) => a.slug === item.slug)
    if (cIdx >= 0) {
      customActresses.value.splice(cIdx, 1)
      saveCustomActresses()
    }
  } else {
    favoriteSlugs.value.push(item.slug)
  }
  saveFavorites()
}

const newActressName = ref('')

function addActress() {
  const name = newActressName.value.trim()
  if (!name) return
  const slug = name
  // 已存在则仅置顶（加入收藏）
  if (!customActresses.value.some((a) => a.slug === slug)) {
    customActresses.value.unshift({ name, slug, coverUrl: '' })
    saveCustomActresses()
  }
  if (!favoriteSlugs.value.includes(slug)) {
    favoriteSlugs.value.push(slug)
    saveFavorites()
  }
  // 合并进当前列表
  if (!actresses.value.some((a) => a.slug === slug)) {
    actresses.value.unshift({ name, slug, coverUrl: '' })
  }
  newActressName.value = ''
  message.success(`已添加 ${name}`)
}

const filteredActresses = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const list = kw
    ? actresses.value.filter(
        (a) => a.name.toLowerCase().includes(kw) || a.slug.toLowerCase().includes(kw)
      )
    : actresses.value
  return [...list].sort((a, b) => {
    const fa = isFavorited(a.slug)
    const fb = isFavorited(b.slug)
    if (fa === fb) return 0
    return fa ? -1 : 1
  })
})

const currentSlug = ref('')
const currentActress = computed(() => actresses.value.find((a) => a.slug === currentSlug.value))

const videos = ref<VideoItem[]>([])
const videoLoading = ref(false)
const page = ref(1)
const hasMore = ref(false)
const sort = ref('released_at')
const videoListRef = ref<any>(null)

const btDialog = reactive({
  show: false,
  dvdId: '',
  title: 'BT 下载链接'
})

const sortOptions = [
  { label: '播放量', value: 'views' },
  { label: '最新', value: 'released_at' },
  { label: '收藏', value: 'bookmarks' }
]

async function loadActresses() {
  actressLoading.value = true
  try {
    const list = await window.missav.getActresses()
    // 合并自定义演员（去重，自定义置前）
    const customs = customActresses.value.filter((c) => !list.some((a) => a.slug === c.slug))
    actresses.value = [...customs, ...list]
  } catch (e) {
    console.error(e)
    // 访问被拒（403）时引导用户进行人机验证
    ensureAccess()
    message.error('演员列表获取失败，可能需要完成人机验证')
  } finally {
    actressLoading.value = false
  }
}

// 本地下载检测：缓存当前演员本地已有的作品文件夹名 -> 完整路径
const downloadedMap = ref<Map<string, string>>(new Map())

function normalizeCode(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function folderMatchesDvdId(folderName: string, dvdId: string): boolean {
  const nd = normalizeCode(dvdId)
  if (!nd) return false
  const nf = normalizeCode(folderName)
  const idx = nf.indexOf(nd)
  if (idx === -1) return false
  const after = nf[idx + nd.length]
  return !after || !/\d/.test(after)
}

async function refreshDownloadedMap(actressName: string) {
  const map = new Map<string, string>()
  if (!actressName) {
    downloadedMap.value = map
    return
  }
  const paths = settingStore.setting.videoResourcePaths || []
  const lowerTarget = actressName.trim().toLowerCase()
  for (const root of paths) {
    if (!root) continue
    let actressDirs: { name: string; fullPath: string }[] = []
    try {
      actressDirs = await window.media.getFolderTree(root, false)
    } catch {
      continue
    }
    const actressDir = actressDirs.find((d) => d.name.trim().toLowerCase() === lowerTarget)
    if (!actressDir) continue
    // 作品目录（文件夹形式）
    let workDirs: { name: string; fullPath: string }[] = []
    try {
      workDirs = await window.media.getFolderTree(actressDir.fullPath, false)
    } catch {
      continue
    }
    for (const w of workDirs) {
      if (!map.has(w.name)) map.set(w.name, w.fullPath)
    }
    // 作品目录（单个视频文件形式）
    try {
      const files = await window.media.getFiles(actressDir.fullPath, undefined, undefined, 'video')
      for (const f of files) {
        if (!map.has(f.name)) map.set(f.name, f.fullPath)
      }
    } catch {
      // 忽略文件读取失败
    }
  }
  downloadedMap.value = map
}

function getLocalPath(item: VideoItem): string | null {
  if (!item.dvdId) return null
  for (const [folderName, fullPath] of downloadedMap.value) {
    if (folderMatchesDvdId(folderName, item.dvdId)) return fullPath
  }
  return null
}

function isDownloaded(item: VideoItem): boolean {
  return !!getLocalPath(item)
}

// 本地播放器覆盖层状态（导航范围为当前演员本地所有作品）
const isReading = ref(false)
const currentFilePath = ref('')
const currentFileIndex = ref(-1)

const localRows = computed(() => Array.from(downloadedMap.value.values()))

const hasNext = computed(() => {
  if (currentFileIndex.value < 0) return false
  return currentFileIndex.value < localRows.value.length - 1
})
const hasPrev = computed(() => {
  if (currentFileIndex.value < 0) return false
  return currentFileIndex.value > 0
})

function openLocal(item: VideoItem) {
  const p = getLocalPath(item)
  if (!p) return
  currentFilePath.value = p
  currentFileIndex.value = localRows.value.findIndex((f) => f === p)
  isReading.value = true
}

function closeReader() {
  isReading.value = false
  currentFilePath.value = ''
  currentFileIndex.value = -1
}

function loadNext() {
  const nextIndex = currentFileIndex.value + 1
  if (nextIndex < localRows.value.length) {
    currentFilePath.value = localRows.value[nextIndex]
    currentFileIndex.value = nextIndex
  }
}

function loadPrev() {
  const prevIndex = currentFileIndex.value - 1
  if (prevIndex >= 0) {
    currentFilePath.value = localRows.value[prevIndex]
    currentFileIndex.value = prevIndex
  }
}

async function onSelectActress(item: Actress) {
  if (currentSlug.value === item.slug) return
  currentSlug.value = item.slug
  downloadedMap.value = new Map()
  refreshDownloadedMap(item.name)
  await reloadVideos()
}

function reloadVideos() {
  videos.value = []
  page.value = 1
  hasMore.value = false
  if (currentActress.value?.name) {
    refreshDownloadedMap(currentActress.value.name)
  }
  loadVideos()
}

async function loadVideos() {
  if (!currentSlug.value || videoLoading.value) return
  videoLoading.value = true
  try {
    const res = await window.missav.getVideos(currentSlug.value, page.value, sort.value)
    videos.value = videos.value.concat(res.list)
    hasMore.value = res.hasMore
  } catch (e) {
    console.error(e)
    message.error('作品列表获取失败')
    hasMore.value = false
  } finally {
    videoLoading.value = false
  }
}

function onVideoScroll(e: Event) {
  const target = e.target as HTMLElement
  if (!target) return
  const bottom = target.scrollTop + target.clientHeight >= target.scrollHeight - 200
  if (bottom && hasMore.value && !videoLoading.value) {
    page.value += 1
    loadVideos()
  }
}

function openVideo(item: VideoItem) {
  window.open(item.url)
}

// ===== 在线流媒体播放（hls.js + 主进程注入 Referer/Origin/CORS） =====
const onlineVideoRef = ref<HTMLVideoElement | null>(null)
let hlsInstance: Hls | null = null
const onlinePlayer = reactive({
  show: false,
  loading: false,
  error: '',
  title: '',
  url: '',
  sources: [] as Array<{ key: string; url: string; label: string }>,
  currentIndex: 0,
  /** 正在播放的作品（videos 列表项的 url，作缩略图面板高亮 key） */
  currentKey: ''
})

function destroyHls() {
  if (hlsInstance) {
    hlsInstance.destroy()
    hlsInstance = null
  }
  if (onlineVideoRef.value) {
    onlineVideoRef.value.removeAttribute('src')
    onlineVideoRef.value.load()
  }
}

async function playOnline(item: VideoItem) {
  if (item._playLoading) return
  item._playLoading = true
  onlinePlayer.error = ''
  onlinePlayer.loading = true
  onlinePlayer.title = item.title || item.dvdId || '在线播放'
  onlinePlayer.sources = []
  onlinePlayer.currentIndex = 0
  onlinePlayer.currentKey = item.url
  onlinePlayer.show = true
  try {
    const info = await window.missav.getVideoInfo(item.url)
    if (!info.sources.length || !info.sources[0].url) {
      throw new Error('未能解析到播放地址')
    }
    onlinePlayer.sources = info.sources
    onlinePlayer.currentIndex = 0
    // 为媒体 CDN 注入同源凭证与 CORS
    await window.missav.attachStreamHeaders({
      referer: info.referer,
      origin: info.origin,
      hosts: [info.host]
    })
    onlinePlayer.url = info.sources[0].url
    await nextTick()
    await startHls(info.sources[0].url)
  } catch (e: any) {
    console.error(e)
    onlinePlayer.error =
      e?.code === 'BLOCKED' ? '访问被拦截，请先完成人机验证' : e?.message || '播放失败'
    onlinePlayer.loading = false
  } finally {
    item._playLoading = false
  }
}

function startHls(url: string) {
  return new Promise<void>((resolve) => {
    const video = onlineVideoRef.value
    if (!video) return resolve()

    destroyHls()

    // 原生 HLS（理论上不会命中，预留）
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url
      video.addEventListener(
        'loadedmetadata',
        () => {
          onlinePlayer.loading = false
          resolve()
        },
        { once: true }
      )
      video.addEventListener(
        'error',
        () => {
          onlinePlayer.loading = false
          onlinePlayer.error = '视频加载失败'
          resolve()
        },
        { once: true }
      )
      return
    }

    if (!Hls.isSupported()) {
      onlinePlayer.loading = false
      onlinePlayer.error = '当前环境不支持 HLS 播放'
      return resolve()
    }

    const hls = new Hls({ enableWorker: true, lowLatencyMode: false })
    hlsInstance = hls
    hls.loadSource(url)
    hls.attachMedia(video)
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      onlinePlayer.loading = false
      video.play().catch(() => {})
      resolve()
    })
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (data.fatal) {
        onlinePlayer.loading = false
        onlinePlayer.error = `播放错误：${data.details || data.type}`
        resolve()
      }
    })
  })
}

function onOnlineVideoError() {
  onlinePlayer.loading = false
  if (!onlinePlayer.error) onlinePlayer.error = '视频播放出错'
}

// ===== 自动连播：开关持久化到设置（与阅读器设置同库同机制），播完取列表下一项 =====
const autoNext = computed(() => settingStore.setting.videoAutoNext ?? false)
function setAutoNext(value: boolean) {
  settingStore.setSetting({ ...settingStore.setting, videoAutoNext: value })
}

async function onOnlineVideoEnded() {
  if (!autoNext.value) return
  const idx = videos.value.findIndex((v) => v.url === onlinePlayer.currentKey)
  if (idx < 0) return
  let next = videos.value[idx + 1]
  // 已播到已加载列表末尾：列表还有下一页时先补载再取下一项
  if (!next && hasMore.value && !videoLoading.value) {
    page.value += 1
    await loadVideos()
    next = videos.value[idx + 1]
  }
  if (next) {
    playOnline(next)
  } else {
    message.info('已播完列表中的全部作品')
  }
}

// ===== 播放页缩略图面板：当前演员已加载的作品列表 → 外部条目 =====
// key = 作品页 url（列表去重键同 virtual-grid 的 key-field）；封面直读远程
// coverUrl（面板内 img 自带 referrerpolicy="no-referrer"，与列表卡片一致）
const panelVideoItems = computed<ThumbPanelItem[]>(() =>
  videos.value.map((item) => ({
    key: item.url,
    name: item.title,
    ext: '.mp4',
    isVideo: true,
    stamp: item.dvdId || undefined,
    caption: item.title
  }))
)

const resolveVideoThumb = (panelItem: ThumbPanelItem) => {
  const item = videos.value.find((v) => v.url === panelItem.key)
  return Promise.resolve(item?.coverUrl || '')
}

/** 点击缩略图：切换播放该作品（复用列表卡片的播放入口，含清晰度解析） */
function onPanelVideoJump(key: string) {
  const item = videos.value.find((v) => v.url === key)
  if (item && item.url !== onlinePlayer.currentKey) playOnline(item)
}

async function switchSource(index: number) {
  if (index === onlinePlayer.currentIndex) return
  const source = onlinePlayer.sources[index]
  if (!source) return
  // 记忆当前播放位置，切换后恢复
  const currentTime = onlineVideoRef.value?.currentTime ?? 0
  const wasPlaying = !onlineVideoRef.value?.paused
  onlinePlayer.currentIndex = index
  onlinePlayer.url = source.url
  onlinePlayer.loading = true
  onlinePlayer.error = ''
  await nextTick()
  await startHls(source.url)
  if (currentTime > 0) {
    const restore = () => {
      if (onlineVideoRef.value) {
        onlineVideoRef.value.currentTime = currentTime
        if (wasPlaying) onlineVideoRef.value.play().catch(() => {})
        onlineVideoRef.value.removeEventListener('loadedmetadata', restore)
      }
    }
    onlineVideoRef.value?.addEventListener('loadedmetadata', restore)
  }
}

function closeOnlinePlayer() {
  destroyHls()
  window.missav.detachStreamHeaders().catch(() => {})
  onlinePlayer.show = false
  onlinePlayer.loading = false
  onlinePlayer.error = ''
  onlinePlayer.url = ''
  onlinePlayer.title = ''
  onlinePlayer.sources = []
  onlinePlayer.currentIndex = 0
  onlinePlayer.currentKey = ''
}

onUnmounted(() => {
  destroyHls()
  window.missav.detachStreamHeaders().catch(() => {})
})

const MAX_COVER_RETRY = 3
const COVER_RETRY_DELAY = 800

function getCoverSrc(item: VideoItem) {
  const base = item.coverUrl
  if (!base) return base
  if (!item._retry) return base
  const sep = base.includes('?') ? '&' : '?'
  return `${base}${sep}_retry=${item._retry}`
}

function onCoverError(e: Event) {
  const img = e.target as HTMLImageElement
  if (img) img.style.display = 'none'
}

function onVideoCoverError(item: VideoItem, e: Event) {
  const img = e.target as HTMLImageElement
  const retry = item._retry || 0
  if (retry < MAX_COVER_RETRY) {
    setTimeout(() => {
      item._retry = retry + 1
    }, COVER_RETRY_DELAY)
  } else if (img?.parentElement) {
    img.parentElement.classList.add('cover-error')
  }
}

function openBtDialog(item: VideoItem) {
  btDialog.dvdId = item.dvdId
  btDialog.title = item.title || 'BT 下载链接'
  btDialog.show = true
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制到剪贴板')
  } catch {
    message.error('复制失败')
  }
}

onMounted(async () => {
  // 默认进入应用视图，挂载后即校验访问并加载演员列表
  const ok = await ensureAccess()
  if (ok) loadActresses()
})
</script>

<style lang="scss" scoped>
.actor-video-container {
  display: flex;
  height: 100%;
  width: 100%;
  background: #fff;
  overflow: hidden;
  position: relative;
}

.view-toggle {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 200;
}

.main-webview {
  width: 100%;
  height: 100%;
  display: flex;
  flex: 1;
}

.reader-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 100;
  background: #000;

  /* 沉浸式（盖住式）：Teleport 到 body 后 fixed 钉在视口盖住侧栏与顶部栏 */
  &.immersive-cover {
    position: fixed;
    inset: 0;
    z-index: 2000;
  }
}

.verify-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 90;
  background: #fff;
  display: flex;
  flex-direction: column;

  &__bar {
    height: 44px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    border-bottom: 1px solid #eee;
    background: #fafafa;
  }

  &__tip {
    font-size: 13px;
    color: #555;
  }

  &__actions {
    display: flex;
    gap: 8px;
  }

  &__webview {
    flex: 1;
    min-height: 0;
    width: 100%;
    background: #fff;
  }
}

/* 左侧演员列表 */
.actor-sidebar {
  width: 240px;
  min-width: 240px;
  height: 100%;
  display: flex;
  flex-direction: column;
  border-right: 1px solid #eee;
  background: #fafafa;

  &__header {
    padding: 10px;
    border-bottom: 1px solid #eee;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  &__add {
    display: flex;
    gap: 6px;
  }

  &__body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
}

.actor-list {
  height: 100%;
  overflow-y: auto;
  scrollbar-gutter: stable;

  :deep(.n-spin-content) {
    height: 100%;
  }

  &__footer {
    padding: 8px 12px;
    font-size: 12px;
    color: #9ca3af;
    border-top: 1px solid #eee;
    text-align: center;
  }
}

.actor-virtual-list {
  height: 100%;
}

.actor-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  cursor: pointer;
  transition: background 0.2s;

  &:hover {
    background: #f0f0f0;
  }

  &--active {
    background: #e6f4ff;

    .actor-item__name {
      color: #1677ff;
      font-weight: 600;
    }
  }

  &__avatar {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    overflow: hidden;
    flex-shrink: 0;
    background: #ececec;
    display: flex;
    align-items: center;
    justify-content: center;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  &__fav {
    flex-shrink: 0;
    color: #c0c4cc;
    cursor: pointer;
    transition:
      color 0.2s,
      transform 0.15s;

    &:hover {
      color: #f7ba2a;
      transform: scale(1.15);
    }

    &--active {
      color: #f7ba2a;
    }
  }

  &__name {
    font-size: 13px;
    color: #333;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

/* 右侧作品区 */
.video-pane {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;

  &__header {
    height: 48px;
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid #eee;
  }

  &__title {
    font-size: 15px;
    font-weight: 600;
    color: #1a1a1a;
  }

  &__actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  &__body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    position: relative;

    :deep(.n-spin-container) {
      height: 100%;
    }

    :deep(.n-spin-content) {
      height: 100%;
    }
  }
}

.video-virtual-grid {
  height: 100%;
  padding: 12px;
  box-sizing: border-box;
}

.video-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  border: 1px solid #eee;
  border-radius: 10px;
  background: #fff;
  overflow: hidden;
  transition: box-shadow 0.2s;

  &:hover {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }

  &__cover {
    width: 100%;
    flex: 1 1 0%;
    min-height: 0;
    overflow: hidden;
    background: #f0f0f0;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    &.cover-error img {
      display: none;
    }
  }

  &__badge {
    position: absolute;
    top: 6px;
    padding: 2px 6px;
    font-size: 11px;
    font-weight: 600;
    color: #fff;
    border-radius: 4px;
    line-height: 1.4;
    max-width: 70%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    backdrop-filter: blur(2px);

    &--left {
      left: 6px;
      background: rgba(0, 0, 0, 0.6);
      cursor: pointer;

      &:hover {
        background: rgba(0, 0, 0, 0.8);
      }
    }

    &--right {
      right: 6px;
      background: rgba(220, 38, 38, 0.85);
    }

    &--downloaded {
      bottom: 6px;
      right: 6px;
      top: auto;
      background: rgba(22, 163, 74, 0.9);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 2px;

      &:hover {
        background: rgba(22, 163, 74, 1);
      }
    }
  }

  &__cover-placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
  }

  &__info {
    flex-shrink: 0;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: #fff;
  }

  &__title {
    font-size: 13px;
    font-weight: 600;
    color: #1a1a1a;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
}

.load-more-tip {
  text-align: center;
  padding: 12px;
  font-size: 12px;
  color: #9ca3af;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

/* 在线流媒体播放器覆盖层 */
.online-player {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 110;
  background: #000;
  display: flex;
  flex-direction: column;

  &__bar {
    height: 44px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    background: rgba(0, 0, 0, 0.85);
    color: #fff;
  }

  &__bar-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  &__quality {
    display: flex;
    gap: 4px;
  }

  /* 连播开关：文字 + 小号 switch，与顶栏黑底协调 */
  &__auto-next {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: #ddd;
    white-space: nowrap;
  }

  &__title {
    font-size: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 70%;
  }

  &__stage {
    flex: 1;
    min-height: 0;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  &__video {
    width: 100%;
    height: 100%;
    background: #000;
  }

  &__spin {
    position: absolute;
    z-index: 2;
  }

  &__error {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 3;
  }
}
</style>
