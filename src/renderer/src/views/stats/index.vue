<template>
  <div class="page-container">
    <div class="content-container">
      <!-- 标题行 -->
      <div class="header-section">
        <div class="title-wrap">
          <h1 class="page-title">阅读统计</h1>
          <span v-if="overview?.trackingSince" class="title-sub">
            自 {{ fmtSince(overview.trackingSince) }} 起记录 · 时长仅计前台可见时间
          </span>
        </div>
        <button class="refresh-btn" :class="{ spinning: loading }" title="刷新统计" @click="loadAll">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M12 4V1L8 5l4 4V6a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"
            />
          </svg>
          刷新
        </button>
      </div>

      <!-- 数字卡片行 -->
      <div class="cards-row">
        <div v-for="card in cards" :key="card.label" class="stat-card" :title="card.title">
          <div class="stat-card__label">{{ card.label }}</div>
          <div class="stat-card__value">{{ card.value }}</div>
          <div class="stat-card__note">{{ card.note }}</div>
        </div>
      </div>

      <!-- 近30天每日时长 -->
      <div class="panel">
        <div class="panel-head">
          <h2 class="panel-title">近 30 天每日阅读</h2>
          <span v-if="dailyMax.seconds > 0" class="panel-hint">
            最长一天 {{ fmtDuration(dailyMax.seconds) }} · 合计
            {{ fmtDuration(daily.reduce((s, d) => s + d.seconds, 0)) }}
          </span>
        </div>
        <div v-if="overview && overview.totalSessions === 0" class="empty-hint">
          还没有阅读记录 —— 打开任意作品，阅读时长从今天开始积累
        </div>
        <div v-else class="bar-chart daily-chart">
          <div
            v-for="d in daily"
            :key="d.date"
            class="bar-col"
            :title="`${d.date.slice(5)} · ${fmtDuration(d.seconds)}${d.works ? ` · ${d.works} 部作品` : ''}`"
          >
            <div
              class="bar"
              :class="{ faint: d.seconds === 0 }"
              :style="{ height: barHeight(d.seconds, dailyMax.seconds) }"
            >
              <span v-if="d.seconds > 0" class="bar-value">{{ fmtShort(d.seconds) }}</span>
            </div>
            <span v-if="d.date.endsWith('-01') || d.date === today" class="bar-label">{{
              d.date.slice(5)
            }}</span>
            <span v-else class="bar-label ghost">&nbsp;</span>
          </div>
        </div>
      </div>

      <!-- 时段分布 + 类型占比 -->
      <div class="two-col">
        <div class="panel">
          <div class="panel-head">
            <h2 class="panel-title">活跃时段</h2>
            <span v-if="peakHour" class="panel-hint">最常在 {{ peakHour }} 点阅读</span>
          </div>
          <div class="bar-chart hour-chart">
            <div
              v-for="h in hourly"
              :key="h.hour"
              class="bar-col"
              :title="`${h.hour}:00 – ${h.hour + 1}:00 · ${fmtDuration(h.seconds)}`"
            >
              <div
                class="bar"
                :class="{ faint: h.seconds === 0 }"
                :style="{ height: barHeight(h.seconds, hourMax) }"
              >
                <span v-if="h.seconds > 0" class="bar-value">{{ fmtShort(h.seconds) }}</span>
              </div>
              <span v-if="h.hour % 3 === 0" class="bar-label">{{ h.hour }}</span>
              <span v-else class="bar-label ghost">&nbsp;</span>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head">
            <h2 class="panel-title">类型占比</h2>
          </div>
          <div v-if="modules.length === 0" class="empty-hint">暂无数据</div>
          <div v-else class="donut-wrap">
            <div class="donut" :style="donutStyle">
              <div class="donut-hole">
                <div class="donut-total">{{ fmtDuration(totalModuleSeconds, true) }}</div>
                <div class="donut-sub">总时长</div>
              </div>
            </div>
            <div class="legend">
              <div v-for="m in modules" :key="m.module" class="legend-row">
                <span class="legend-dot" :style="{ background: moduleColor(m.module, 'dot') }"></span>
                <span class="legend-name">{{ moduleName(m.module) }}</span>
                <span class="legend-val">
                  {{ fmtDuration(m.seconds, true) }} ·
                  {{ pct(m.seconds, totalModuleSeconds) }}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Top 作品榜 -->
      <div class="panel">
        <div class="panel-head">
          <h2 class="panel-title">作品排行 Top {{ sortedWorks.length || TOP_WORKS }}</h2>
          <div class="seg">
            <button
              v-for="m in metricOptions"
              :key="m.key"
              class="seg-btn"
              :class="{ active: topMetric === m.key }"
              @click="topMetric = m.key"
            >
              {{ m.label }}
            </button>
          </div>
        </div>
        <div v-if="sortedWorks.length === 0" class="empty-hint">暂无数据</div>
        <div v-else class="rank-list">
          <div v-for="(w, i) in sortedWorks" :key="w.title + i" class="rank-row">
            <span class="rank-no" :class="{ top3: i < 3 }">{{ i + 1 }}</span>
            <span class="rank-title" :title="displayTitle(w)">{{ displayTitle(w) }}</span>
            <span class="rank-module" :style="{ color: moduleColor(w.module, 'dot') }">{{
              moduleName(w.module)
            }}</span>
            <div class="rank-bar-track">
              <div
                class="rank-bar"
                :style="{
                  width: `${(workValue(w) / (workMax || 1)) * 100}%`,
                  background: moduleColor(w.module, 'gradient')
                }"
              ></div>
            </div>
            <span class="rank-val">{{ workValueText(w) }}</span>
          </div>
        </div>
      </div>

      <!-- 作品库概览（现有表即可出的统计） -->
      <div class="panel">
        <div class="panel-head">
          <h2 class="panel-title">作品库概览</h2>
          <span class="panel-hint">
            收藏 {{ lib.favCount }} · 标签 {{ lib.tagCount }} · 评分 {{ lib.ratingCount }} 条 · 近 12
            个月下载完成 {{ lib.downloadCount }} 部
          </span>
        </div>
        <div class="library-grid">
          <div class="library-col">
            <h3 class="library-title">评分分布</h3>
            <div v-if="lib.ratingCount === 0" class="empty-hint">还没有评过分的作品</div>
            <template v-else>
              <div class="bar-chart mini-chart">
                <div
                  v-for="r in ratingHist"
                  :key="r.star"
                  class="bar-col"
                  :title="ratingTooltip(r)"
                >
                  <div
                    class="bar stacked"
                    :class="{ faint: r.count === 0 }"
                    :style="{ height: barHeight(r.count, ratingMax) }"
                  >
                    <span v-if="r.count > 0" class="bar-value">{{ r.count }}</span>
                    <div class="bar-stack">
                      <span
                        v-for="p in r.modules"
                        :key="p.module"
                        class="bar-seg"
                        :style="{
                          height: `${(p.count / r.count) * 100}%`,
                          background: histModuleColor(p.module)
                        }"
                      ></span>
                    </div>
                  </div>
                  <span class="bar-label">{{ r.star }}</span>
                </div>
              </div>
              <div v-if="ratingModules.length" class="chart-legend">
                <span v-for="p in ratingModules" :key="p.module" class="chart-legend-item">
                  <i class="chart-dot" :style="{ background: histModuleColor(p.module) }"></i>
                  <span class="chart-legend-name">{{ moduleName(p.module) }}</span>
                  <span class="chart-legend-count">{{ p.count }}</span>
                </span>
              </div>
            </template>
          </div>
          <div class="library-col">
            <h3 class="library-title">近 12 个月下载完成</h3>
            <div v-if="lib.downloadCount === 0" class="empty-hint">暂无下载记录</div>
            <template v-else>
              <div class="bar-chart mini-chart">
                <div
                  v-for="m in monthlyDownloads"
                  :key="m.month"
                  class="bar-col"
                  :title="downloadTooltip(m)"
                >
                  <div
                    class="bar stacked"
                    :class="{ faint: m.count === 0 }"
                    :style="{ height: barHeight(m.count, downloadMax) }"
                  >
                    <span v-if="m.count > 0" class="bar-value">{{ m.count }}</span>
                    <div class="bar-stack">
                      <span
                        v-for="s in m.sites"
                        :key="s.site"
                        class="bar-seg"
                        :style="{
                          height: `${(s.count / m.count) * 100}%`,
                          background: siteColor(s.site)
                        }"
                      ></span>
                    </div>
                  </div>
                  <span v-if="m.month.endsWith('-01')" class="bar-label">{{ m.month.slice(2) }}</span>
                  <span v-else class="bar-label ghost">&nbsp;</span>
                </div>
              </div>
              <div v-if="downloadSites.length" class="chart-legend">
                <span
                  v-for="s in downloadSites"
                  :key="s.site"
                  class="chart-legend-item"
                  :title="siteLabel(s.site)"
                >
                  <i class="chart-dot" :style="{ background: siteColor(s.site) }"></i>
                  <span class="chart-legend-name">{{ siteLabel(s.site) }}</span>
                  <span class="chart-legend-count">{{ s.count }}</span>
                </span>
              </div>
            </template>
          </div>
          <div class="library-col">
            <h3 class="library-title">收藏标签 Top 8</h3>
            <div v-if="lib.tagCount === 0" class="empty-hint">还没有给收藏打标签</div>
            <div v-else class="tag-rank">
              <div v-for="t in topTags" :key="t.label" class="tag-row">
                <span class="tag-name" :title="t.label">{{ t.label }}</span>
                <div class="rank-bar-track">
                  <div
                    class="rank-bar alt"
                    :style="{ width: `${(t.count / (topTags[0]?.count || 1)) * 100}%` }"
                  ></div>
                </div>
                <span class="tag-count">{{ t.count }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup name="stats">
import { ref, computed, watch, onActivated, onDeactivated, onUnmounted } from 'vue'
import { useSettingStore } from '@renderer/plugins/store'
import type {
  statsOverview,
  statsDaily,
  statsHourly,
  statsWork,
  statsModule
} from '@/preload/plugins/readingSession'

const pad = (n: number) => String(n).padStart(2, '0')
// 本地日期串（页面激活当次固定，日趋势图给"今天"的柱子加日期标签用）
const today = `${new Date().getFullYear()}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`

const loading = ref(false)
const overview = ref<statsOverview | null>(null)
const daily = ref<statsDaily[]>([])
const hourly = ref<statsHourly[]>([])
const works = ref<statsWork[]>([])
const modules = ref<statsModule[]>([])
const topMetric = ref<'seconds' | 'sessions' | 'pages'>('seconds')

// P0：现有表（favorites / tags / ratings / download_monthly_stats）聚合出的库概览
const lib = ref({
  favCount: 0,
  tagCount: 0,
  ratingCount: 0,
  downloadCount: 0
})
type ModuleCount = { module: string; count: number }
/** 评分直方图的一根柱：modules 为该星级各模块的部数（只含非零项，顺序同图例：评分多的模块在下） */
type RatingBucket = { star: string; count: number; modules: ModuleCount[] }
const ratingHist = ref<RatingBucket[]>([])
/** 各模块评分合计（图例），已按数量降序 */
const ratingModules = ref<ModuleCount[]>([])
type SiteCount = { site: string; count: number }
/** sites 为该月各站点的下载完成数，已按数量降序（柱子里数量多的分段在下） */
const monthlyDownloads = ref<Array<{ month: string; count: number; sites: SiteCount[] }>>([])
/** 近 12 个月各站点合计（图例），已按数量降序 */
const downloadSites = ref<SiteCount[]>([])
const topTags = ref<Array<{ label: string; count: number }>>([])

// ===== 格式化 =====
/** 秒 → "3小时25分" / "45分钟" / "28秒"；compact 省去秒级零头 */
function fmtDuration(seconds: number, compact = false): string {
  const s = Math.round(seconds)
  if (s < 60) return compact ? '0分钟' : `${s}秒`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h === 0) return `${m}分钟`
  if (m === 0) return `${h}小时`
  return `${h}小时${m}分`
}
/** 柱顶标值用的紧凑时长：<1h 显示"45分"，≥1h 显示"1.5时"（≥10h 取整） */
function fmtShort(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}秒`
  if (seconds < 3600) return `${Math.round(seconds / 60)}分`
  const h = seconds / 3600
  return `${h >= 10 ? Math.round(h) : h.toFixed(1)}时`
}
function fmtNumber(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n)
}
function fmtSince(dateStr: string): string {
  return `${Number(dateStr.slice(5, 7))}月${Number(dateStr.slice(8, 10))}日`
}
/** 作品总数用千分位给准确数，不折成"万" */
function fmtTotal(n: number): string {
  return n.toLocaleString('en-US')
}

// ===== 作品库总数 =====
// 数据源是主进程的目录树缓存（内存遍历，毫秒级，不读盘）。
// 漫画 = 漫画库里含图片的文件夹作品，分章 / 分卷的整部算一部；
// 电影 = 视频库里的视频文件 + 漫画库里的全视频文件夹（书架上的光盘盒，各算一部）
const settingStore = useSettingStore()
type WorkCounts = {
  imageWorks: number
  imageChapteredWorks: number
  imageChapterDirs: number
  videoWorks: number
  videoChapteredWorks: number
  videoChapterDirs: number
  imageFiles: number
  videoFiles: number
}
/** 各模块的作品计数；模块没配置资源路径，或还没取到时为 undefined */
const workCounts = ref<Record<string, WorkCounts | undefined>>({})

const bookPaths = computed(() => (settingStore.setting.resourcePaths || []).filter(Boolean))
const videoPaths = computed(() => (settingStore.setting.videoResourcePaths || []).filter(Boolean))

/**
 * 取作品计数。树缓存未命中（首次使用 / 升级后缓存作废）时触发一次全量扫描，
 * 扫完主进程会发 tree-cache:updated，页面收到后再取
 */
const loadWorkCounts = async () => {
  const modules: Array<[string, string[]]> = [
    ['book', bookPaths.value],
    ['video', videoPaths.value]
  ]
  await Promise.all(
    modules.map(async ([namespace, paths]) => {
      if (paths.length === 0) return
      const counts = await window.treeCache.workCounts(namespace, paths).catch(() => null)
      if (counts) workCounts.value = { ...workCounts.value, [namespace]: counts }
      else void window.treeCache.refresh(namespace, paths).catch(() => {})
    })
  )
}

/** 配置了资源路径的模块都取到数才显示，免得合计先小后大地跳 */
const totalsReady = computed(
  () =>
    (!bookPaths.value.length || !!workCounts.value.book) &&
    (!videoPaths.value.length || !!workCounts.value.video)
)
const mangaTotal = computed(() => workCounts.value.book?.imageWorks ?? 0)
const movieTotal = computed(
  () => (workCounts.value.video?.videoFiles ?? 0) + (workCounts.value.book?.videoWorks ?? 0)
)

// ===== 卡片 =====
const cards = computed<Array<{ label: string; value: string; note: string; title?: string }>>(() => {
  const o = overview.value
  return [
    {
      label: '今日时长',
      value: fmtDuration(o?.todaySeconds ?? 0),
      note: o?.todaySeconds ? '今天已经读过了' : '今天还没开始'
    },
    {
      label: '近 7 天',
      value: fmtDuration(o?.last7DaysSeconds ?? 0, true),
      note: `日均 ${fmtDuration(Math.round((o?.last7DaysSeconds ?? 0) / 7))}`
    },
    {
      label: '累计时长',
      value: fmtDuration(o?.totalSeconds ?? 0, true),
      note: `共 ${fmtNumber(o?.totalSessions ?? 0)} 次打开`
    },
    {
      label: '连续阅读',
      value: `${o?.streakDays ?? 0} 天`,
      note: (o?.streakDays ?? 0) > 0 ? '保持住！' : '今天读一部就能开始'
    },
    {
      label: '读过作品',
      value: fmtNumber(o?.totalWorks ?? 0),
      note: `最长一次 ${fmtDuration(o?.longestSessionSeconds ?? 0, true)}`
    },
    {
      label: '累计翻页',
      value: fmtNumber(o?.totalPages ?? 0),
      note: '含视频切换'
    },
    // 作品库总数（口径见"作品库总数"一节）；没配置对应资源路径的模块不出卡片
    ...(bookPaths.value.length
      ? [
          {
            label: '漫画总数',
            value: totalsReady.value ? fmtTotal(mangaTotal.value) : '—',
            note: '分章的整部算一部',
            // 悬浮里给出章节数：分章存放的库，"作品数"和"目录数"差一个数量级，光看备注看不出所以然
            title: [
              '漫画库里含图片的文件夹作品',
              workCounts.value.book?.imageChapteredWorks
                ? `其中 ${fmtTotal(workCounts.value.book.imageChapteredWorks)} 部是分章 / 分卷存放的，整部算一部（共 ${fmtTotal(workCounts.value.book.imageChapterDirs)} 个章节目录）`
                : '',
              '空文件夹不计'
            ]
              .filter(Boolean)
              .join('；')
          }
        ]
      : []),
    ...(bookPaths.value.length || videoPaths.value.length
      ? [
          {
            label: '电影总数',
            value: totalsReady.value ? fmtTotal(movieTotal.value) : '—',
            note: '全视频文件夹算一部',
            title: [
              videoPaths.value.length
                ? `视频库 ${fmtTotal(workCounts.value.video?.videoFiles ?? 0)} 个视频文件`
                : '',
              workCounts.value.book?.videoWorks
                ? `漫画库 ${fmtTotal(workCounts.value.book.videoWorks)} 个全视频文件夹`
                : ''
            ]
              .filter(Boolean)
              .join(' + ')
          }
        ]
      : [])
  ]
})

// ===== 图表数据 =====
const dailyMax = computed(() => ({
  seconds: Math.max(1, ...daily.value.map((d) => d.seconds))
}))
const hourMax = computed(() => Math.max(1, ...hourly.value.map((h) => h.seconds)))
const peakHour = computed(() => {
  const max = hourly.value.reduce((a, b) => (b.seconds > a.seconds ? b : a), {
    hour: 0,
    seconds: 0
  })
  return max.seconds > 0 ? max.hour : null
})
const totalModuleSeconds = computed(() =>
  modules.value.reduce((s, m) => s + m.seconds, 0)
)

/** 柱高（百分比），零值给 2px 桩表明"这天存在但没读" */
function barHeight(value: number, max: number): string {
  if (value <= 0) return '2px'
  return `${Math.max(3, (value / max) * 100)}%`
}

// 模块配色：品牌橙打底，后续取调色板；gradient 供排行条用
const PALETTE = ['#ff9205', '#8b5cf6', '#34d399', '#60a5fa', '#f87171', '#fbbf24']
const MODULE_NAMES: Record<string, string> = { book: '漫画', video: '视频' }
function moduleName(m: string): string {
  return MODULE_NAMES[m] || m
}
function moduleColor(m: string, kind: 'dot' | 'gradient'): string {
  const idx = modules.value.findIndex((x) => x.module === m)
  const base = PALETTE[(idx >= 0 ? idx : 0) % PALETTE.length]
  if (kind === 'gradient')
    return `linear-gradient(90deg, ${base}, ${base}bb)`
  return base
}

const donutStyle = computed(() => {
  if (modules.value.length === 0) return {}
  let acc = 0
  const stops: string[] = []
  const total = totalModuleSeconds.value || 1
  modules.value.forEach((m) => {
    const from = (acc / total) * 360
    acc += m.seconds
    const to = (acc / total) * 360
    stops.push(`${moduleColor(m.module, 'dot')} ${from}deg ${to}deg`)
  })
  // 空时长兜底：全部为 0 时画纯灰环
  if (totalModuleSeconds.value === 0) return { background: 'rgba(255,255,255,0.08)' }
  return { background: `conic-gradient(${stops.join(',')})` }
})
function pct(part: number, total: number): string {
  if (!total) return '0'
  return ((part / total) * 100).toFixed(part / total >= 0.1 ? 0 : 1)
}

// ===== Top 作品榜 =====
// 每种口径各取各的 Top N：次数 / 翻页的前十与时长的前十不是同一批作品，
// 只在时长前十里重排会漏掉"开过很多次但每次很短"的作品
const TOP_WORKS = 10
const metricOptions = [
  { key: 'seconds' as const, label: '按时长' },
  { key: 'sessions' as const, label: '按次数' },
  { key: 'pages' as const, label: '按翻页' }
]
let topWorksRequest = 0 // 快速切换口径时丢弃先发出但后返回的旧请求
const loadTopWorks = async () => {
  const request = ++topWorksRequest
  const rows = await window.readingSession.getStatsTopWorks(TOP_WORKS, topMetric.value)
  if (request === topWorksRequest) works.value = rows
}
watch(topMetric, () => {
  void loadTopWorks()
})
const sortedWorks = computed(() => {
  const list = [...works.value]
  list.sort((a, b) => b[topMetric.value] - a[topMetric.value])
  return list
})
const workMax = computed(() =>
  Math.max(1, ...sortedWorks.value.map((w) => w[topMetric.value]))
)
/** 排行榜作品名：视频是单文件，光看"第一集.mp4"分不清是哪部，带上一级父文件夹 */
function displayTitle(w: statsWork): string {
  const segs = (w.full_path || '').split(/[\\/]+/).filter(Boolean)
  const last = segs[segs.length - 1]
  // 仅视频模块且确实是文件（带扩展名）才拼父级；漫画是文件夹，名字本身够辨识
  if (w.module === 'video' && segs.length >= 2 && /\.[a-z0-9]+$/i.test(last)) {
    return `${segs[segs.length - 2]}/${last}`
  }
  return w.title || last || '(未知作品)'
}
function workValue(w: statsWork): number {
  return w[topMetric.value]
}
function workValueText(w: statsWork): string {
  if (topMetric.value === 'seconds') return fmtDuration(w.seconds, true)
  return String(w[topMetric.value])
}

// ===== 下载站点 =====
const SITE_LABELS: Record<string, string> = {
  jmtt: 'JMTT',
  pixiv: 'Pixiv',
  twitter: 'Twitter',
  weibo: '微博',
  picaman: 'Picaman',
  huangguo: '黄果剧场',
  pornhub: 'Pornhub',
  '4khd': '4KHD',
  missav: 'MISSAV',
  yfantasy: 'yfantasy',
  fanqie: '番茄短剧'
}
/** 站点未知（加站点记录之前的下载） */
const UNKNOWN_SITE_LABEL = '未记录站点'
/** 常用站点固定配色；其余站点按名字哈希取色，与数量无关，刷新后颜色不变 */
const SITE_COLORS: Record<string, string> = {
  jmtt: '#ff9205',
  huangguo: '#8b5cf6',
  pornhub: '#60a5fa',
  '4khd': '#34d399',
  pixiv: '#f472b6',
  twitter: '#38bdf8',
  weibo: '#f87171',
  picaman: '#fbbf24'
}
const SITE_FALLBACK = [
  '#a78bfa',
  '#a3e635',
  '#fb7185',
  '#e879f9',
  '#fdba74',
  '#5eead4',
  '#facc15',
  '#93c5fd'
]
function siteLabel(site: string): string {
  return site ? SITE_LABELS[site] || site : UNKNOWN_SITE_LABEL
}
function siteColor(site: string): string {
  if (!site) return 'rgba(var(--ui-overlay-rgb), 0.45)'
  if (SITE_COLORS[site]) return SITE_COLORS[site]
  let hash = 0
  for (const ch of site) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return SITE_FALLBACK[hash % SITE_FALLBACK.length]
}
/** 柱子悬停明细：月份合计 + 各站点 */
function downloadTooltip(m: { month: string; count: number; sites: SiteCount[] }): string {
  const lines = m.sites.map((s) => `${siteLabel(s.site)} ${s.count}`)
  return `${m.month} · ${m.count} 部${lines.length ? `\n${lines.join('\n')}` : ''}`
}

/** 评分柱悬停明细：星级合计 + 各模块 */
function ratingTooltip(r: RatingBucket): string {
  const lines = r.modules.map((p) => `${moduleName(p.module)} ${p.count}`)
  return `${r.star} 星 · ${r.count} 部${lines.length ? `\n${lines.join('\n')}` : ''}`
}
/** 评分分布的模块配色（loadAll 里按图例顺序一次性分好） */
const ratingColors = ref<Map<string, string>>(new Map())
function histModuleColor(module: string): string {
  return ratingColors.value.get(module) || PALETTE[0]
}
/** 有阅读记录的模块沿用类型占比 / 排行榜的那套颜色（moduleColor）；没有阅读记录、不在 modules 里的
 *  模块依次取本页还没占用的调色板色——不能各算各的，否则两个都没阅读记录时会分到同一种颜色 */
function assignRatingColors(list: ModuleCount[]): Map<string, string> {
  const colors = new Map<string, string>()
  const used = new Set(modules.value.map((x) => moduleColor(x.module, 'dot')))
  for (const { module } of list) {
    const inStats = modules.value.some((x) => x.module === module)
    const color = inStats ? moduleColor(module, 'dot') : PALETTE.find((c) => !used.has(c)) || PALETTE[0]
    colors.set(module, color)
    used.add(color)
  }
  return colors
}

// ===== P0 库概览派生 =====
const ratingMax = computed(() => Math.max(1, ...ratingHist.value.map((r) => r.count)))
const downloadMax = computed(() => Math.max(1, ...monthlyDownloads.value.map((m) => m.count)))

// ===== 加载 =====
async function loadAll() {
  loading.value = true
  // 作品总数独立于下面的阅读统计：树缓存没命中时它要等后台扫描，不该拖住其它卡片
  void loadWorkCounts()
  try {
    // 第 4 项是 loadTopWorks()：排行结果由它自己写入 works（切换口径也走它）
    const [o, d, h, , m, favs, tagRows, ratingBook, ratingVideo, downloadMonths] = await Promise.all([
      window.readingSession.getStatsOverview(),
      window.readingSession.getStatsDaily(30),
      window.readingSession.getStatsHourly(),
      loadTopWorks(),
      window.readingSession.getStatsModules(),
      window.favorite.getFavorites('id DESC', '').catch((): any[] => []),
      window.tag.getTags().catch((): any[] => []),
      window.rating.getAllRatings('book').catch((): Record<string, number> => ({})),
      window.rating.getAllRatings('video').catch((): Record<string, number> => ({})),
      window.downloadHistory.getDownloadMonthlyStats().catch((): any[] => [])
    ])
    overview.value = o
    daily.value = d
    hourly.value = h
    modules.value = m

    // ---- P0 聚合（数据量小，直接前端算） ----
    // 评分直方图（0.5 星步长），柱子按模块（漫画 / 视频）堆叠。两个模块各查一张评分映射
    const ratingSources: Array<[string, Record<string, number>]> = [
      ['book', ratingBook],
      ['video', ratingVideo]
    ]
    const ratingByModule = new Map<string, Map<number, number>>() // 模块 → 星级 → 部数
    for (const [module, map] of ratingSources) {
      const byStar = new Map<number, number>()
      for (const v of Object.values(map || {})) {
        const key = Math.round(v * 2) / 2
        byStar.set(key, (byStar.get(key) || 0) + 1)
      }
      ratingByModule.set(module, byStar)
    }
    const ratingTotals = ratingSources
      .map(([module]) => ({
        module,
        count: [...(ratingByModule.get(module)?.values() || [])].reduce((a, b) => a + b, 0)
      }))
      .filter((p) => p.count > 0)
      .sort((a, b) => b.count - a.count)
    ratingModules.value = ratingTotals
    ratingColors.value = assignRatingColors(ratingTotals)
    // 每根柱的分段沿用图例顺序（按合计排），不按单根柱子各自排——两个模块来回换位看着晃
    const stars: RatingBucket[] = []
    for (let s = 0.5; s <= 5; s += 0.5) {
      const parts = ratingTotals
        .map(({ module }) => ({ module, count: ratingByModule.get(module)?.get(s) || 0 }))
        .filter((p) => p.count > 0)
      stars.push({
        star: String(s),
        count: parts.reduce((sum, p) => sum + p.count, 0),
        modules: parts
      })
    }
    ratingHist.value = stars
    lib.value.ratingCount = stars.reduce((sum, x) => sum + x.count, 0)

    // 近 12 个月下载完成（按本地月份连续填充，柱子按站点堆叠）。读的是不裁剪的按月累计表：
    // download_history 是"最近下载"列表的数据源，有条数上限，直接拿它统计总数恒等于上限
    const monthKeys: string[] = []
    const cursor = new Date()
    cursor.setDate(1)
    for (let i = 0; i < 12; i++) {
      monthKeys.push(`${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`)
      cursor.setMonth(cursor.getMonth() - 1)
    }
    monthKeys.reverse()
    const byMonth = new Map<string, Map<string, number>>() // 月份 → 站点 → 部数
    for (const r of downloadMonths as any[]) {
      if (!r?.month || r.month < monthKeys[0]) continue
      const site = r.site || ''
      const n = Number(r.count) || 0
      const sites = byMonth.get(r.month) || new Map<string, number>()
      sites.set(site, (sites.get(site) || 0) + n)
      byMonth.set(r.month, sites)
    }
    monthlyDownloads.value = monthKeys.map((month) => {
      const sites = [...(byMonth.get(month) || [])]
        .map(([site, count]) => ({ site, count }))
        .sort((a, b) => b.count - a.count)
      return { month, count: sites.reduce((s, x) => s + x.count, 0), sites }
    })
    // 总数取近 12 个月合计，与图表同口径
    lib.value.downloadCount = monthlyDownloads.value.reduce((s, x) => s + x.count, 0)
    const siteTotals = new Map<string, number>()
    for (const m of monthlyDownloads.value) {
      for (const s of m.sites) siteTotals.set(s.site, (siteTotals.get(s.site) || 0) + s.count)
    }
    downloadSites.value = [...siteTotals]
      .map(([site, count]) => ({ site, count }))
      .sort((a, b) => b.count - a.count)

    // 收藏与标签。特别关注（收藏的 module、标签的 namespace 为 attention）与作品库共用
    // 同两张表，但记的是关注的作者，不属于"作品库概览"，不计入
    const workFavs = (favs as any[]).filter((f) => f.module !== 'attention')
    lib.value.favCount = workFavs.length
    const idToLabel = new Map<number, string>()
    for (const t of tagRows as any[]) {
      if (t.namespace !== 'attention') idToLabel.set(t.id, t.label)
    }
    lib.value.tagCount = idToLabel.size
    const tagCounter = new Map<number, number>()
    for (const f of workFavs) {
      for (const id of String(f.tags || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)) {
        const n = Number(id)
        if (idToLabel.has(n)) tagCounter.set(n, (tagCounter.get(n) || 0) + 1)
      }
    }
    topTags.value = [...tagCounter.entries()]
      .map(([id, count]) => ({ label: idToLabel.get(id) || String(id), count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  } catch (e) {
    console.error('加载阅读统计失败:', e)
  } finally {
    loading.value = false
  }
}

// keep-alive 页面：每次激活（含首次挂载）刷新，SQL 毫秒级不心疼。
// 激活期间订阅树变更（扫描完成 / 文件监听补丁 / 启动校验）重取作品总数，失活时退订
let offTreeUpdated: (() => void) | null = null
const stopTreeWatch = () => {
  offTreeUpdated?.()
  offTreeUpdated = null
}
onActivated(() => {
  void loadAll()
  if (!offTreeUpdated) {
    offTreeUpdated = window.treeCache.onUpdated(() => {
      void loadWorkCounts()
    })
  }
})
onDeactivated(stopTreeWatch)
onUnmounted(stopTreeWatch)
</script>

<style scoped lang="scss">
// 配色与画布令牌同特别关注页：画布走 --ui-canvas + 辉光 + 点阵，面板走毛玻璃
.page-container {
  height: 100%;
  width: 100%;
  background-color: var(--ui-canvas);
  background-image:
    radial-gradient(ellipse 85% 65% at 15% 8%, var(--ui-glow-a), transparent 60%),
    radial-gradient(ellipse 75% 60% at 92% 96%, var(--ui-glow-b), transparent 62%),
    radial-gradient(circle, var(--ui-dot) 1px, transparent 1.6px);
  background-size:
    100% 100%,
    100% 100%,
    26px 26px;
  color: var(--ui-text);
  padding: 10px;

  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
    background: transparent;
  }
  ::-webkit-scrollbar-thumb {
    background: var(--ui-scroll);
    border-radius: 8px;
  }
  ::-webkit-scrollbar-track,
  ::-webkit-scrollbar-track-piece,
  ::-webkit-scrollbar-corner {
    background: transparent;
    border: none;
  }
}

.content-container {
  overflow: auto;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 4px;
}

// ===== 标题行 =====
.header-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}
.title-wrap {
  display: flex;
  align-items: baseline;
  gap: 12px;
  flex-wrap: wrap;
}
.page-title {
  font-size: 24px;
  font-weight: 700;
  color: var(--ui-text-title);
}
.title-sub {
  font-size: 12px;
  color: var(--ui-text-2);
}
.refresh-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 1px solid rgba(var(--ui-overlay-rgb), 0.18);
  border-radius: 999px;
  background: rgba(var(--ui-overlay-rgb), 0.08);
  color: var(--ui-text);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    border-color: rgba(255, 146, 5, 0.55);
    color: var(--ui-accent-text);
  }
  &.spinning svg {
    animation: spin 0.9s linear infinite;
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

// ===== 数字卡片 =====
.cards-row {
  display: grid;
  // 最小列宽 132：常见的 1200px 左右内容宽度下 8 张卡片能排成一行（150 时第 8 张会被挤到第二行）
  grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
  gap: 10px;
  flex-shrink: 0;
}
.stat-card {
  padding: 14px 16px;
  border-radius: 14px;
  background: rgba(var(--ui-panel-rgb), 0.75);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(var(--ui-overlay-rgb), 0.1);
  box-shadow:
    inset 0 1px 0 var(--ui-panel-top-light-soft),
    var(--ui-panel-shadow);
  position: relative;
  overflow: hidden;
  // 数值字号要按卡片自身宽度调（见下面的 @container），卡片得是一个尺寸容器
  container-type: inline-size;

  // 顶部一道品牌橙细条，呼应主题
  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 16px;
    right: 40%;
    height: 2px;
    background: linear-gradient(90deg, #ff9205, transparent);
    border-radius: 2px;
  }

  &__label {
    font-size: 12px;
    color: var(--ui-text-2);
  }
  &__value {
    font-size: 22px;
    font-weight: 700;
    color: var(--ui-text-strong);
    margin: 4px 0 2px;
    font-variant-numeric: tabular-nums;
    // 折成两行会把下面的备注顶歪；放不下时靠降字号，不靠折行
    white-space: nowrap;
  }
  &__note {
    font-size: 11px;
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

// 卡片挤在一行里变窄时给数值降字号：8 张卡片在常见窗口宽度下每张约 137px，
// 22px 的"1小时11分"在这个宽度放不下
@container (max-width: 170px) {
  .stat-card__value {
    font-size: 20px;
  }
}
@container (max-width: 140px) {
  .stat-card__value {
    font-size: 17px;
  }
}

// ===== 面板 =====
.panel {
  padding: 16px 18px;
  border-radius: 16px;
  background: rgba(var(--ui-panel-rgb), 0.75);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(var(--ui-overlay-rgb), 0.1);
  box-shadow:
    inset 0 1px 0 var(--ui-panel-top-light-soft),
    var(--ui-panel-shadow);
  flex-shrink: 0;
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.panel-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-text-title);
}
.panel-hint {
  font-size: 12px;
  color: var(--ui-text-2);
}
.empty-hint {
  padding: 28px 0;
  text-align: center;
  font-size: 13px;
  color: var(--ui-text-3);
}

.two-col {
  display: grid;
  grid-template-columns: 1.6fr 1fr;
  gap: 10px;
  @media (max-width: 1100px) {
    grid-template-columns: 1fr;
  }
}

// ===== 柱状图（纯 CSS，无图表库） =====
.bar-chart {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 190px;

  &.mini-chart {
    height: 148px;
  }
}
.bar-col {
  flex: 1;
  min-width: 0;
  // 三行网格：柱顶数值的预留位 / 柱子轨道 / 日期。柱高的百分比只相对中间轨道——
  // 之前柱子与两个标签同处一根纵向 flex，最高的几根会被标签挤掉一截而变成同一高度
  display: grid;
  grid-template-rows: 14px 1fr auto;
  justify-items: center;
  height: 100%;
}
.bar {
  grid-row: 2;
  align-self: end;
  position: relative; // 柱顶数值以柱子为定位基准
  width: 100%;
  max-width: 26px;
  min-height: 2px;
  border-radius: 4px 4px 2px 2px;
  background: linear-gradient(180deg, #ffb35c, #ff9205);
  box-shadow: 0 0 10px rgba(255, 146, 5, 0.25);
  transition: height 0.5s cubic-bezier(0.22, 1, 0.36, 1), filter 0.15s;

  &:hover {
    filter: brightness(1.25);
  }
  &.faint {
    background: rgba(var(--ui-overlay-rgb), 0.12);
    box-shadow: none;
  }
  // 按站点 / 模块堆叠的柱子：外层只管高度和数值标签，颜色由里面的分段决定
  &.stacked {
    background: none;
    box-shadow: none;

    &:hover {
      filter: none;
    }
    &.faint .bar-stack {
      background: rgba(var(--ui-overlay-rgb), 0.12);
    }
    &:hover .bar-stack {
      filter: brightness(1.25);
    }
  }
}
.bar-stack {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 4px 4px 2px 2px;
  overflow: hidden;
}
.bar-seg {
  display: block;
  width: 100%;
  flex-shrink: 0;
}
.bar-value {
  // 挂在柱顶正上方、随柱高移动；最高柱的数值落在网格第一行预留的 14px 里
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  font-size: 10px;
  line-height: 1;
  margin-bottom: 4px;
  color: var(--ui-accent-text);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.bar-label {
  grid-row: 3;
  font-size: 10px;
  color: var(--ui-text-3);
  margin-top: 6px;
  white-space: nowrap;
  &.ghost {
    visibility: hidden;
  }
}

// ===== 堆叠柱图例（月下载按站点 / 评分分布按模块，柱下方）=====
.chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 10px;
  font-size: 11px;
  color: var(--ui-text-2);
}
.chart-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.chart-dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}
.chart-legend-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.chart-legend-count {
  color: var(--ui-text);
  font-variant-numeric: tabular-nums;
}

// ===== 环形图 =====
.donut-wrap {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
}
.donut {
  width: 130px;
  height: 130px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.donut-hole {
  width: 88px;
  height: 88px;
  border-radius: 50%;
  background: rgba(var(--ui-panel-rgb), 0.95);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  box-shadow: inset 0 0 8px rgba(0, 0, 0, 0.25);
}
.donut-total {
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-text-strong);
}
.donut-sub {
  font-size: 10px;
  color: var(--ui-text-3);
  margin-top: 2px;
}
.legend {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 140px;
  flex: 1;
}
.legend-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.legend-dot {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  flex-shrink: 0;
}
.legend-name {
  color: var(--ui-text);
}
.legend-val {
  margin-left: auto;
  color: var(--ui-text-2);
  font-variant-numeric: tabular-nums;
}

// ===== 排行榜 =====
.seg {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(var(--ui-overlay-rgb), 0.08);
}
.seg-btn {
  padding: 4px 12px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-2);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    color: var(--ui-text-strong);
  }
  &.active {
    background: #ff9205;
    color: #1c1a22;
    font-weight: 600;
  }
}
.rank-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rank-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 26px;
}
.rank-no {
  width: 20px;
  text-align: center;
  font-size: 12px;
  color: var(--ui-text-3);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  &.top3 {
    color: #ff9205;
    font-weight: 700;
  }
}
.rank-title {
  width: 32%;
  flex-shrink: 0;
  font-size: 13px;
  color: var(--ui-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rank-module {
  font-size: 11px;
  flex-shrink: 0;
}
.rank-bar-track {
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: rgba(var(--ui-overlay-rgb), 0.08);
  overflow: hidden;
  min-width: 60px;
}
.rank-bar {
  height: 100%;
  border-radius: 999px;
  transition: width 0.5s cubic-bezier(0.22, 1, 0.36, 1);

  &.alt {
    background: linear-gradient(90deg, #a78bfa, #8b5cf6);
  }
}
.rank-val {
  width: 76px;
  text-align: right;
  font-size: 12px;
  color: var(--ui-text-2);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

// ===== 库概览三栏 =====
.library-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 18px;
}
.library-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text);
  margin-bottom: 10px;
}
.tag-rank {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.tag-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tag-name {
  width: 34%;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--ui-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag-count {
  width: 32px;
  text-align: right;
  font-size: 12px;
  color: var(--ui-text-2);
  font-variant-numeric: tabular-nums;
}
</style>
