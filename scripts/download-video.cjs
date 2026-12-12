#!/usr/bin/env node
/**
 * 视频下载脚本（纯 Node 运行，只依赖内置模块）：传入地址，把视频存到本地
 *
 * - HLS（.m3u8）：解析播放列表（主列表自动选码率最高的变体），并发下载分片后合并；
 *   支持 AES-128 加密、fMP4 分片（#EXT-X-MAP）。分片落在 <输出文件>.parts/，
 *   中断后用同一命令重跑即可续传
 * - 直链（.mp4 / .ts 等）：流式下载，支持断点续传（.part）
 * - 合并出的 ts 在有 ffmpeg（≥ 5.1）时无损转封装成 mp4，没有则保留 ts
 * - 请求默认走本机代理 http://127.0.0.1:7890（https 目标经 CONNECT 隧道）
 *
 * 用法:
 *   node scripts/download-video.cjs <地址> [选项]
 *
 * 选项:
 *   -o, --output <路径>    输出文件；给已存在的目录（或以 / 结尾）则存进该目录，文件名按地址取。
 *                          缺省按地址取名，存到当前目录
 *   -p, --proxy <url>      HTTP 代理；默认 http://127.0.0.1:7890，直连写 -p direct
 *   -c, --concurrency <n>  HLS 分片并发数，默认 8
 *   -H, --header <K: V>    追加请求头，可重复（防盗链时用来带 Referer / Cookie）
 *   --ffmpeg <路径>        ffmpeg 路径，默认取环境变量 FFMPEG 或 PATH 里的 ffmpeg
 *   --no-remux             不转封装，HLS 结果保留 ts
 *   -h, --help             显示本说明
 *
 * 示例:
 *   node scripts/download-video.cjs https://example.com/v/abc/index.m3u8
 *   node scripts/download-video.cjs https://example.com/v/abc/index.m3u8 -o D:/视频 -c 16
 *   node scripts/download-video.cjs https://example.com/abc.mp4 -p direct
 */

const fs = require('fs')
const http = require('http')
const https = require('https')
const net = require('net')
const path = require('path')
const readline = require('readline')
const tls = require('tls')
const { createDecipheriv } = require('crypto')
const { spawn, spawnSync } = require('child_process')
const { parseArgs } = require('util')
const { once } = require('events')
const { pipeline, Transform } = require('stream')
const { setTimeout: sleep } = require('timers/promises')
const { urlToHttpOptions } = require('url')

const DEFAULT_PROXY = 'http://127.0.0.1:7890'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
const REQUEST_TIMEOUT = 30 * 1000
const RETRIES = 5
const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
// 网络抖动类的错误码（连接被重置 / 超时 / 代理不通等），这些才值得重试
const RETRYABLE_CODES =
  /^(ECONN|ETIMEDOUT|EPIPE|EAI_AGAIN|EHOST|ENET|ENOTFOUND|ERR_STREAM_PREMATURE_CLOSE|ERR_SOCKET|ERR_TLS|HPE_)/
// 播放列表文件名里这些通用词不适合当片名，换成上一级目录名
const GENERIC_NAMES = new Set([
  'index',
  'master',
  'playlist',
  'main',
  'video',
  'hls',
  'output',
  'play',
  'stream'
])
// 地址里没带扩展名时按 Content-Type 补
const EXT_BY_TYPE = {
  'video/mp2t': '.ts',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/x-flv': '.flv',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a'
}
const USAGE = `用法: node scripts/download-video.cjs <地址> [选项]

选项:
  -o, --output <路径>    输出文件；给已存在的目录（或以 / 结尾）则存进该目录，
                        文件名按地址取。缺省按地址取名，存到当前目录
  -p, --proxy <url>      HTTP 代理；默认 ${DEFAULT_PROXY}，直连写 -p direct
  -c, --concurrency <n>  HLS 分片并发数，默认 8
  -H, --header <K: V>    追加请求头，可重复（防盗链时用来带 Referer / Cookie）
  --ffmpeg <路径>        ffmpeg 路径，默认取环境变量 FFMPEG 或 PATH 里的 ffmpeg
  --no-remux             不转封装，HLS 结果保留 ts
  -h, --help             显示本说明`

/** 重试也没用的错误（4xx、格式不支持等） */
class FatalError extends Error {}

const retryableError = (message) => Object.assign(new Error(message), { retryable: true })

/** stream.pipeline 的数组写法：原生只认 (streams, callback)，这里包成 Promise */
const pipe = (streams) =>
  new Promise((resolve, reject) => pipeline(...streams, (err) => (err ? reject(err) : resolve())))

/** 写到文件的流出错时 pipeline 不等句柄关完就返回，Windows 上句柄没关文件既删不掉也盖不了，这里等它关上 */
const writeToFile = async (streams, file, flags = 'w') => {
  const out = fs.createWriteStream(file, { flags })
  try {
    await pipe([...streams, out])
  } finally {
    if (!out.closed) await once(out, 'close').catch(() => {})
  }
}

/** 删目录。Windows 上刚删掉的文件会短暂处于"待删除"，这时 rmdir 报 ENOTEMPTY，要重试 */
const removeDir = (target) =>
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })

/** 清理用的删除：删不掉也不该盖掉真正的失败原因 */
const removeQuietly = (target) => {
  try {
    removeDir(target)
  } catch {}
}

/** 一次运行的全局状态：代理 / 连接池 / 公共请求头、中断信号（Ctrl+C 或某片失败后停掉其它请求）、续传提示 */
const config = {
  signal: null,
  controller: null,
  proxy: null,
  agents: null,
  headers: {},
  resumeHint: null
}

// ------------------------------------------------------------------ 网络

/**
 * 经 HTTP 代理的 CONNECT 隧道连 https 目标的 Agent，隧道建好后交给请求复用（keep-alive）
 * Node 自带的 http/https 模块不认代理，这里自己实现
 */
class TunnelAgent extends https.Agent {
  constructor(proxy, maxSockets) {
    super({ keepAlive: true, maxSockets })
    this.proxy = proxy
  }

  createConnection({ host, port, servername }, done) {
    const target = `${host}:${port}`
    let response = ''
    const socket = net.connect(Number(this.proxy.port) || 80, this.proxy.hostname)
    const fail = (err) => {
      socket.destroy()
      done(err) // Agent 那头用 once 包了回调，重复调用无害
    }
    socket.setTimeout(REQUEST_TIMEOUT, () => fail(retryableError(`经代理连接 ${target} 超时`)))
    socket.on('error', fail)
    socket.once('connect', () => {
      const { username, password } = this.proxy
      const auth =
        username &&
        `Proxy-Authorization: Basic ${Buffer.from(
          `${decodeURIComponent(username)}:${decodeURIComponent(password)}`
        ).toString('base64')}\r\n`
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${auth || ''}\r\n`)
    })
    socket.on('data', function onProxyResponse(chunk) {
      response += chunk.toString('latin1')
      if (!response.includes('\r\n\r\n')) return
      socket.removeListener('data', onProxyResponse)
      const status = Number(response.split(' ')[1])
      if (status !== 200) return fail(new Error(`代理拒绝连接 ${target}：HTTP ${status}`))
      const secure = tls.connect({ host, port, servername, socket }, () => {
        secure.removeListener('error', fail)
        socket.setTimeout(0) // 之后交给请求自己的超时
        done(null, secure)
      })
      secure.on('error', fail)
    })
  }
}

/** 建连接池：直连用的 http / https，以及有代理时走 CONNECT 隧道的 https */
function createAgents(proxy, maxSockets) {
  const keepAlive = { keepAlive: true, maxSockets }
  return {
    http: new http.Agent(keepAlive),
    https: new https.Agent(keepAlive),
    tunnel: proxy ? new TunnelAgent(proxy, maxSockets) : null
  }
}

/** 发一次 GET，响应头一到就返回 res（正文留给调用方消费或 destroy） */
function send(target, headers) {
  const { proxy, agents, signal } = config
  const secure = target.protocol === 'https:'
  let options = { agent: secure ? agents.tunnel ?? agents.https : agents.http, headers, signal }
  if (proxy && !secure) {
    // http 目标不用隧道：把完整地址写在请求行里直接发给代理
    options = {
      ...urlToHttpOptions(target),
      agent: agents.http,
      headers: { Host: target.host, ...headers },
      hostname: proxy.hostname,
      port: Number(proxy.port) || 80,
      path: target.href,
      signal
    }
  }
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(target, options, resolve)
    req.on('error', reject)
    req.setTimeout(REQUEST_TIMEOUT, () =>
      req.destroy(retryableError(`等待 ${target.host} 响应超时`))
    )
    req.end()
  })
}

/** GET 并跟完跳转，返回 { res, url }；url 是跟完后的最终地址，相对路径的分片以它为基准 */
async function request(url, headers = {}) {
  const base = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    'Accept-Encoding': 'identity',
    ...config.headers,
    ...headers
  }
  let target = new URL(url)
  for (let redirects = 0; ; redirects++) {
    const res = await send(target, base)
    if (!REDIRECT_STATUSES.has(res.statusCode) || !res.headers.location) {
      return { res, url: target.href }
    }
    res.destroy()
    if (redirects >= MAX_REDIRECTS) throw new FatalError('跳转次数过多')
    target = new URL(res.headers.location, target)
  }
}

function httpError(res, url) {
  const error = new Error(`HTTP ${res.statusCode} ${res.statusMessage}：${url}`)
  error.retryable = res.statusCode >= 500 || res.statusCode === 408 || res.statusCode === 429
  return error
}

function isRetryable(err) {
  if (config.signal.aborted || err instanceof FatalError) return false
  return (
    err.retryable ??
    (RETRYABLE_CODES.test(err.code ?? '') || /socket hang up|aborted/i.test(err.message))
  )
}

/** 失败重试：网络错误、超时、5xx/429 最多试 RETRIES 次，间隔从 300ms 起翻倍 */
async function withRetry(task) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task()
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRIES) throw err
      await sleep(300 * 2 ** (attempt - 1))
    }
  }
}

async function readAll(res) {
  const chunks = []
  for await (const chunk of res) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** 取小文件（播放列表、密钥）整体读出 */
async function fetchBuffer(url) {
  return withRetry(async () => {
    const { res } = await request(url)
    if (res.statusCode !== 200) {
      res.destroy()
      throw httpError(res, url)
    }
    return readAll(res)
  })
}

/**
 * AES-CBC 解密后去掉末尾的 PKCS7 填充。ts 分片长度是 188 的倍数、不一定是 16 的倍数，
 * 解出来尾上会多出填充字节，不扣掉的话拼接后下一个分片就错位了。末 16 字节先扣住，流结束再判断
 */
function createUnpadStream() {
  let pending = Buffer.alloc(0)
  return new Transform({
    transform(chunk, encoding, callback) {
      const data = pending.length ? Buffer.concat([pending, chunk]) : chunk
      const cut = Math.max(data.length - 16, 0)
      pending = data.subarray(cut)
      if (cut) this.push(data.subarray(0, cut))
      callback()
    },
    flush(callback) {
      const pad = pending.at(-1)
      const padded =
        pad >= 1 && pad <= pending.length && pending.subarray(-pad).every((byte) => byte === pad)
      const keep = pending.length - (padded ? pad : 0)
      if (keep) this.push(pending.subarray(0, keep))
      callback()
    }
  })
}

// ------------------------------------------------------------------ HLS 播放列表

/** 解析 #EXT-X-...:A=1,B="x" 形式的属性列表 */
function parseAttributes(source) {
  const attrs = {}
  for (const [, name, quoted, plain] of source.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) {
    attrs[name] = quoted ?? plain
  }
  return attrs
}

function playlistLines(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
  if (lines[0] !== '#EXTM3U') {
    throw new FatalError('返回内容不是 m3u8 播放列表（链接可能已失效，或需要 Referer / Cookie）')
  }
  return lines
}

/** 把播放列表的一行拆成 { tag, value }：'#EXTINF:2.0,' → { tag: 'EXTINF', value: '2.0,' }；分片地址行 tag 为 undefined */
function parseLine(line) {
  const [, tag, value] = line.match(/^#([A-Z0-9-]+):?(.*)$/) || []
  return { tag, value }
}

/** 主列表（多码率）返回 { streams, medias }；不是主列表返回 null */
function parseMaster(text, baseUrl) {
  const lines = playlistLines(text)
  const streams = []
  const medias = []
  lines.forEach((line, index) => {
    const { tag, value } = parseLine(line)
    if (tag === 'EXT-X-STREAM-INF') {
      const attrs = parseAttributes(value)
      const uri = lines[index + 1]
      if (uri && !uri.startsWith('#') && attrs['I-FRAME-ONLY'] !== 'YES') {
        streams.push({
          attrs,
          url: new URL(uri, baseUrl).href,
          bandwidth: Number(attrs['AVERAGE-BANDWIDTH'] || attrs.BANDWIDTH) || 0
        })
      }
    } else if (tag === 'EXT-X-MEDIA') {
      medias.push(parseAttributes(value))
    }
  })
  return streams.length ? { streams, medias } : null
}

function parseKey(attrs, baseUrl) {
  if (attrs.METHOD !== 'AES-128' || (attrs.KEYFORMAT && attrs.KEYFORMAT !== 'identity')) {
    throw new FatalError(`不支持的加密方式：METHOD=${attrs.METHOD} KEYFORMAT=${attrs.KEYFORMAT}`)
  }
  const iv = attrs.IV ? Buffer.from(attrs.IV.replace(/^0x/i, ''), 'hex') : null
  if (attrs.IV && iv.length !== 16) throw new FatalError(`IV 无效：${attrs.IV}`)
  return { url: new URL(attrs.URI, baseUrl).href, iv }
}

/** 没写 IV 时按规范用分片的媒体序号（128 位大端） */
function sequenceIv(sequence) {
  const iv = Buffer.alloc(16)
  iv.writeBigUInt64BE(BigInt(sequence), 8)
  return iv
}

/** 媒体列表 → 分片表：每片记下当时的密钥和 init 段 */
function parseMedia(text, baseUrl) {
  const lines = playlistLines(text)
  let key = null
  let map = null
  let duration = 0
  let sequence = 0
  const segments = []
  for (const line of lines) {
    const { tag, value } = parseLine(line)
    if (tag === 'EXT-X-KEY') {
      const attrs = parseAttributes(value)
      key = attrs.METHOD === 'NONE' ? null : parseKey(attrs, baseUrl)
    } else if (tag === 'EXT-X-MAP') {
      map = new URL(parseAttributes(value).URI, baseUrl).href
    } else if (tag === 'EXT-X-MEDIA-SEQUENCE') {
      sequence = Number(value) || 0
    } else if (tag === 'EXTINF') {
      duration = Number.parseFloat(value) || 0
    } else if (tag === 'EXT-X-BYTERANGE') {
      throw new FatalError('不支持按字节区间切分分片的播放列表（EXT-X-BYTERANGE）')
    } else if (!tag && line) {
      segments.push({
        url: new URL(line, baseUrl).href,
        duration,
        map,
        key,
        sequence: sequence + segments.length
      })
      duration = 0
    }
  }
  if (!segments.length) throw new FatalError('播放列表里没有分片')
  return {
    segments,
    duration: segments.reduce((sum, segment) => sum + segment.duration, 0),
    vod: lines.includes('#EXT-X-ENDLIST'),
    fmp4: segments.some((segment) => segment.map)
  }
}

/** 多码率里选码率最高的；顺带看它的音轨是不是独立的（EXT-X-MEDIA 里另给了地址） */
function pickVariant({ streams, medias }) {
  const best = streams.reduce((a, b) => (b.bandwidth > a.bandwidth ? b : a))
  const externalAudio = medias.some(
    (media) => media.TYPE === 'AUDIO' && media['GROUP-ID'] === best.attrs.AUDIO && media.URI
  )
  return { best, externalAudio }
}

// ------------------------------------------------------------------ 下载

/** 下一个分片到分片目录：先写 .tmp 再改名，半截文件不会被当成下完的；加密的边下边解 */
async function downloadPart(dir, part, onChunk) {
  const file = path.join(dir, part.file)
  await withRetry(async () => {
    const { res } = await request(part.url)
    if (res.statusCode !== 200) {
      res.destroy()
      throw httpError(res, part.url)
    }
    // 明文 ts 分片头一个字节必须是同步字节 0x47，否则多半是被防盗链/过期令牌拦下的页面
    let checked = Boolean(part.decrypt) || path.extname(part.file) !== '.ts'
    let notTs = false
    res.on('data', (chunk) => {
      onChunk(chunk.length)
      if (!checked) {
        checked = true
        notTs = Boolean(chunk.length) && chunk[0] !== 0x47
        if (notTs) res.destroy()
      }
    })
    const steps = [res]
    if (part.decrypt) {
      const decipher = createDecipheriv('aes-128-cbc', part.decrypt.key, part.decrypt.iv)
      decipher.setAutoPadding(false)
      steps.push(decipher, createUnpadStream())
    }
    // 同步字节不对时连接是自己掐断的：pipeline 报的是"连接中断"；响应本来就短的话数据已经收全、
    // 根本不报错。两种情况都要按"不是 ts"报
    const notTsError = () => new FatalError(`分片内容不是 ts（可能被防盗链拦截）：${part.url}`)
    try {
      await writeToFile(steps, `${file}.tmp`)
    } catch (err) {
      throw notTs ? notTsError() : err
    }
    if (notTs) throw notTsError()
    fs.renameSync(`${file}.tmp`, file)
  })
}

/** 按顺序把分片追加成一个文件（1MB 缓冲，避免小分片逐个开写） */
async function concat(dir, names, target) {
  const out = await fs.promises.open(target, 'w')
  const buffer = Buffer.allocUnsafe(1 << 20)
  try {
    for (const name of names) {
      const input = await fs.promises.open(path.join(dir, name), 'r')
      try {
        let position = 0
        for (;;) {
          const { bytesRead } = await input.read(buffer, 0, buffer.length, position)
          if (!bytesRead) break
          position += bytesRead
          for (let offset = 0; offset < bytesRead; ) {
            const { bytesWritten } = await out.write(buffer, offset, bytesRead - offset, null)
            offset += bytesWritten
          }
        }
      } finally {
        await input.close()
      }
    }
  } finally {
    await out.close()
  }
}

/** ffmpeg 无损转封装：ts → mp4（-c copy 不重新编码） */
function remux(source, target, ffmpeg) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-c', 'copy', target],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
    )
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) return resolve()
      reject(new Error(stderr.trim().split('\n')[0]))
    })
  })
}

async function downloadHls(url, options) {
  const source = url // 片名按传入的地址取，不跟着主列表里的变体地址走
  // 主列表（多码率）逐层往下取码率最高的变体
  let text = (await fetchBuffer(url)).toString('utf8')
  for (let depth = 0; ; depth++) {
    const master = parseMaster(text, url)
    if (!master) break
    if (depth >= 5) throw new FatalError('播放列表嵌套过深')
    const { best, externalAudio } = pickVariant(master)
    console.log(
      `码率最高的变体：${best.attrs.RESOLUTION || '未知分辨率'}，${Math.round(best.bandwidth / 1000)} kbps`
    )
    if (externalAudio)
      console.log('提示：这个变体的音轨是独立的，本脚本不合并独立音轨，成片可能没有声音')
    text = (await fetchBuffer(best.url)).toString('utf8')
    url = best.url
  }
  const media = parseMedia(text, url)

  // fMP4 分片拼起来就是 mp4；ts 分片有 ffmpeg 才转成 mp4，否则保留 ts
  const remuxable = Boolean(options.ffmpeg) && !options.noRemux
  const container = media.fmp4 || remuxable ? '.mp4' : '.ts'
  let output = dropExtension(resolveOutput(options.output, source, true).file) + container
  ensureParentDir(output)

  const encrypted = media.segments.some((segment) => segment.key)
  console.log(
    `播放列表：${media.segments.length} 个分片，时长 ${formatDuration(media.duration)}` +
      (encrypted ? '，AES-128 加密' : '')
  )
  if (!media.vod) console.log('提示：播放列表没有 ENDLIST（可能是直播流），只下载列表里现有的分片')
  if (!media.fmp4 && !remuxable) {
    console.log(
      options.noRemux ? '结果保留为 ts' : '没找到 ffmpeg（可用 --ffmpeg 指定路径），结果保留为 ts'
    )
  }

  // 分片落在输出文件旁边的 .parts 目录里；目录里是别的地址的残留就清掉，避免拼错
  const partsDir = `${output}.parts`
  const planFile = path.join(partsDir, 'plan.json')
  const plan = JSON.stringify({ url, segments: media.segments.map((segment) => segment.url) })
  if (fs.existsSync(partsDir) && readText(planFile) !== plan) {
    removeDir(partsDir)
  }
  fs.mkdirSync(partsDir, { recursive: true })
  fs.writeFileSync(planFile, plan)
  // .tmp 是下到一半的半截文件，不算"已下好"
  const leftParts = () =>
    listDir(partsDir).some((name) => name !== 'plan.json' && !name.endsWith('.tmp'))
  config.resumeHint = () => (leftParts() ? `已下好的分片在 ${partsDir}，重跑同一命令可续传` : '')

  // 密钥很小，直接读进内存；init 段（fMP4）按地址去重后也要落盘参与拼接
  const keys = new Map()
  const maps = new Map()
  const parts = []
  for (const segment of media.segments) {
    if (segment.key && !keys.has(segment.key.url)) {
      const key = await fetchBuffer(segment.key.url)
      if (key.length !== 16) {
        throw new FatalError(`AES-128 密钥长度不对（${key.length} 字节）：${segment.key.url}`)
      }
      keys.set(segment.key.url, key)
    }
    if (segment.map && !maps.has(segment.map)) {
      const file = `init-${maps.size}.mp4`
      maps.set(segment.map, file)
      parts.push({ url: segment.map, file })
    }
  }
  const sequence = []
  let lastMap = null // init 段只在换了一份的时候才拼进去
  media.segments.forEach((segment, index) => {
    const file = `${String(index).padStart(5, '0')}${media.fmp4 ? '.m4s' : '.ts'}`
    parts.push({
      url: segment.url,
      file,
      decrypt: segment.key && {
        key: keys.get(segment.key.url),
        iv: segment.key.iv || sequenceIv(segment.sequence)
      }
    })
    if (segment.map && lastMap !== segment.map) {
      lastMap = segment.map
      sequence.push(maps.get(segment.map))
    }
    sequence.push(file)
  })

  // 并发下载；有一片失败就停掉其它请求，但已下好的分片留着
  const started = Date.now()
  const skipped = parts.filter((part) => fs.existsSync(path.join(partsDir, part.file))).length
  if (skipped) console.log(`续传：已有 ${skipped} 个分片`)
  let next = 0
  let finished = skipped
  let received = 0
  let failure = null
  const report = createProgress(
    () =>
      `分片 ${finished}/${parts.length}  ${formatSize(received)}  ` +
      `${formatSize((received / Math.max(Date.now() - started, 1)) * 1000)}/s`
  )
  const worker = async () => {
    while (!failure && next < parts.length) {
      const part = parts[next++]
      if (fs.existsSync(path.join(partsDir, part.file))) continue
      try {
        await downloadPart(partsDir, part, (size) => {
          received += size
          report.tick()
        })
        finished++
        report.tick()
      } catch (err) {
        failure ??= err // 后到的都是被 abort 连带的，只认第一片真正的失败原因
        config.controller.abort()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, parts.length) }, worker))
  report.end()
  if (failure) {
    // 一片都没下成就不必留目录
    if (!leftParts()) removeQuietly(partsDir)
    throw failure
  }

  const merged = path.join(partsDir, 'merged.bin') // 不带扩展名，让 ffmpeg 按内容识别
  await concat(partsDir, sequence, merged)
  if (remuxable && !media.fmp4) {
    try {
      await remux(merged, output, options.ffmpeg)
      fs.rmSync(merged)
    } catch (err) {
      console.log(`ffmpeg 转封装失败（${err.message}），结果保留为 ts`)
      fs.rmSync(output, { force: true })
      output = dropExtension(output) + '.ts'
    }
  }
  if (fs.existsSync(merged)) fs.renameSync(merged, output)
  removeQuietly(partsDir) // 视频已经落盘，清不掉目录也不算失败
  if (fs.existsSync(partsDir)) console.log(`提示：分片目录没删掉，可手动删除：${partsDir}`)
  config.resumeHint = null
  console.log(`已完成：${output}（${formatSize(fs.statSync(output).size)}）`)
}

/** 直链：流式写到 .part，下完改名；断线或 Ctrl+C 后重跑，从 .part 的末尾接着下 */
async function downloadDirect(url, options) {
  // 地址里没带视频扩展名时，等看到 Content-Type 再定输出文件名；.part 用去掉扩展名的主干
  const { file: target, explicit } = resolveOutput(options.output, url, false)
  const part = `${dropExtension(target)}.part`
  const started = Date.now()
  let received = 0
  let total
  const report = createProgress(() => {
    const speed = formatSize((received / Math.max(Date.now() - started, 1)) * 1000)
    return `下载中  ${formatSize(received)}/${total ? formatSize(total) : '?'}  ${speed}/s`
  })
  config.resumeHint = () =>
    fs.existsSync(part) ? `已下载的部分在 ${part}，重跑同一命令可续传` : ''

  for (let attempt = 1; ; attempt++) {
    let resume = fs.existsSync(part) ? fs.statSync(part).size : 0
    try {
      const { res } = await request(url, resume ? { Range: `bytes=${resume}-` } : {})
      if (res.statusCode === 416 && resume) {
        // 本地 .part 比远端文件还长（远端文件换了）：作废重下
        res.destroy()
        fs.rmSync(part, { force: true })
        throw retryableError('本地 .part 与远端文件对不上，重新下载')
      }
      if (res.statusCode === 200) {
        resume = 0 // 服务端不理 Range，从头来
      } else if (res.statusCode === 206) {
        // 续传的起点必须对得上
        const start = Number(/bytes (\d+)-/.exec(res.headers['content-range'] || '')?.[1])
        if (start !== resume) {
          res.destroy()
          fs.rmSync(part, { force: true })
          throw retryableError('本地 .part 与远端文件对不上，重新下载')
        }
      } else {
        res.destroy()
        throw httpError(res, url)
      }
      const type = String(res.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase()
      if (!resume && /text\/html|application\/xhtml/.test(type)) {
        res.destroy()
        throw new FatalError(
          '链接返回的是网页而不是视频（可能已失效，或需要登录 / 防盗链），请用 -H 带上 Referer / Cookie 再试'
        )
      }
      if (type.includes('mpegurl')) {
        res.destroy() // 扩展名不是 m3u8 但内容是
        return downloadHls(url, options)
      }
      // -o 指定的文件名带了扩展名就原样用；按地址取的名只认视频扩展名，其余按 Content-Type 补
      const named = explicit ? Boolean(path.extname(target)) : MEDIA_EXTENSION.test(target)
      const output = named ? target : `${target}${EXT_BY_TYPE[type] || '.mp4'}`
      ensureParentDir(output)
      const length = Number(res.headers['content-length'])
      total = Number.isFinite(length) ? resume + length : undefined
      res.on('data', (chunk) => {
        received += chunk.length
        report.tick()
      })
      await writeToFile([res], part, resume ? 'a' : 'w')
      if (total && fs.statSync(part).size !== total) throw retryableError('连接中断，文件不完整')
      fs.renameSync(part, output)
      report.end()
      config.resumeHint = null
      console.log(`已完成：${output}（${formatSize(fs.statSync(output).size)}）`)
      return
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRIES) {
        report.end()
        throw err
      }
      await sleep(300 * 2 ** (attempt - 1))
    }
  }
}

// ------------------------------------------------------------------ 命令行

/** 终端里的单行进度（输出被重定向时什么都不画），最多每 100ms 刷一次 */
function createProgress(render) {
  const enabled = process.stdout.isTTY
  let last = 0
  return {
    tick() {
      const now = Date.now()
      if (!enabled || now - last < 100) return
      last = now
      readline.cursorTo(process.stdout, 0)
      process.stdout.write(`${render()}  `)
    },
    end() {
      if (enabled) readline.clearLine(process.stdout, 0)
    }
  }
}

function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  return `${bytes.toFixed(unit && bytes < 100 ? 1 : 0)} ${units[unit]}`
}

function formatDuration(seconds) {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${m}:${s}` : `${m}:${s}`
}

/** 视频文件扩展名：地址里带的是这些就原样用；别的或没带，按 Content-Type / 容器补 */
const MEDIA_EXTENSION =
  /\.(mp4|m4v|mkv|webm|mov|avi|flv|ts|m2ts|mts|mpg|mpeg|wmv|rmvb|rm|vob|3gp|m4s|mp3|m4a|aac|flac|wav|ogg|opus)$/i

const dropExtension = (file) => file.replace(MEDIA_EXTENSION, '')

const safeDecode = (text) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** 去掉 Windows 文件名里的非法字符 */
function sanitize(name) {
  return (
    name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/[. ]+$/, '')
      .trim() || 'video'
  )
}

/** 按地址取名：取最后一段；播放列表的 index / master / playlist 这类通用名换成上一级目录名 */
function inferName(url, isPlaylist) {
  const { pathname, hostname } = new URL(url)
  const segments = pathname.split('/').filter(Boolean)
  let name = segments.at(-1) || hostname
  if (isPlaylist) {
    name = name.replace(/\.[^.]*$/, '')
    // 上一级目录（作品 id 之类）比主机名更像片名；根路径下没有上一级，通用名凑合用
    if (GENERIC_NAMES.has(name.toLowerCase()) && segments.at(-2)) name = segments.at(-2)
  }
  return sanitize(safeDecode(name))
}

/**
 * 定输出文件：-o 给的是文件就用这个路径（explicit）；给的是目录（已存在，或以 / 结尾）或者没给 -o，
 * 就按地址取名放进该目录 / 当前目录。扩展名由调用方按容器补
 */
function resolveOutput(output, url, isPlaylist) {
  if (!output) return { file: path.resolve(inferName(url, isPlaylist)), explicit: false }
  const isDirectory =
    /[\\/]$/.test(output) || (fs.existsSync(output) && fs.statSync(output).isDirectory())
  if (!isDirectory) return { file: path.resolve(output), explicit: true }
  return { file: path.join(path.resolve(output), inferName(url, isPlaylist)), explicit: false }
}

const ensureParentDir = (file) => fs.mkdirSync(path.dirname(file), { recursive: true })

/** 列目录；目录不存在（比如刚被清掉）当作空的 */
function listDir(dir) {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** -p direct / none 表示直连；没写协议的按 http 代理处理 */
function parseProxy(value) {
  if (/^(direct|none|off)?$/i.test(value)) return null
  const proxy = new URL(value.includes('://') ? value : `http://${value}`)
  if (proxy.protocol !== 'http:') throw new FatalError(`只支持 HTTP 代理：${value}`)
  return proxy
}

/** 找得到可用的 ffmpeg 就返回它的路径，找不到返回 null */
function findFfmpeg(custom) {
  const file = custom || process.env.FFMPEG || 'ffmpeg'
  const { error, status } = spawnSync(file, ['-version'], { stdio: 'ignore', windowsHide: true })
  return error || status !== 0 ? null : file
}

function parseCli(argv) {
  let parsed
  try {
    parsed = parseArgs({
      argv,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        proxy: { type: 'string', short: 'p' },
        concurrency: { type: 'string', short: 'c' },
        header: { type: 'string', short: 'H', multiple: true },
        ffmpeg: { type: 'string' },
        'no-remux': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' }
      }
    })
  } catch (err) {
    throw new FatalError(`${err.message}\n\n${USAGE}`)
  }
  const { values, positionals } = parsed
  const fail = (message) => {
    throw new FatalError(`${message}\n\n${USAGE}`)
  }
  if (!positionals.length) fail('缺少地址')
  if (positionals.length > 1) fail('只接受一个地址')
  const concurrency = Number(values.concurrency ?? 8)
  if (!Number.isInteger(concurrency) || concurrency < 1) fail('-c 并发数需要是正整数')
  const headers = {}
  for (const header of values.header || []) {
    const index = header.indexOf(':')
    if (index < 1) fail(`-H 的格式应为 'Key: Value'：${header}`)
    headers[header.slice(0, index).trim()] = header.slice(index + 1).trim()
  }
  return {
    url: positionals[0],
    output: values.output,
    proxy: parseProxy(values.proxy ?? DEFAULT_PROXY),
    concurrency,
    headers,
    ffmpeg: findFfmpeg(values.ffmpeg),
    noRemux: values['no-remux']
  }
}

async function main(argv) {
  const options = parseCli(argv)
  let url
  try {
    url = new URL(options.url)
  } catch {
    throw new FatalError(`地址无效：${options.url}`)
  }
  if (!/^https?:$/.test(url.protocol)) throw new FatalError('地址需要以 http:// 或 https:// 开头')
  Object.assign(config, {
    proxy: options.proxy,
    headers: options.headers,
    agents: createAgents(options.proxy, options.concurrency)
  })
  if (/\.mpd$/i.test(url.pathname)) throw new FatalError('暂不支持 DASH（.mpd）地址')
  if (/\.m3u8?$/i.test(url.pathname)) await downloadHls(url.href, options)
  else await downloadDirect(url.href, options)
}

async function run() {
  const argv = process.argv.slice(2)
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) return console.log(USAGE)

  const controller = new AbortController()
  Object.assign(config, { controller, signal: controller.signal })
  let interrupted = false // 区分 Ctrl+C 和"某片失败后主动停掉其它请求"，两者都走 abort
  process.once('SIGINT', () => {
    interrupted = true
    controller.abort()
  })

  try {
    await main(argv)
  } catch (err) {
    const hint = config.resumeHint?.() || ''
    if (interrupted) {
      console.log(`\n已中断。${hint}`)
      process.exitCode = 130
    } else {
      console.error(`\n下载失败：${err.message}${hint ? `\n${hint}` : ''}`)
      if (config.proxy && /ECONNREFUSED/.test(err.message)) {
        console.error(`代理 ${config.proxy.origin} 连不上：代理没开的话加 -p direct 直连`)
      }
      process.exitCode = 1
    }
  } finally {
    controller.abort() // 关掉 keep-alive 连接，否则进程要等它们超时才退出
    for (const agent of Object.values(config.agents || {})) agent?.destroy()
  }
}

run()
