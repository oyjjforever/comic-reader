<template>
  <div class="r34v-view">
    <!-- 工具栏：排行 / 分类 + 搜索 -->
    <div class="toolbar">
      <div class="tabs">
        <div class="tab" :class="{ active: mode === 'rating' }" @click="switchMode('rating')">
          排行
        </div>
        <div class="tab" :class="{ active: mode === 'category' }" @click="switchMode('category')">
          分类
        </div>
      </div>
      <template v-if="mode === 'category'">
        <n-select
          v-model:value="group"
          :options="groupOptions"
          :loading="catalogLoading"
          size="small"
          class="filter"
          @update:value="onGroupChange"
        />
        <n-select
          v-model:value="range"
          :options="rangeOptions"
          :loading="catalogLoading"
          size="small"
          class="filter filter--range"
          @update:value="onRangeChange"
        />
        <n-select
          v-model:value="category"
          :options="categoryOptions"
          :loading="catalogLoading"
          size="small"
          filterable
          class="filter filter--wide"
          @update:value="onCategoryChange"
        />
      </template>
      <n-select
        v-model:value="sort"
        :options="SORT_OPTIONS"
        size="small"
        class="filter"
        @update:value="onSortChange"
      />
      <n-button size="small" quaternary @click="openInWebView">在原站打开</n-button>
      <div class="search">
        <n-input
          v-model:value="keyword"
          size="small"
          placeholder="搜索视频"
          clearable
          @keyup.enter="onSearch"
          @clear="onClearSearch"
        />
        <n-button size="small" type="primary" :loading="loading" @click="onSearch"> 搜索 </n-button>
      </div>
    </div>
    <!-- 列表 -->
    <div v-if="loading && !items.length" class="state-tip">加载中...</div>
    <div v-else-if="error" class="state-tip state-tip--error">{{ error }}</div>
    <div v-else-if="!items.length" class="state-tip">暂无数据</div>
    <div v-else class="grid-wrap">
      <ResponsiveVirtualGrid
        ref="virtualGridRef"
        :items="items"
        :min-item-width="220"
        :max-item-width="300"
        :aspect-ratio="1.78"
        :gap="16"
        key-field="id"
        mode="lazy"
        @scroll="onGridScroll"
      >
        <template #default="{ item }">
          <div
            class="video-item"
            :class="{ 'video-item--downloaded': item.downloaded }"
            @click="openVideo(item)"
          >
            <n-image
              v-if="item.cover"
              :src="item.cover"
              :preview-disabled="true"
              class="cover"
            >
              <template #error>
                <img :src="errorImg" class="cover-img" />
              </template>
            </n-image>
            <img v-else :src="errorImg" class="cover-img" />
            <!-- 悬浮操作 -->
            <div class="hover-ops">
              <button @click.stop="openVideo(item)">
                <n-icon :component="PlayCircleOutline" size="26" />
              </button>
              <button @click.stop="onQuickDownload(item)">
                <n-icon :component="CloudDownload" size="24" />
              </button>
            </div>
            <div v-if="item.duration" class="video-duration">{{ item.duration }}</div>
            <!-- 标题 -->
            <div class="video-title" :title="item.title">{{ item.title }}</div>
          </div>
        </template>
      </ResponsiveVirtualGrid>
    </div>
    <!-- 触底自动加载指示 -->
    <div v-if="items.length && loading" class="load-more">加载中...</div>
    <!-- 列表底部：到没到底的提示。占位固定，免得出现时列表高度跳动 -->
    <div v-if="items.length" class="list-end">{{ hasNext ? '' : '已经到底了' }}</div>

    <!-- 播放 / 下载模态层 -->
    <div v-if="player.show" class="overlay" @click.self="closePlayer">
      <div class="modal">
        <div class="modal__header">
          <span class="modal__title" :title="player.title">{{ player.title }}</span>
          <div class="modal__close" @click="closePlayer">×</div>
        </div>
        <div class="modal__body">
          <div v-if="player.loading" class="state-tip">正在解析播放地址...</div>
          <div v-else-if="player.error" class="state-tip state-tip--error">{{ player.error }}</div>
          <template v-else-if="player.sources.length">
            <div class="player">
              <video ref="videoRef" :src="player.url" controls autoplay @error="onPlayError" />
            </div>
            <div class="player-ops">
              <span class="player-ops__label">清晰度</span>
              <div class="quality">
                <div
                  v-for="s in player.sources"
                  :key="s.quality"
                  class="quality__item"
                  :class="{ 'quality__item--active': s.quality === player.quality }"
                  @click="changeQuality(s.quality)"
                >
                  {{ s.label }}
                </div>
              </div>
              <n-button class="player-ops__download" type="primary" size="small" @click="onDownload">
                下载{{ downloadLabel }}
              </n-button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup name="rule34video">
import { ref, computed, nextTick, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NImage, NInput, NSelect, useMessage } from 'naive-ui'
import { PlayCircleOutline, CloudDownload } from '@vicons/ionicons5'
import ResponsiveVirtualGrid from '@renderer/components/responsive-virtual-grid.vue'
import errorImg from '@renderer/assets/error.png'
import rule34video, { SITE_ORIGIN } from '@renderer/plugins/site-utils/rule34video.js'

const message = useMessage()
const router = useRouter()

// 排序只对搜索生效（排行页固定按评分）
const SORT_OPTIONS = [
  { label: '相关度', value: '' },
  { label: '最新', value: 'post_date' },
  { label: '最多观看', value: 'video_viewed' },
  { label: '评分', value: 'rating' },
  { label: '时长', value: 'duration' }
]

const items = ref<any[]>([])
const loading = ref(false)
const error = ref('')
const virtualGridRef = ref()

// mode：ranking = 排行，category = 分类；搜索时两者都让位给搜索结果
const mode = ref<'rating' | 'category'>('rating')
const keyword = ref('')
const activeKeyword = ref('')
const sort = ref('')

// 分类三级：分组 → 每 100 个一段的索引 → 具体标签（值是 /categories/<slug>/ 这样的站内路径）
const DEFAULT_GROUP = 'categories'
const group = ref(DEFAULT_GROUP)
const range = ref('0')
const category = ref('')
const groupOptions = ref<Array<{ label: string; value: string }>>([])
const rangeOptions = ref<Array<{ label: string; value: string }>>([])
const categoryOptions = ref<Array<{ label: string; value: string }>>([])
const catalogLoading = ref(false)

// 翻页：排行与搜索的下一页地址由上一页给出（nextCursor，第 1 页为空串），只能一页页向前；
// page 是已经加载到的页号
const page = ref(1)
const nextCursor = ref('')
const hasNext = ref(false)

// 请求序号：切换列表 / 分类后丢弃过期的响应（两套互不影响）
let requestSeq = 0
let catalogSeq = 0

// 播放器状态
const videoRef = ref<HTMLVideoElement | null>(null)
const player = ref({
  show: false,
  loading: false,
  error: '',
  id: '',
  title: '',
  url: '',
  quality: 0,
  sources: [] as Array<{ quality: number; label: string; url: string; referer: string }>,
  hosts: [] as string[]
})
const currentItem = ref<any>(null)
let playSeq = 0
const downloadLabel = computed(() => {
  const s = player.value.sources.find((x) => x.quality === player.value.quality)
  return s ? `（${s.label}）` : ''
})

// 默认清晰度：不超过 720P 的最高一档，没有就取最低一档
function pickQuality(sources: Array<{ quality: number }>) {
  return (sources.find((s) => s.quality <= 720) || sources[sources.length - 1]).quality
}

async function loadList(replace = false) {
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    let res
    if (activeKeyword.value) {
      res = await rule34video.fetchList({
        page: page.value,
        cursor: nextCursor.value,
        keyword: activeKeyword.value,
        sort: sort.value
      })
    } else if (mode.value === 'category' && category.value) {
      res = await rule34video.fetchCategoryList({ category: category.value, page: page.value })
    } else {
      res = await rule34video.fetchList({ page: page.value, cursor: nextCursor.value })
    }
    if (seq !== requestSeq) return
    hasNext.value = res.hasNext
    // 下一页的分页块地址由本次结果给出
    nextCursor.value = res.cursor || ''
    const mapped = res.items.map((it: any) => ({
      ...it,
      downloaded: rule34video.isLocalDownloaded(it.title)
    }))
    if (replace) {
      // 切换列表 / 搜索：整页替换并回到顶部
      items.value = mapped
      virtualGridRef.value?.scrollToTop?.()
    } else {
      // 滚动加载：跨页去重追加
      const seen = new Set(items.value.map((i: any) => i.id))
      items.value = [...items.value, ...mapped.filter((it: any) => !seen.has(it.id))]
    }
  } catch (e: any) {
    if (seq === requestSeq) error.value = e?.message || '加载失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
  if (seq === requestSeq) await fillPage()
}

// 任何列表条件变化：回到第 1 页
function refetch() {
  page.value = 1
  nextCursor.value = ''
  loadList(true)
}

function loadMore() {
  if (loading.value || !hasNext.value) return
  page.value++
  loadList()
}

// 网格内部滚动触底自动加载下一页
function onGridScroll(e: Event) {
  const el = e.target as HTMLElement
  if (!el || loading.value || !hasNext.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 300) {
    loadMore()
  }
}

// 触底加载靠网格自己的滚动条：一页没铺满时滚动条出不来，滚动事件也就不会发生。
// 每次数据到位后补查一次，没铺满就接着取下一页（每轮最多补 10 页）
let filling = false
async function fillPage() {
  if (filling) return
  filling = true
  try {
    for (let i = 0; i < 10; i++) {
      await nextTick()
      // 虚拟网格挂载后才量容器宽度，列数没定之前算出的高度偏大；等一轮宏任务再量
      await new Promise((r) => {
        setTimeout(r)
      })
      const el = virtualGridRef.value?.$el as HTMLElement | undefined
      if (loading.value || error.value || !hasNext.value || !el) return
      if (el.scrollHeight > el.clientHeight + 300) return
      page.value++
      await loadList()
    }
  } finally {
    filling = false
  }
}

function switchMode(next: string) {
  if (mode.value === next && !activeKeyword.value) return
  mode.value = next as 'rating' | 'category'
  activeKeyword.value = ''
  keyword.value = ''
  refetch()
}

function onSearch() {
  const kw = keyword.value.trim()
  if (kw === activeKeyword.value && items.value.length) return
  activeKeyword.value = kw
  refetch()
}

function onClearSearch() {
  keyword.value = ''
  if (!activeKeyword.value) return
  activeKeyword.value = ''
  refetch()
}

function onSortChange() {
  if (activeKeyword.value) refetch()
}

async function loadGroups() {
  try {
    const data = await rule34video.fetchCatalog(DEFAULT_GROUP, 0)
    groupOptions.value = (data.groups || []).map((g: any) => ({ label: g.name, value: g.slug }))
  } catch (e) {
    console.warn('获取分类分组失败:', e)
  }
}

// 某个分组下当前索引段的标签；total 决定索引段的数量
async function loadCatalog() {
  catalogLoading.value = true
  const seq = ++catalogSeq
  try {
    const data = await rule34video.fetchCatalog(group.value, Number(range.value))
    if (seq !== catalogSeq) return
    const total = data.total || 0
    rangeOptions.value = Array.from({ length: Math.ceil(total / 100) }, (_, i) => ({
      value: String(i * 100),
      label: `${i * 100 + 1}–${Math.min((i + 1) * 100, total)}`
    }))
    categoryOptions.value = [
      { label: '全部', value: '' },
      ...(data.items || [])
        .filter((x: any) => x.n && /^(?:\/categories\/|\/tags\/)[a-z0-9-]+\/$/.test(x.url))
        .map((x: any) => ({ label: x.n, value: x.url }))
    ]
  } catch (e: any) {
    if (seq === catalogSeq) message.error(e?.message || '获取分类失败')
  } finally {
    if (seq === catalogSeq) catalogLoading.value = false
  }
}

// 分组 / 索引变了：清掉已选标签，回第 1 页
function onGroupChange() {
  range.value = '0'
  category.value = ''
  loadCatalog()
  if (!activeKeyword.value) refetch()
}

function onRangeChange() {
  category.value = ''
  loadCatalog()
  if (!activeKeyword.value) refetch()
}

function onCategoryChange() {
  if (activeKeyword.value) {
    // 搜索中改分类：退出搜索，按分类列表
    activeKeyword.value = ''
    keyword.value = ''
  }
  refetch()
}

// 给媒体主机注入站点 Referer（媒体只放行空 Referer 与站点自身；渲染进程直接请求会 403）
async function applyStreamHeaders() {
  await window.missav.attachStreamHeaders({
    referer: SITE_ORIGIN + '/',
    origin: SITE_ORIGIN,
    hosts: player.value.hosts
  })
}

async function playQuality(quality: number) {
  const source = player.value.sources.find((s) => s.quality === quality)
  if (!source) return
  await applyStreamHeaders()
  player.value.quality = quality
  player.value.url = source.url
}

async function openVideo(item: any) {
  if (item._loading) return
  item._loading = true
  player.value.show = true
  player.value.loading = true
  player.value.error = ''
  player.value.title = item.title
  player.value.sources = []
  player.value.url = ''
  currentItem.value = item
  const seq = ++playSeq
  try {
    const info = await rule34video.fetchVideos(item.id)
    if (seq !== playSeq) return
    player.value.id = info.id
    player.value.title = info.title || item.title
    player.value.sources = info.sources
    player.value.hosts = info.hosts
    await nextTick()
    await playQuality(pickQuality(info.sources))
  } catch (e: any) {
    if (seq === playSeq) player.value.error = e?.message || '解析播放地址失败'
  } finally {
    item._loading = false
    if (seq === playSeq) player.value.loading = false
  }
}

function changeQuality(quality: number) {
  playQuality(quality).catch((e) => message.error(e?.message || '切换清晰度失败'))
}

function stopVideo() {
  const v = videoRef.value
  if (v) {
    v.pause()
    v.removeAttribute('src')
    v.load()
  }
}

function closePlayer() {
  playSeq++
  player.value.show = false
  player.value.sources = []
  player.value.url = ''
  stopVideo()
  window.missav.detachStreamHeaders().catch(() => {})
}

function onPlayError() {
  player.value.error = '视频加载失败，地址可能已过期，请关闭后重试'
}

async function onDownload() {
  try {
    await rule34video.downloadVideo(player.value.id, player.value.title, player.value.quality)
    if (currentItem.value) currentItem.value.downloaded = true
    message.success('已加入下载队列')
  } catch (e: any) {
    message.error(e?.message || '下载失败')
  }
}

// 直接从卡片下载：先取标题（顺带确认视频可解析），默认清晰度加入队列
async function onQuickDownload(item: any) {
  try {
    const info = await rule34video.fetchVideos(item.id)
    await rule34video.downloadVideo(info.id, info.title, pickQuality(info.sources))
    item.downloaded = true
    message.success('已加入下载队列')
  } catch (e: any) {
    message.error(e?.message || '下载失败')
  }
}

// 在应用内嵌网页里打开原站：实例由 layout 按路由补建
function openInWebView() {
  router.push({ name: 'site-view', params: { site: rule34video.SITE } })
}

loadGroups()
loadCatalog()
loadList(true)

onBeforeUnmount(() => {
  requestSeq++
  closePlayer()
})
</script>

<style lang="scss" scoped>
.r34v-view {
  height: 100%;
  width: 100%;
  position: relative;
  display: flex;
  flex-direction: column;
}

.toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-bottom: 1px solid #eee;
}

.tabs {
  display: flex;
  gap: 4px;
}

.tab {
  padding: 4px 12px;
  border-radius: 14px;
  font-size: 13px;
  cursor: pointer;
  color: #666;
  transition:
    background-color 0.2s ease,
    color 0.2s ease;

  &:hover {
    color: #333;
  }

  &.active {
    color: #fff;
    background: #18a058;
  }
}

.filter {
  width: 150px;
  flex-shrink: 0;

  &--range {
    width: 110px;
  }

  &--wide {
    width: 200px;
  }
}

.search {
  display: flex;
  gap: 8px;
  width: 280px;
  flex-shrink: 0;
  margin-left: auto;
}

.grid-wrap {
  flex: 1;
  min-height: 0;
  // 四周留白（同 missav 的网格内边距）。加在外层而不是网格自身上：网格按自身宽度
  // 算列数，往它身上加 padding 会让算出的列数比实际排出来的多，滚动高度、可见行都跟着不准
  padding: 12px;
  box-sizing: border-box;
}

.load-more {
  position: absolute;
  bottom: 8px;
  left: 0;
  width: 100%;
  text-align: center;
  color: #888;
  font-size: 13px;
  pointer-events: none;
  z-index: 6;
}

.list-end {
  flex-shrink: 0;
  padding: 0 0 8px;
  text-align: center;
  color: #bbb;
  font-size: 12px;
}

.state-tip {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  color: #888;
  font-size: 14px;

  &--error {
    color: #ef4444;
  }
}

.video-item {
  // 撑满格子：不设宽度时卡片宽度跟着内容走，封面没到货的卡片会塌成 0，到一张才冒一张
  width: 100%;
  height: 100%;
  border-radius: 8px;
  background: #f5f5f5;
  overflow: hidden;
  position: relative;
  cursor: pointer;
  transition: box-shadow 0.2s ease;

  &:hover {
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);

    .hover-ops {
      opacity: 1;
    }
  }

  .cover {
    width: 100%;
    height: 100%;
    :deep(img) {
      height: 100%;
      width: 100%;
      object-fit: cover !important;
    }
  }

  .cover-img {
    height: 100%;
    width: 100%;
    object-fit: cover;
  }

  &--downloaded {
    .cover,
    .cover-img {
      opacity: 0.5;
    }
  }

  .hover-ops {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 16px;
    background: #000000a6;
    color: #fff;
    transition: opacity 0.25s ease;
    z-index: 5;

    button {
      transition-duration: 0.3s;
      color: #fff;

      &:hover {
        transition-duration: 0.3s;
        transform: scale(1.2);
      }
    }
  }

  .video-duration {
    position: absolute;
    right: 6px;
    bottom: 30px;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 12px;
    color: #fff;
    background: #000000b3;
    z-index: 4;
  }

  .video-title {
    position: absolute;
    bottom: 0;
    width: 100%;
    font-size: 13px;
    line-height: 1.3;
    font-weight: 600;
    padding: 4px 8px;
    color: #fff;
    background: #00000066;
    backdrop-filter: blur(10px);
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
    z-index: 4;
  }
}

.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.modal {
  width: min(960px, 100%);
  max-height: 92vh;
  background: #fff;
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid #eee;
  }

  &__title {
    font-size: 16px;
    font-weight: 600;
    color: #1a1a1a;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__close {
    font-size: 24px;
    line-height: 1;
    cursor: pointer;
    color: #999;
    padding: 0 6px;

    &:hover {
      color: #333;
    }
  }

  &__body {
    flex: 1;
    overflow-y: auto;
    padding: 16px 18px;
  }
}

.player {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #000;
  border-radius: 10px;
  overflow: hidden;
  margin-bottom: 12px;
  display: flex;
  justify-content: center;

  video {
    width: 100%;
    height: 100%;
  }
}

.player-ops {
  display: flex;
  align-items: center;
  gap: 10px;

  &__label {
    font-size: 13px;
    color: #666;
    flex-shrink: 0;
  }

  &__download {
    margin-left: auto;
  }
}

.quality {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quality__item {
  padding: 3px 10px;
  border-radius: 6px;
  border: 1px solid #ddd;
  font-size: 13px;
  color: #333;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease,
    color 0.2s ease;

  &:hover {
    border-color: #18a058;
  }

  &--active {
    color: #fff;
    background: #18a058;
    border-color: #18a058;
  }
}
</style>
