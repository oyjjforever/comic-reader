/**
 * rule34video 站点视频插件：列表、搜索、播放地址解析与 MP4 下载
 * 逻辑移植自 Hentai-Park 的 assets/sources/rule34video.js，下载部分参考 kanav.js
 * - 列表/搜索是 KVS 播放列表：页面 HTML 解析卡片，翻页走异步分页块
 *   （.pagination 上的 data-parameters + data-block-id → ?mode=async&function=get_block）
 * - 播放地址在观看页的内联变量里（video_url / video_alt_url…，对应的 *_text 是清晰度），
 *   只解析变量不执行脚本
 * - 直链带时效令牌（v-acctoken），播放与下载前都重新解析
 * - 媒体做了防盗链：/get_file 入口要求浏览器 UA（否则 403），Referer 只放行空与站点自身；
 *   入口 302 跳到 boomio-cdn.com 的子域（主机名会轮换）
 */
import Api from './api.js'
import fs from 'fs'
import path from 'path'
import axios from 'axios'
import http from 'http'
import https from 'https'

const BASE = 'https://rule34video.com'
const RATING_BLOCK = 'custom_list_videos_most_recent_videos'
const SEARCH_BLOCK = 'custom_list_videos_videos_list_search'
const SORTS = ['', 'post_date', 'video_viewed', 'rating', 'duration']
const GROUPS = [
  'body',
  'positions',
  'moments',
  'camera',
  'motion',
  'sizes',
  'style',
  'characters',
  'categories',
  'other'
]

const PROXY = { protocol: 'http', host: '127.0.0.1', port: 7890 }
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'

const api = new Api({ proxyMode: 'Custom', proxyHost: '127.0.0.1', proxyPort: '7890' })

// mp4 流式下载用 axios 实例（走代理，参考 kanav.js）
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 20, keepAliveMsecs: 30000 })
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 20, keepAliveMsecs: 30000 })
const streamClient = axios.create({
  adapter: 'http',
  httpAgent,
  httpsAgent,
  proxy: PROXY,
  // 媒体入口只放行浏览器 UA
  headers: { 'User-Agent': UA }
})

/** Cloudflare 拦截页判定（参考 kanav.js） */
function isCfInterstitial(resp) {
  const status = resp?.status ?? 0
  if ([403, 429, 503].includes(status)) return true
  const mitigated = resp?.headers?.['cf-mitigated'] || ''
  if (/challenge/i.test(mitigated)) return true
  const body = typeof resp?.data === 'string' ? resp.data.slice(0, 3000) : ''
  if (/just a moment|cf-browser-verification|cf_chl_/i.test(body)) return true
  return false
}

/** 站内 HTTPS 地址（站点域或其子域），不合法返回 null */
function siteUrl(value) {
  try {
    const u = new URL(String(value || '').trim(), BASE)
    if (u.protocol !== 'https:' || u.username || u.password) return null
    if (u.port && u.port !== '443') return null
    if (u.hostname !== 'rule34video.com' && !u.hostname.endsWith('.rule34video.com')) return null
    return u
  } catch {
    return null
  }
}

/** 图片与视频 CDN 会更换主机，只要求是公网 HTTPS 地址 */
function publicUrl(value) {
  try {
    const u = new URL(String(value || '').trim(), BASE)
    if (u.protocol !== 'https:' || u.username || u.password) return null
    if (u.port && u.port !== '443') return null
    return u
  } catch {
    return null
  }
}

function idValue(value) {
  const id = String(value)
  if (!/^\d{1,12}\/[a-z0-9-]{1,240}$/.test(id)) throw new Error('影片编号无效')
  return id
}

function pageNumber(value) {
  return Math.max(1, Math.floor(Number(value) || 1))
}

/** 去 HTML 标签并还原实体、压掉多余空白 */
function text(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html')
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
}

/** 取一个站内页面：返回 HTML、解析后的文档与最终地址 */
async function page(url) {
  const target = siteUrl(url)
  if (!target) throw new Error('视频列表地址无效')
  const r = await api.rawGet({ url: target.href, timeout: 20000 })
  if (isCfInterstitial(r)) throw new Error('站点访问被拦截（可能需要代理或人机验证）')
  if (r.status !== 200 || typeof r.data !== 'string') {
    throw new Error(`页面获取失败（HTTP ${r.status}）`)
  }
  let finalUrl = target.href
  try {
    finalUrl = r.request?.res?.responseUrl || finalUrl
  } catch {
    /* 取不到最终地址时按请求地址处理 */
  }
  return { html: r.data, doc: new DOMParser().parseFromString(r.data, 'text/html'), url: finalUrl }
}

/** 页面里的视频卡片 → 列表条目 */
function cards(doc) {
  const items = []
  const seen = new Set()
  for (const a of doc.querySelectorAll('a.th[href]')) {
    const u = siteUrl(a.getAttribute('href'))
    const m = u && /^\/video\/(\d{1,12}\/[a-z0-9-]{1,240})\/$/.exec(u.pathname)
    const img = a.querySelector('img')
    const cover = publicUrl(
      img?.getAttribute('data-rd-src') || img?.getAttribute('data-src') || img?.getAttribute('src')
    )
    const title = text(a.querySelector('.thumb_title')?.innerHTML) || text(a.getAttribute('title'))
    if (!m || !title || seen.has(m[1])) continue
    seen.add(m[1])
    items.push({
      id: m[1],
      title,
      cover: cover?.href || '',
      duration: text(a.querySelector('.time')?.innerHTML),
      url: u.href
    })
  }
  return items
}

/**
 * 找指向第 next 页的分页链接：data-parameters 形如 `k1+k2:v;k3:v`，
 * 拼成异步分页块地址；block_id 必须是当前列表（排行/搜索）对应的块
 */
function nextPage(doc, base, next, keyword) {
  for (const a of doc.querySelectorAll('.pagination a[data-parameters]')) {
    const raw = a.getAttribute('data-parameters')
    const params = new URLSearchParams()
    for (const part of raw.split(';')) {
      const i = part.indexOf(':')
      if (i < 1) continue
      for (const key of part.slice(0, i).split('+')) params.set(key, part.slice(i + 1))
    }
    if (![params.get('from_videos'), params.get('from')].some((x) => Number(x) === next)) continue
    if (keyword !== undefined && params.get('q') !== keyword) continue
    const u = new URL(base)
    u.search = ''
    u.searchParams.set('mode', 'async')
    u.searchParams.set('function', 'get_block')
    const block = a.getAttribute('data-block-id')
    if (block !== (keyword === undefined ? RATING_BLOCK : SEARCH_BLOCK)) continue
    u.searchParams.set('block_id', block)
    for (const [key, value] of params) u.searchParams.set(key, value)
    return u.href
  }
  return null
}

/** 排行 / 搜索列表：第 1 页抓普通页面，之后按上一页给的异步分页块地址翻页 */
async function listing({ page: pageArg = 1, cursor = '', keyword, sort = '' } = {}) {
  const p = pageNumber(pageArg)
  if (!SORTS.includes(sort)) throw new Error('排序参数无效')
  const searching = keyword !== undefined
  const base = searching
    ? `${BASE}/search/?q=${encodeURIComponent(keyword)}${sort ? `&sort_by=${sort}` : ''}`
    : `${BASE}/?sort_by=rating`
  let url = base
  if (p > 1) {
    const u = siteUrl(cursor)
    const baseParams = new URL(base).searchParams
    const block = searching ? SEARCH_BLOCK : RATING_BLOCK
    const from = u && [u.searchParams.get('from_videos'), u.searchParams.get('from')]
    const ok =
      u &&
      u.pathname === new URL(base).pathname &&
      u.searchParams.get('q') === (searching ? keyword : null) &&
      u.searchParams.get('mode') === 'async' &&
      u.searchParams.get('function') === 'get_block' &&
      u.searchParams.get('block_id') === block &&
      (u.searchParams.get('sort_by') || '') === (baseParams.get('sort_by') || '') &&
      from.some((x) => Number(x) === p)
    if (!ok) throw new Error('分页链接无效')
    url = u.href
  }
  const result = await page(url)
  const next = nextPage(result.doc, result.url, p + 1, searching ? keyword : undefined)
  return { items: cards(result.doc), page: p, hasNext: !!next, cursor: next || '' }
}

/** 分类列表：普通路径分页 /categories/<slug>/<page>/ */
async function categoryListing({ category, page: pageArg = 1 }) {
  if (!/^\/(?:categories|tags)\/[a-z0-9-]{1,240}\/$/.test(String(category || ''))) {
    throw new Error('分类无效')
  }
  const p = pageNumber(pageArg)
  const { doc } = await page(`${BASE}${category}${p > 1 ? p + '/' : ''}`)
  const next = [...doc.querySelectorAll('.pagination a[href], a[rel="next"]')].some(
    (a) => siteUrl(a.getAttribute('href'))?.pathname === category + (p + 1) + '/'
  )
  return { items: cards(doc), page: p, hasNext: next, cursor: '' }
}

const catalogCache = new Map()

/** 分类目录（三级：分组 → 每 100 个一组的索引 → 具体标签），10 分钟缓存 */
async function catalog(group, offset = 0) {
  if (
    !GROUPS.includes(group) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 100000 ||
    offset % 100
  ) {
    throw new Error('筛选参数无效')
  }
  const key = `${group}:${offset}`
  const old = catalogCache.get(key)
  if (old && Date.now() - old.time < 600000) return old.data
  const r = await api.rawGet({
    url: `${BASE}/tag_wiki.php`,
    params: { action: 'tags', view: 'group', g: group, offset, limit: 100 },
    timeout: 20000
  })
  if (isCfInterstitial(r)) throw new Error('站点访问被拦截（可能需要代理或人机验证）')
  let data = r.data
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      /* 下方按格式无效处理 */
    }
  }
  if (
    r.status !== 200 ||
    !data ||
    data.status !== 'ok' ||
    !Array.isArray(data.items) ||
    !Array.isArray(data.groups) ||
    !Number.isInteger(data.total) ||
    data.total < 0
  ) {
    throw new Error('分类列表解析失败')
  }
  if (catalogCache.size >= 30) catalogCache.delete(catalogCache.keys().next().value)
  catalogCache.set(key, { time: Date.now(), data })
  return data
}

/** 清晰度文本 → 数字：`360p` → 360，`4k` → 2160、`8k` → 4320；其余视为无效 */
function qualityOf(label) {
  const p = /^\s*(\d{3,4})\s*p?\s*$/i.exec(label)
  if (p) return Number(p[1])
  const k = /^\s*(\d)\s*k\s*$/i.exec(label)
  if (k) return Number(k[1]) * 540
  return NaN
}

/** 观看页内联变量 → 多清晰度 MP4 直链（按清晰度降序） */
function parseVideos(html, referer) {
  const values = new Map()
  for (const m of html.matchAll(/\b(video_(?:alt_)?url\d*(?:_text)?):\s*['"]([^'"]+)['"]/g)) {
    const doc = new DOMParser().parseFromString(m[2], 'text/html')
    values.set(m[1], doc.body.textContent || '')
  }
  const out = []
  const seen = new Set()
  for (const [key, value] of values) {
    if (key.endsWith('_text')) continue
    const u = publicUrl(value)
    const label = values.get(key + '_text') || ''
    const quality = qualityOf(label)
    if (
      !u ||
      !/\/get_file\/.+\.mp4\/?$/i.test(u.pathname) ||
      !Number.isInteger(quality) ||
      quality < 1 ||
      quality > 4320 ||
      seen.has(quality)
    ) {
      continue
    }
    seen.add(quality)
    out.push({ quality, label: label.toUpperCase(), url: u.href, referer })
  }
  return out.sort((a, b) => b.quality - a.quality)
}

const hostCache = new Map()

/** 直链 302 跳转后的媒体主机（在线播放时要为它一并放行 Referer）；CDN 子域会轮换，取上一级域名 */
async function mediaHost(url, referer) {
  const cached = hostCache.get(url)
  if (cached && Date.now() - cached.time < 60000) return cached.host
  let host = new URL(url).hostname
  try {
    const resp = await streamClient.get(url, {
      headers: { Referer: referer, Range: 'bytes=0-0' },
      responseType: 'stream',
      timeout: 15000
    })
    resp.data?.destroy?.()
    const finalUrl = resp.request?.res?.responseUrl
    if (finalUrl) host = new URL(finalUrl).hostname
  } catch {
    /* 取不到时按入口域名处理 */
  }
  const labels = host.split('.')
  if (labels.length > 2) host = labels.slice(-2).join('.')
  if (hostCache.size >= 50) hostCache.delete(hostCache.keys().next().value)
  hostCache.set(url, { time: Date.now(), host })
  return host
}

// ===== 下载执行 =====
let currentCancel = null
const progressListeners = new Set()

function notifyProgress(progress) {
  for (const callback of progressListeners) {
    try {
      callback(progress)
    } catch {
      /* ignore */
    }
  }
}

/** mp4 直链流式下载（Range 断点续传：已有部分文件时从断点追加，416 视为已完成） */
async function downloadMp4(url, referer, savePath) {
  fs.mkdirSync(path.dirname(savePath), { recursive: true })

  let startByte = 0
  try {
    if (fs.existsSync(savePath)) startByte = fs.statSync(savePath).size
  } catch {
    /* ignore */
  }

  const reqHeaders = { Referer: referer }
  if (startByte > 0) reqHeaders.Range = `bytes=${startByte}-`

  const controller = new AbortController()
  currentCancel = () => controller.abort()

  const resp = await streamClient.get(url, {
    headers: reqHeaders,
    responseType: 'stream',
    timeout: 0,
    signal: controller.signal
  })

  if (resp.status === 416) {
    notifyProgress({ type: 'complete', outputPath: savePath })
    return savePath
  }
  if (resp.status !== 200 && resp.status !== 206) {
    throw new Error(`CDN 返回 HTTP ${resp.status}`)
  }

  const appended = resp.status === 206
  const contentLength = Number(resp.headers['content-length'] || 0)
  const total = contentLength + (appended ? startByte : 0)
  const out = fs.createWriteStream(savePath, { flags: appended ? 'a' : 'w' })

  let loaded = appended ? startByte : 0
  // 进度事件节流：按 chunk 触发会以千次/秒穿越 contextBridge
  let lastEmit = 0
  let percent = 0
  resp.data.on('data', (chunk) => {
    loaded += chunk.length
    const now = Date.now()
    if (now - lastEmit < 300) return
    lastEmit = now
    percent = total ? Math.min(100, Math.floor((loaded / total) * 100)) : 0
    notifyProgress({ type: 'mp4_progress', loaded, total, percent })
  })

  try {
    await new Promise((resolve, reject) => {
      out.on('finish', resolve)
      out.on('error', reject)
      resp.data.on('error', reject)
      resp.data.pipe(out)
    })
  } catch (e) {
    out.destroy()
    throw e
  }

  notifyProgress({ type: 'complete', outputPath: savePath })
  return savePath
}

export default {
  /**
   * 排行 / 搜索列表
   * @param {object} payload { page, cursor, keyword?, sort? }
   * @returns {Promise<{items:Array, page:number, hasNext:boolean, cursor:string}>}
   */
  async list(payload = {}) {
    if (payload.keyword !== undefined) {
      const keyword = String(payload.keyword || '').trim()
      return keyword
        ? listing({ ...payload, keyword })
        : { items: [], page: 1, hasNext: false, cursor: '' }
    }
    return listing(payload)
  },

  async categoryList(payload) {
    return categoryListing(payload)
  },

  /**
   * 分类目录某一分组的原始数据（groups / items / total），渲染层据此生成三级下拉
   * @returns {Promise<{groups:Array<{slug:string,name:string}>, items:Array<{n:string,url:string}>, total:number}>}
   */
  async catalog(group, offset = 0) {
    return catalog(group, offset)
  },

  /**
   * 解析观看页：标题、封面与多清晰度 MP4 直链（降序）
   * @returns {Promise<{id:string, title:string, cover:string, url:string, referer:string, hosts:string[], sources:Array<{quality:number,label:string,url:string}>}>}
   */
  async videos(value) {
    const id = idValue(value)
    const referer = `${BASE}/video/${id}/`
    const { html, doc } = await page(referer)
    const sources = parseVideos(html, referer)
    if (!sources.length) throw new Error('此影片没有可用的 MP4 清晰度')
    const title = text(doc.querySelector('h1.title_video,h1')?.innerHTML)
    if (!title) throw new Error('影片不存在')
    let cover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content')
    if (!cover) {
      for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const data = JSON.parse(script.textContent)
          if (data['@type'] === 'VideoObject') {
            cover = Array.isArray(data.thumbnailUrl) ? data.thumbnailUrl[0] : data.thumbnailUrl
            break
          }
        } catch {
          /* 忽略无法解析的结构化数据 */
        }
      }
    }
    const hosts = new Set(['rule34video.com'])
    for (const source of sources) hosts.add(await mediaHost(source.url, referer))
    return {
      id,
      title,
      cover: publicUrl(cover)?.href || '',
      url: referer,
      referer,
      hosts: [...hosts],
      sources
    }
  },

  /**
   * 下载 MP4 直链
   * @param {object} payload { url, referer, savePath }
   */
  async startDownload(payload) {
    const { url, referer, savePath } = payload || {}
    if (!url || !referer || !savePath) {
      return { success: false, error: '缺少必要参数（url / referer / savePath）' }
    }
    try {
      const outputPath = await downloadMp4(url, referer, savePath)
      return { success: true, outputPath }
    } catch (err) {
      console.error('[rule34video] 下载失败:', err?.message)
      return { success: false, error: err?.message || '下载失败' }
    } finally {
      currentCancel = null
    }
  },

  cancelDownload: async () => {
    if (currentCancel) {
      currentCancel()
      return { success: true }
    }
    return { success: false, message: '没有正在进行的下载' }
  },

  onProgress: (callback) => {
    progressListeners.add(callback)
    return () => progressListeners.delete(callback)
  }
}
