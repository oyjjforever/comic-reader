<template>
  <div class="wp-gallery-view">
    <!-- 工具栏：feed + 筛选 + 搜索 -->
    <div class="toolbar">
      <div class="tabs">
        <div
          v-for="f in feeds"
          :key="f.key"
          class="tab"
          :class="{ active: !activeKeyword && feed === f.key }"
          @click="onFeedChange(f.key)"
        >
          {{ f.label }}
        </div>
      </div>
      <n-select
        v-if="info.hasRating"
        v-model:value="rating"
        :options="RATING_OPTIONS"
        size="small"
        class="filter"
        @update:value="onRatingChange"
      />
      <n-select
        v-if="showCategory"
        v-model:value="category"
        :options="categoryOptions"
        size="small"
        filterable
        class="filter filter--wide"
        @update:value="onCategoryChange"
      />
      <n-checkbox v-model:checked="blockAI" size="small" @update:checked="refetch">
        屏蔽 AI
      </n-checkbox>
      <n-tag v-if="termFilter" size="small" closable round @close="clearTerm">
        {{ termFilter.name }}
      </n-tag>
      <n-button size="small" quaternary @click="openInWebView">在原站打开</n-button>
      <div class="search">
        <n-input
          v-model:value="keyword"
          size="small"
          placeholder="搜索图集"
          clearable
          @keyup.enter="onSearch"
          @clear="onClearSearch"
        />
        <n-button size="small" type="primary" :loading="loading" @click="onSearch"> 搜索 </n-button>
      </div>
    </div>
    <!-- 跳页：页数已知时显示 -->
    <div v-if="totalPages > 1" class="pager-row">
      <n-pagination
        :page="page"
        :page-count="totalPages"
        :page-slot="7"
        size="small"
        @update:page="onPageChange"
      />
    </div>
    <!-- 列表 -->
    <div v-if="loading && !items.length" class="state-tip">加载中...</div>
    <div v-else-if="error" class="state-tip state-tip--error">{{ error }}</div>
    <div v-else-if="!items.length" class="state-tip">暂无数据</div>
    <div v-else class="grid-wrap">
      <ResponsiveVirtualGrid
        ref="virtualGridRef"
        :items="items"
        :min-item-width="160"
        :max-item-width="200"
        :aspect-ratio="0.62"
        :gap="16"
        key-field="id"
        mode="lazy"
        @scroll="onGridScroll"
      >
        <template #default="{ item }">
          <div
            class="artwork-item"
            :class="{ 'artwork-item--downloaded': item.downloaded }"
            @click="openDetail(item)"
          >
            <!-- 封面：取图要经代理的站点在封面取回前不发直连请求，留卡片底色占位 -->
            <n-image
              v-if="coverOf(item)"
              :src="coverOf(item)"
              :preview-disabled="true"
              class="cover"
            >
              <template #error>
                <img :src="errorImg" class="cover-img" />
              </template>
            </n-image>
            <img v-else-if="!item.cover || item.coverError" :src="errorImg" class="cover-img" />
            <!-- 悬浮操作 -->
            <div class="hover-ops">
              <button @click.stop="openDetail(item)">
                <n-icon :component="ImageOutline" size="24" />
              </button>
              <button @click.stop="onQuickDownload(item)">
                <n-icon :component="CloudDownload" size="24" />
              </button>
            </div>
            <!-- 标题 -->
            <div class="artwork-title">{{ item.title }}</div>
            <div class="artwork-pages">{{ item.pages }}P</div>
          </div>
        </template>
      </ResponsiveVirtualGrid>
    </div>
    <!-- 触底自动加载指示 -->
    <div v-if="items.length && loading" class="load-more">加载中...</div>
    <!-- 列表底部：到没到底的提示。占位固定，免得出现时列表高度跳动 -->
    <div v-if="items.length" class="list-end">{{ hasMore ? '' : '已经到底了' }}</div>

    <!-- 详情模态层 -->
    <div v-if="detailVisible" class="overlay" @click.self="closeDetail">
      <div class="modal">
        <div class="modal__header">
          <span class="modal__title" :title="currentTitle">{{ currentTitle }}</span>
          <div class="modal__close" @click="closeDetail">×</div>
        </div>
        <div class="modal__body">
          <div v-if="detailLoading && !detailImages.length" class="state-tip">加载详情中...</div>
          <div v-else-if="detailError" class="state-tip state-tip--error">{{ detailError }}</div>
          <template v-else-if="detailImages.length">
            <!-- 分类 / 标签：点击即按该分类或标签重新列表 -->
            <div v-if="detailTerms.length" class="terms">
              <span
                v-for="term in detailTerms"
                :key="term.kind + term.id"
                class="term"
                @click="onTermClick(term)"
              >
                {{ term.name }}
              </span>
            </div>
            <!-- 图片：点开大图后可左右翻页 -->
            <div class="images">
              <div
                v-for="img in detailImages"
                :key="img.url"
                class="images__slot"
                :style="{ paddingTop: aspectOf(img) }"
              >
                <n-image v-if="img.src" :src="img.src" class="images__item" lazy>
                  <template #error>
                    <img :src="errorImg" class="cover-img" />
                  </template>
                </n-image>
              </div>
            </div>
            <div v-if="detailLoading" class="images__more">图片加载中...</div>
          </template>
        </div>
        <!-- 底部固定下载栏 -->
        <div v-if="detailImages.length" class="modal__footer">
          <span class="modal__pageinfo">共 {{ detailImages.length }} 张图片</span>
          <n-button type="primary" size="small" @click="onDownload">
            下载（{{ detailImages.length }} 张）
          </n-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup name="wpGallery">
import { ref, computed, nextTick, reactive, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  NButton,
  NImage,
  NInput,
  NPagination,
  NSelect,
  NCheckbox,
  NTag,
  useMessage
} from 'naive-ui'
import { ImageOutline, CloudDownload } from '@vicons/ionicons5'
import ResponsiveVirtualGrid from '@renderer/components/responsive-virtual-grid.vue'
import errorImg from '@renderer/assets/error.png'
import wpGallery, { WP_GALLERY_SITES } from '@renderer/plugins/site-utils/wpGallery.js'

const message = useMessage()
const route = useRoute()
const router = useRouter()

// 一个组件供三个站点路由共用：站点取自路由末段，实例创建时定下不再变
// （keep-alive 下每个站点各一个实例，缓存期间 route 会指向别处）
const lastSegment = route.path.split('/').filter(Boolean).pop() || ''
const siteKey = lastSegment in WP_GALLERY_SITES ? lastSegment : 'xiuren'

const RATING_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '非裸露', value: 'ero' },
  { label: '裸露', value: 'nude' }
]

const items = ref<any[]>([])
const loading = ref(false)
const error = ref('')
const hasMore = ref(false)
const totalPages = ref(1)
const page = ref(1)
const virtualGridRef = ref()

const info = ref<{ feeds: Array<{ key: string; label: string }>; hasRating: boolean; imageProxy: boolean }>({
  feeds: [],
  hasRating: false,
  imageProxy: false
})
const feeds = computed(() => info.value.feeds)
const feed = ref('popular')
const rating = ref('all')
const category = ref('')
const categoryOptions = ref<Array<{ label: string; value: string }>>([])
const blockAI = ref(true)
// 从详情页的分类/标签点过来的筛选（没有分类下拉的站点也能按分类筛）
const termFilter = ref<{ kind: 'category' | 'tag'; id: string; name: string } | null>(
  null
)
// 分级站的「分类」下拉只会列出分级本身（原站接口按分级分类过滤），没有别的可选就不显示
const showCategory = computed(
  () => categoryOptions.value.length > (info.value.hasRating ? 3 : 1)
)

// 搜索状态（activeKeyword 非空时列表走搜索）
const keyword = ref('')
const activeKeyword = ref('')

// 请求序号：切换筛选/翻页后丢弃过期的响应
let requestSeq = 0

// 封面 blob 地址（图片做了防盗链的站点经 preload 取回；用完 revoke）
const coverBlobs = new Set<string>()

// 详情状态
const detailVisible = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detailImages = ref<Array<{ url: string; src: string; width?: number; height?: number }>>([])
const detailTerms = ref<Array<{ kind: 'category' | 'tag'; id: number; name: string }>>([])
const currentItem = ref<any>(null)
const currentTitle = ref('')
const detailBlobs = new Set<string>()
let detailSeq = 0

function aspectOf(img: { width?: number; height?: number }) {
  return img.width && img.height ? `${(img.height / img.width) * 100}%` : '133%'
}

// 封面地址：配置了图片代理的站点只用取回的 blob 地址，不直连原地址
function coverOf(item: any) {
  return item.coverSrc || (info.value.imageProxy ? '' : item.cover)
}

function buildQuery() {
  return {
    feed: feed.value,
    page: page.value,
    keyword: activeKeyword.value || undefined,
    rating: info.value.hasRating ? rating.value : undefined,
    tag: termFilter.value?.kind === 'tag' ? termFilter.value.id : undefined,
    category:
      termFilter.value?.kind === 'category' ? termFilter.value.id : category.value || undefined,
    blockAI: blockAI.value
  }
}

// 封面按顺序取（限 4 个并发），过期的结果直接丢弃
async function hydrateCovers(seq: number, list: any[]) {
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const it = list[next++]
      if (!it.cover) continue
      try {
        const blobUrl = await wpGallery.getImage(siteKey, it.cover)
        if (seq !== requestSeq || !items.value.includes(it)) {
          URL.revokeObjectURL(blobUrl)
          continue
        }
        coverBlobs.add(blobUrl)
        // 封面要写到响应式代理上：list 里的条目是挂上网格前建的原始对象，直接改它
        // 不触发刷新，封面要等下一次滚动重绘才显示
        reactive(it).coverSrc = blobUrl
      } catch (e) {
        console.warn(`获取封面失败：${it.title}`, e)
        if (seq === requestSeq && items.value.includes(it)) reactive(it).coverError = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker))
}

function revokeCovers() {
  coverBlobs.forEach((url) => URL.revokeObjectURL(url))
  coverBlobs.clear()
}

async function loadList(replace = false) {
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    const res = await wpGallery.fetchList(siteKey, buildQuery())
    if (seq !== requestSeq) return
    hasMore.value = !!res.hasNext
    totalPages.value = res.totalPages ? Math.max(res.totalPages, page.value) : page.value + (res.hasNext ? 1 : 0)
    const mapped = res.items.map((it: any) => ({
      ...it,
      coverSrc: '',
      downloaded: wpGallery.isLocalDownloaded(siteKey, it.title)
    }))
    if (replace) {
      // 跳页/切筛选/搜索：整页替换并回到顶部
      revokeCovers()
      items.value = mapped
      virtualGridRef.value?.scrollToTop?.()
    } else {
      // 滚动加载：跨页去重追加
      const seen = new Set(items.value.map((i: any) => i.id))
      items.value = [...items.value, ...mapped.filter((it: any) => !seen.has(it.id))]
    }
    if (info.value.imageProxy) void hydrateCovers(seq, mapped)
  } catch (e: any) {
    if (seq === requestSeq) error.value = e?.message || '加载失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
  if (seq === requestSeq) await fillPage()
}

async function loadCategories() {
  categoryOptions.value = [{ label: '全部', value: '' }]
  try {
    const list = await wpGallery.fetchCategories(siteKey, rating.value)
    categoryOptions.value = [
      { label: '全部', value: '' },
      ...list.map((c: any) => ({ label: c.name, value: c.id }))
    ]
  } catch (e) {
    // 分类拉不到不影响列表，只是下拉只剩「全部」
    console.warn('获取分类失败:', e)
  }
}

// 筛选变化：回到第 1 页整页替换
function refetch() {
  page.value = 1
  loadList(true)
}

// 分级变了，分类候选跟着变：清掉已选分类与点选的标签
function onRatingChange() {
  category.value = ''
  termFilter.value = null
  loadCategories()
  refetch()
}

function onCategoryChange() {
  termFilter.value = null
  refetch()
}

function onPageChange(p: number) {
  if (p === page.value || p < 1 || p > totalPages.value) return
  page.value = p
  loadList(true)
}

function onFeedChange(key: string) {
  if (feed.value === key && !activeKeyword.value) return
  feed.value = key
  activeKeyword.value = ''
  keyword.value = ''
  page.value = 1
  loadList(true)
}

function onSearch() {
  const kw = keyword.value.trim()
  if (kw === activeKeyword.value && items.value.length) return
  activeKeyword.value = kw
  page.value = 1
  loadList(true)
}

function onClearSearch() {
  keyword.value = ''
  if (!activeKeyword.value) return
  activeKeyword.value = ''
  page.value = 1
  loadList(true)
}

function clearTerm() {
  termFilter.value = null
  refetch()
}

function onTermClick(term: { kind: string; id: number; name: string }) {
  closeDetail()
  activeKeyword.value = ''
  keyword.value = ''
  page.value = 1
  category.value = ''
  termFilter.value = { kind: term.kind as 'category' | 'tag', id: String(term.id), name: term.name }
  refetch()
}

function loadMore() {
  if (loading.value || !hasMore.value) return
  page.value++
  loadList()
}

// 网格内部滚动触底自动加载下一页
function onGridScroll(e: Event) {
  const el = e.target as HTMLElement
  if (!el || loading.value || !hasMore.value) return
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
      if (loading.value || error.value || !hasMore.value || !el) return
      if (el.scrollHeight > el.clientHeight + 300) return
      page.value++
      await loadList()
    }
  } finally {
    filling = false
  }
}

function revokeDetail() {
  detailBlobs.forEach((url) => URL.revokeObjectURL(url))
  detailBlobs.clear()
}

// 图片做了防盗链的站点：按顺序取回（限 4 个并发），关掉详情后到货的直接丢弃
async function hydrateDetail(seq: number) {
  const list = detailImages.value
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      if (seq !== detailSeq) return
      const img = list[next++]
      try {
        const blobUrl = await wpGallery.getImage(siteKey, img.url)
        if (seq !== detailSeq) {
          URL.revokeObjectURL(blobUrl)
          return
        }
        detailBlobs.add(blobUrl)
        img.src = blobUrl
      } catch (e) {
        console.warn(`获取图片失败：${img.url}`, e)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker))
}

async function openDetail(item: any) {
  detailVisible.value = true
  detailLoading.value = true
  detailError.value = ''
  currentItem.value = item
  currentTitle.value = item.title
  const seq = ++detailSeq
  revokeDetail()
  detailImages.value = []
  detailTerms.value = []
  try {
    const d = await wpGallery.fetchDetail(siteKey, item.id)
    if (seq !== detailSeq) return
    currentTitle.value = d.title || item.title
    detailTerms.value = [
      ...(d.categories || []).map((c: any) => ({ kind: 'category', id: c.id, name: c.name })),
      ...(d.tags || []).map((t: any) => ({ kind: 'tag', id: t.id, name: t.name }))
    ]
    detailImages.value = (d.images || []).map((img: any) => ({
      ...img,
      src: info.value.imageProxy ? '' : img.url
    }))
    if (info.value.imageProxy) await hydrateDetail(seq)
  } catch (e: any) {
    if (seq === detailSeq) detailError.value = e?.message || '获取详情失败'
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

function closeDetail() {
  // 序号自增，让还在路上的图片到货后自行丢弃
  detailSeq++
  detailVisible.value = false
  detailImages.value = []
  detailTerms.value = []
  revokeDetail()
}

async function onDownload() {
  if (!currentItem.value) return
  try {
    await wpGallery.downloadWork(siteKey, {
      title: currentTitle.value,
      images: detailImages.value
    })
    // 直接置灰当前卡片，避免标题空格差异导致匹配失败
    if (currentItem.value) currentItem.value.downloaded = true
    message.success('已加入下载队列')
  } catch (e: any) {
    message.error(e?.message || '下载失败')
  }
}

// 直接从卡片下载：先获取详情再加入队列
async function onQuickDownload(item: any) {
  try {
    const d = await wpGallery.fetchDetail(siteKey, item.id)
    await wpGallery.downloadWork(siteKey, d)
    item.downloaded = true
    message.success('已加入下载队列')
  } catch (e: any) {
    message.error(e?.message || '下载失败')
  }
}

// 在应用内嵌网页里打开原站：实例由 layout 按路由补建
function openInWebView() {
  router.push({ name: 'site-view', params: { site: siteKey } })
}

onMounted(async () => {
  try {
    info.value = await wpGallery.fetchSiteInfo(siteKey)
  } catch (e: any) {
    error.value = e?.message || '读取站点配置失败'
    return
  }
  loadCategories()
  loadList(true)
})

onBeforeUnmount(() => {
  requestSeq++
  detailSeq++
  revokeCovers()
  revokeDetail()
})
</script>

<style lang="scss" scoped>
.wp-gallery-view {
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
  width: 120px;
  flex-shrink: 0;

  &--wide {
    width: 180px;
  }
}

.search {
  display: flex;
  gap: 8px;
  width: 280px;
  flex-shrink: 0;
  margin-left: auto;
}

.pager-row {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  padding: 6px 12px 0;
}

.grid-wrap {
  flex: 1;
  min-height: 0;
  // 四周留白（同 missav 的网格内边距）。加在外层而不是网格自身上：网格按自身宽度
  // 算列数，往它身上加 padding 会让算出的列数比实际排出来的多，滚动高度、可见行都跟着不准
  padding: 12px;
  box-sizing: border-box;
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

.artwork-item {
  // 撑满格子：不设宽度时卡片宽度跟着内容走，封面没到货的卡片会塌成 0，到一张才冒一张
  width: 100%;
  height: 100%;
  border-radius: 8px;
  background: #f5f5f5;
  overflow: hidden;
  transition: box-shadow 0.2s ease;
  display: flex;
  flex-direction: column;
  position: relative;
  cursor: pointer;

  &:hover {
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);

    .hover-ops {
      opacity: 1;
    }
  }

  .cover {
    width: 100%;
    flex: 1;
    min-height: 0;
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
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 8px;
    background: #000000ad;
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

  .artwork-title {
    position: absolute;
    bottom: 0;
    width: 100%;
    font-size: 13px;
    line-height: 1.3;
    text-align: left;
    font-weight: 700;
    padding: 4px 6px;
    color: #fff;
    background: #0000004d;
    backdrop-filter: blur(10px);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    word-break: break-all;
    overflow: hidden;
    z-index: 4;
  }

  .artwork-pages {
    position: absolute;
    top: 6px;
    right: 6px;
    padding: 1px 6px;
    border-radius: 10px;
    font-size: 11px;
    color: #fff;
    background: #000000a6;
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
  width: min(900px, 100%);
  max-height: 90vh;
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

  &__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 18px;
    border-top: 1px solid #eee;
    background: #fff;
  }

  &__pageinfo {
    font-size: 12px;
    color: #888;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.terms {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.term {
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 12px;
  color: #666;
  background: #f0f0f0;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    color 0.2s ease;

  &:hover {
    color: #fff;
    background: #18a058;
  }
}

.images {
  display: flex;
  flex-direction: column;
  gap: 10px;

  // 占位块按图片宽高比撑开，图片到货前不跳版
  &__slot {
    position: relative;
    width: 100%;
    border-radius: 8px;
    overflow: hidden;
    background: #f5f5f5;
  }

  &__item {
    position: absolute;
    inset: 0;

    :deep(img) {
      width: 100%;
      height: 100%;
      display: block;
      object-fit: contain;
    }
  }

  .cover-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  &__more {
    text-align: center;
    padding: 10px 0;
    color: #888;
    font-size: 13px;
  }
}
</style>
