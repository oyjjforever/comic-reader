/**
 * kanav 站点视频下载插件（苹果 CMS 10 站点）
 * - 播放页内联 player_aaaa：encrypt=2 时 unescape(base64decode(url))，得到 m3u8 / mp4 直链
 * - m3u8 下载复用 downloader/hls.js（分片并发 + ffmpeg 转封装）
 * - mp4 直链流式下载（Range 断点续传 + AbortController 取消）
 * - 媒体 CDN 只做 Referer 防盗链：不带 Referer 放行、站外 Referer 返回 403，所以媒体请求一律不带 Referer
 */
import Api from './api.js'
import HlsDownloader from './hls.js'
import fs from 'fs'
import path from 'path'
import axios from 'axios'
import http from 'http'
import https from 'https'

const PROXY = { protocol: 'http', host: '127.0.0.1', port: 7890 }

const api = new Api({ proxyMode: 'Custom', proxyHost: '127.0.0.1', proxyPort: '7890' })

// HLS 分片 / mp4 流式下载用 axios 实例（走代理，参考 hls.js 的 agent 配置）
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 20, keepAliveMsecs: 30000 })
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 20, keepAliveMsecs: 30000 })
const streamClient = axios.create({
  adapter: 'http',
  httpAgent,
  httpsAgent,
  proxy: PROXY
})

// ===== 播放页解析 =====

/** Cloudflare 拦截页判定（参考 4khd.isCfInterstitial） */
function isCfInterstitial(resp) {
  const status = resp?.status ?? 0
  if ([403, 429, 503].includes(status)) return true
  const mitigated = resp?.headers?.['cf-mitigated'] || ''
  if (/challenge/i.test(mitigated)) return true
  const body = typeof resp?.data === 'string' ? resp.data.slice(0, 3000) : ''
  if (/just a moment|cf-browser-verification|cf_chl_/.test(body)) return true
  return false
}

/** 取播放页 HTML：按用户当前访问的地址抓取（站点换域名后 webview 里的地址自然跟着变） */
async function fetchPlayPage(pageUrl) {
  const resp = await api.rawGet({ url: pageUrl, timeout: 20000 })
  if (isCfInterstitial(resp)) {
    throw new Error('站点访问被拦截（可能需要代理或人机验证）')
  }
  if (resp.status !== 200 || typeof resp.data !== 'string') {
    throw new Error(`播放页获取失败（HTTP ${resp.status}）`)
  }
  return resp.data
}

/** 从 str[startIdx]（指向 '{'）括号配对提取 JSON 字符串（标题里可能带花括号/转义） */
function extractBalancedJson(str, startIdx) {
  let depth = 0
  let inString = false
  let escape = false
  for (let i = startIdx; i < str.length; i++) {
    const c = str[i]
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (c === '\\') {
        escape = true
        continue
      }
      if (c === '"') inString = false
      continue
    }
    if (c === '"') {
      inString = true
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return str.substring(startIdx, i + 1)
    }
  }
  return null
}

/** 提取播放配置：变量名 player_aaaa，个别模板写作 player_data */
function extractPlayerData(html) {
  const re = /var\s+(player_aaaa|player_data)\s*=\s*\{/g
  let m
  while ((m = re.exec(html)) !== null) {
    const json = extractBalancedJson(html, m.index + m[0].length - 1)
    if (!json) continue
    try {
      const obj = JSON.parse(json)
      if (obj && typeof obj.url === 'string') return obj
    } catch {
      /* 尝试下一个赋值点 */
    }
  }
  return null
}

/** 苹果 CMS 的 unescape：把 %XX 还原成字符（地址只含 ASCII，不涉及多字节） */
function unescapePercent(str) {
  return String(str).replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

/**
 * 解出真实播放地址
 * encrypt：0 原文 / 1 URL 百分号编码 / 2 在 1 的基础上再套一层 base64
 */
function decodePlayUrl(player) {
  let url = String(player.url || '')
  if (player.encrypt == '2') url = Buffer.from(url, 'base64').toString('binary')
  if (player.encrypt == '1' || player.encrypt == '2') url = unescapePercent(url)
  return url.trim()
}

/** 按地址后缀判定可下载的形态；站外解析页等其它形态返回空串 */
function detectFormat(url) {
  let pathname = ''
  try {
    pathname = new URL(url).pathname
  } catch {
    return ''
  }
  if (/\.m3u8$/i.test(pathname)) return 'm3u8'
  if (/\.mp4$/i.test(pathname)) return 'mp4'
  return ''
}

/** 解码 HTML 实体（&amp; &#xXX; 等） */
function decodeHtml(text) {
  const entities = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' '
  }
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&[a-z]+;/gi, (m) => entities[m.toLowerCase()] ?? m)
    .trim()
}

/** 标题：优先播放配置里的 vod_name，缺失时退回 <title>（形如「在线播放 - 标题 - 站名」） */
function extractTitle(html, player) {
  const name = String(player?.vod_data?.vod_name || '').trim()
  if (name) return name
  const title = decodeHtml(html.match(/<title>([^<]*)<\/title>/i)?.[1] || '')
  const part = title
    .split(/\s+[-|–—]\s+/)
    .map((s) => s.trim())
    .find((s) => s && s !== '在线播放')
  return part || 'kanav_video'
}

/**
 * 解析播放页：标题与下载源
 * 多集视频的标题带「第 N 集」，避免各集文件同名
 * @param {string} pageUrl 播放页地址（…/vod/play/id/{id}/sid/{sid}/nid/{nid}.html）
 */
async function getVideoInfo(pageUrl) {
  if (!pageUrl) return { success: false, error: '缺少页面地址' }
  try {
    const html = await fetchPlayPage(pageUrl)
    const player = extractPlayerData(html)
    if (!player) {
      return { success: false, error: '未找到播放配置（页面结构可能已变化）' }
    }

    const url = decodePlayUrl(player)
    const format = detectFormat(url)
    if (!format) {
      return { success: false, error: '该视频不是 m3u8 / mp4 直链（站外解析），暂不支持下载' }
    }

    const nid = Number(player.nid) || 1
    const isEpisode = nid > 1 || !!player.url_next || !!player.link_pre
    const baseTitle = extractTitle(html, player)
    const title = isEpisode ? `${baseTitle} 第${nid}集` : baseTitle

    return {
      success: true,
      pageUrl,
      title,
      videoId: String(player.id || ''),
      nid,
      sources: [{ label: format === 'm3u8' ? 'HLS' : 'MP4', url, format, quality: 0 }]
    }
  } catch (err) {
    console.error('[kanav] 解析视频信息失败:', err?.message)
    return { success: false, error: err?.message || '获取视频信息失败' }
  }
}

// ===== 下载执行 =====

let currentDownloader = null // HlsDownloader
let currentCancel = null // mp4 流式下载取消函数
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

/**
 * mp4 直链流式下载（Range 断点续传：已有部分文件时从断点追加，416 视为已完成）
 */
async function downloadMp4(url, savePath) {
  fs.mkdirSync(path.dirname(savePath), { recursive: true })

  let startByte = 0
  try {
    if (fs.existsSync(savePath)) startByte = fs.statSync(savePath).size
  } catch {
    /* ignore */
  }

  const reqHeaders = {}
  if (startByte > 0) reqHeaders['Range'] = `bytes=${startByte}-`

  const controller = new AbortController()
  currentCancel = () => controller.abort()

  const resp = await streamClient.get(url, {
    headers: reqHeaders,
    responseType: 'stream',
    timeout: 0,
    signal: controller.signal
  })

  // 已完整下载（Range 起点等于文件长度）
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
  // 进度事件节流：按 chunk 触发会以千次/秒穿越 contextBridge，批量任务下渲染进程会被拖垮
  let lastEmit = 0
  let percent = 0
  resp.data.on('data', (chunk) => {
    loaded += chunk.length
    const now = Date.now()
    if (now - lastEmit < 300) return
    lastEmit = now
    percent = total ? Math.min(100, Math.floor((loaded / total) * 100)) : 0
    notifyProgress({
      type: 'mp4_progress',
      loaded,
      total,
      percent
    })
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

/**
 * 下载视频：mp4 直链走流式下载，m3u8 走 HlsDownloader（分片并发 + ffmpeg 转封装）
 * @param {object} payload { videoUrl, format:'mp4'|'m3u8', quality, savePath }
 */
async function startDownload(payload) {
  const { videoUrl, format, quality, savePath } = payload || {}
  if (!videoUrl || !savePath) {
    return { success: false, error: '缺少必要参数（videoUrl / savePath）' }
  }

  try {
    if (format === 'mp4') {
      const outputPath = await downloadMp4(videoUrl, savePath)
      return { success: true, outputPath }
    }

    // 媒体请求不带 Referer（CDN 只放行空 Referer 和站点自身的 Referer）
    currentDownloader = new HlsDownloader(videoUrl, {}, {
      concurrency: 8,
      timeout: 60000,
      tempDirPrefix: 'kanav_',
      client: streamClient
    })
    const result = await currentDownloader.download(quality || 'best', savePath, notifyProgress)
    return { success: true, ...result }
  } catch (err) {
    console.error('[kanav] 下载失败:', err?.message)
    return { success: false, error: err?.message || '下载失败' }
  } finally {
    currentDownloader = null
    currentCancel = null
  }
}

export default {
  getVideoInfo,
  startDownload,
  cancelDownload: async () => {
    if (currentCancel) {
      currentCancel()
      return { success: true }
    }
    if (currentDownloader) {
      currentDownloader.cancel()
      return { success: true }
    }
    return { success: false, message: '没有正在进行的下载' }
  },
  onProgress: (callback) => {
    progressListeners.add(callback)
    return () => progressListeners.delete(callback)
  }
}
