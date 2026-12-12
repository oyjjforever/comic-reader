/**
 * WordPress 图集站插件（xiuren / nudecosplay / cosplaytele）：列表、搜索、详情与图片下载
 * 三个站点是同一套模板换配置，逻辑移植自 Hentai-Park 的 assets/sources/{xiuren,nudecosplay,cosplaytele}.js
 * - 列表/搜索/详情走 WP REST API v2（/wp-json/wp/v2/posts，带 _embed 一次拿齐分类/标签/特色图）
 * - 图集的图片不在单独接口里：直接取正文 content.rendered 里的 <img>（正文就是全部图片）
 * - 热门类入口不是 API：抓对应 HTML 页取文章 slug，再按 slug 批量回查 REST
 * - 无登录、无签名、无加密
 * - xiuren 的图片 CDN 只放行空 Referer 与站点自身：渲染进程直接 <img> 会 403，封面与在线看图经 getImage 取回
 */
import Api from './api.js'
import fs from 'fs'
import path from 'path'

const PAGE_SIZE = 20

const SITES = {
  xiuren: {
    key: 'xiuren',
    domain: 'xiuren.biz',
    home: 'https://xiuren.biz',
    ero: 0,
    nude: 0,
    categories: [],
    excludeCategories: [],
    excludeTags: [],
    // AI 作品的分类/标签（「屏蔽 AI」默认开启）
    aiCategories: [1558],
    aiTags: [1559, 1560],
    popular: '/most_popular/',
    popularSelector: '.jeg_main_content article .jeg_post_title a[href]',
    month: '/popular-this-month/',
    week: '/popular-this-week/',
    titleNoise: '',
    imageProxy: true
  },
  nudecosplay: {
    key: 'nudecosplay',
    domain: 'nudecosplay.biz',
    home: 'https://nudecosplay.biz',
    // 分级：ero = 非裸露分类，nude = 裸露分类（文章必须命中其一）
    ero: 1790,
    nude: 1794,
    categories: [],
    excludeCategories: [],
    excludeTags: [],
    aiCategories: [3373],
    aiTags: [],
    popular: '/most-popular/',
    popularSelector: '.jeg_main_content article .jeg_post_title a[href]',
    month: '/popular-this-month/',
    week: '/popular-this-week/',
    titleNoise: '\\s*/nudecosplay\\.biz/\\s*$',
    imageProxy: false
  },
  cosplaytele: {
    key: 'cosplaytele',
    domain: 'cosplaytele.com',
    home: 'https://cosplaytele.com',
    ero: 194,
    nude: 193,
    categories: [],
    excludeCategories: [],
    excludeTags: [],
    aiCategories: [589],
    aiTags: [],
    // 热门入口在首页的 Popular Cosplay 滑块里（标题 h3 的父级的下一个兄弟节点）
    popular: '/',
    popularSlider: true,
    month: '',
    week: '',
    titleNoise: '',
    imageProxy: false
  }
}

const api = new Api({
  proxyMode: 'Custom',
  proxyHost: '127.0.0.1',
  proxyPort: '7890'
})

/** 取回一张图片的二进制（带站点 Referer） */
async function getImage(c, url) {
  if (!imageAllowed(url)) throw new Error('图片地址无效')
  return api.get({
    url,
    responseType: 'arraybuffer',
    headers: { Referer: c.home + '/' },
    timeout: 60000
  })
}

const postCache = new Map()
const popularCache = new Map()
const categoryCache = new Map()

function config(site) {
  const c = SITES[site]
  if (!c) throw new Error(`未知图集站点：${site}`)
  return c
}

/** 是否站点自身（或子域）的 HTTPS 地址 */
function hostAllowed(url, domain) {
  try {
    const u = new URL(url)
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      (!u.port || u.port === '443') &&
      (u.hostname === domain || u.hostname.endsWith('.' + domain))
    )
  } catch {
    return false
  }
}

/** 图片可能迁到独立 CDN，只要求是公网 HTTPS 地址 */
function imageAllowed(url) {
  try {
    const u = new URL(String(url || '').trim())
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443')
  } catch {
    return false
  }
}

/** 图集编号：数字 ID 或文章 slug */
function idValue(value) {
  let decoded
  try {
    decoded = decodeURIComponent(String(value))
  } catch {
    throw new Error('图集编号无效')
  }
  if (!/^[\p{L}\p{N}_-]{1,240}$/u.test(decoded)) throw new Error('图集编号无效')
  return decoded
}

/** WP REST API v2 根路径 */
function rest(c) {
  return c.home + '/wp-json/wp/v2'
}

function pageNumber(value) {
  return Math.max(1, Math.floor(Number(value) || 1))
}

/** 去 HTML 标签并还原实体 */
function text(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html')
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
}

function title(c, post) {
  const raw = text(post.title && post.title.rendered)
  return c.titleNoise ? raw.replace(new RegExp(c.titleNoise, 'i'), '').trim() : raw
}

function terms(post, taxonomy) {
  return ((post._embedded && post._embedded['wp:term']) || [])
    .flat()
    .filter((t) => t && t.taxonomy === taxonomy && Number.isInteger(t.id))
}

function numberFilter(value) {
  if (value === undefined || value === null || value === '') return ''
  if (!/^[1-9]\d{0,9}$/.test(String(value))) throw new Error('图片筛选参数无效')
  return String(value)
}

/** 被排除的分类/标签（配置的排除项 + 屏蔽 AI 时追加 AI 分类/标签） */
function excludes(c, filters = {}) {
  const blockAI = filters.blockAI !== false
  return {
    categories: [...c.excludeCategories, ...(blockAI ? c.aiCategories : [])],
    tags: [...c.excludeTags, ...(blockAI ? c.aiTags : [])]
  }
}

/** 文章是否通过筛选规则 */
function allowed(c, post, filters = {}) {
  if (!post || !Number.isSafeInteger(post.id) || post.id < 1) return false
  const categories = post.categories || []
  const tags = post.tags || []
  const blocked = excludes(c, filters)
  if (categories.some((x) => blocked.categories.includes(x))) return false
  if (tags.some((x) => blocked.tags.includes(x))) return false
  if (c.categories.length && !c.categories.some((x) => categories.includes(x))) return false
  if (c.ero && !categories.includes(c.ero) && !categories.includes(c.nude)) return false
  // 分级筛选只对配置了分级分类的站点生效
  if (c.ero && filters.rating === 'ero' && (!categories.includes(c.ero) || categories.includes(c.nude)))
    return false
  if (c.ero && filters.rating === 'nude' && !categories.includes(c.nude)) return false
  if (filters.category && !categories.includes(Number(filters.category))) return false
  if (filters.tag && !tags.includes(Number(filters.tag))) return false
  return true
}

/** REST 查询参数：选中的分类/标签，否则站点分类白名单或分级分类；再带上排除项 */
function filtersFor(c, filters = {}) {
  const blocked = excludes(c, filters)
  const categories = [...c.categories]
  const params = {}
  if (c.ero) {
    const rating = filters.rating || 'all'
    if (!['all', 'ero', 'nude'].includes(rating)) throw new Error('图片筛选参数无效')
    if (rating === 'ero') categories.push(c.ero)
    else if (rating === 'nude') categories.push(c.nude)
    else categories.push(c.ero, c.nude)
    if (rating === 'ero') blocked.categories.push(c.nude)
  }
  const category = numberFilter(filters.category)
  const tag = numberFilter(filters.tag)
  if (category) params.categories = category
  else if (categories.length) params.categories = categories.join(',')
  if (tag) params.tags = tag
  if (blocked.categories.length) params.categories_exclude = blocked.categories.join(',')
  if (blocked.tags.length) params.tags_exclude = blocked.tags.join(',')
  return params
}

function headersNumber(headers, name) {
  const pair = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name)
  return pair && /^\d+$/.test(String(pair[1])) ? Number(pair[1]) : null
}

/** 取一页文章；翻过末页（400 rest_post_invalid_page_number）按到底处理 */
async function posts(c, params) {
  const resp = await api.rawGet({
    url: `${rest(c)}/posts`,
    params: { _embed: 'wp:term,wp:featuredmedia', ...params },
    timeout: 20000
  })
  if (resp.status !== 200) {
    let code
    try {
      code = resp.data?.code
    } catch {
      /* 状态码为准 */
    }
    if (resp.status === 400 && code === 'rest_post_invalid_page_number') {
      return { data: [], resp, ended: true }
    }
    throw new Error(`HTTP ${resp.status}`)
  }
  if (!Array.isArray(resp.data)) throw new Error('图集数据格式无效')
  return { data: resp.data, resp, ended: false }
}

/** 正文里的图集图片：HTTPS、/wp-content/uploads/ 下的图片文件，丢弃过小的缩略图并去重 */
function images(post) {
  const doc = new DOMParser().parseFromString((post.content && post.content.rendered) || '', 'text/html')
  const out = []
  const seen = new Set()
  for (const img of doc.querySelectorAll('img')) {
    const url = (img.getAttribute('data-src') || img.getAttribute('src') || '').trim()
    if (!imageAllowed(url)) continue
    const pathname = new URL(url).pathname
    if (!/\.(?:jpe?g|png|webp|gif)$/i.test(pathname)) continue
    if (!pathname.includes('/wp-content/uploads/')) continue
    const width = Number(img.getAttribute('width')) || 0
    const height = Number(img.getAttribute('height')) || 0
    if ((width && height && Math.max(width, height) < 500) || seen.has(url)) continue
    seen.add(url)
    out.push({ url, ...(width ? { width } : {}), ...(height ? { height } : {}) })
  }
  return out
}

function remember(c, post) {
  const key = `${c.key}:${post.id}`
  postCache.delete(key)
  postCache.set(key, { post, time: Date.now() })
  while (postCache.size > 40) postCache.delete(postCache.keys().next().value)
}

/** 文章 → 列表条目；没有可用图片或标题的返回 null */
function item(c, post) {
  const pages = images(post)
  const media = (post._embedded && post._embedded['wp:featuredmedia'] || [])[0]
  const mediaUrl = media && media.source_url
  const cover = imageAllowed(mediaUrl) ? mediaUrl : (pages[0] && pages[0].url) || ''
  const name = title(c, post)
  if (!pages.length || !name) return null
  const size = imageAllowed(mediaUrl) ? media.media_details || {} : pages[0]
  return {
    id: String(post.id),
    title: name,
    cover,
    pages: pages.length,
    uploaded: post.date || '',
    url: hostAllowed(post.link, c.domain) ? post.link : c.home,
    categories: terms(post, 'category').map((t) => ({ id: t.id, name: text(t.name) })),
    tags: terms(post, 'post_tag').map((t) => ({ id: t.id, name: text(t.name) })),
    ...(size.width > 0 && size.height > 0 ? { coverAspect: size.width / size.height } : {})
  }
}

/** 最新/搜索：页号制分页，总页数取响应头 x-wp-totalpages */
async function listing(c, page, filters = {}, extra = {}) {
  const { data, resp, ended } = await posts(c, {
    per_page: PAGE_SIZE,
    page,
    ...filtersFor(c, filters),
    ...extra
  })
  const totalPages = headersNumber(resp.headers, 'x-wp-totalpages')
  const total = headersNumber(resp.headers, 'x-wp-total')
  return {
    items: data.filter((p) => allowed(c, p, filters)).map((p) => item(c, p)).filter(Boolean),
    page,
    ...(totalPages !== null ? { totalPages } : {}),
    ...(total !== null ? { total } : {}),
    hasNext: !ended && (totalPages !== null ? page < totalPages : data.length === PAGE_SIZE)
  }
}

/** 从热门类页面的 HTML 里取出文章 slug（保持页面顺序，最多 100 个） */
function popularSlugs(c, html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let links
  if (c.popularSlider) {
    const heading = [...doc.querySelectorAll('h3')].find((h) => /popular cosplay/i.test(h.textContent))
    const slider = heading && heading.parentElement && heading.parentElement.nextElementSibling
    links = slider ? slider.querySelectorAll('.post-title a[href]') : []
  } else {
    links = doc.querySelectorAll(c.popularSelector)
  }
  const slugs = []
  for (const link of links) {
    const href = link.getAttribute('href')
    if (!hostAllowed(href, c.domain)) continue
    const match = /^\/([^/]+)\/$/.exec(new URL(href).pathname)
    if (!match) continue
    try {
      const slug = idValue(match[1])
      if (!slugs.includes(slug)) slugs.push(slug)
    } catch {
      /* 非作品链接 */
    }
  }
  if (!slugs.length) throw new Error('未找到热门图集列表（站点页面结构可能已变化）')
  return slugs.slice(0, 100)
}

/**
 * 热门类入口：抓页面取 slug，按 20 个一批回查 REST（分批避免一次拉回几十篇完整正文），
 * 再按页面顺序重排，结果按 20 条/页在本地切页（整份结果缓存 60 秒）
 */
async function popular(c, page, filters, path) {
  const params = filtersFor(c, filters)
  const cacheKey = `${c.key}:${path}:${JSON.stringify(params)}`
  const cached = popularCache.get(cacheKey)
  let ordered
  if (cached && Date.now() - cached.time < 60 * 1000) {
    ordered = cached.items
  } else {
    const html = await api.get({
      url: c.home + path,
      headers: { Referer: c.home + '/' },
      timeout: 20000
    })
    const slugs = popularSlugs(c, html)
    const data = []
    for (let offset = 0; offset < slugs.length; offset += PAGE_SIZE) {
      const batch = await posts(c, {
        per_page: PAGE_SIZE,
        slug: slugs.slice(offset, offset + PAGE_SIZE).join(','),
        ...params
      })
      data.push(...batch.data)
    }
    ordered = slugs
      .map((slug) =>
        data.find((p) => {
          try {
            return decodeURIComponent(p.slug) === slug
          } catch {
            return false
          }
        })
      )
      .filter((p) => allowed(c, p, filters))
      .map((p) => item(c, p))
      .filter(Boolean)
    popularCache.delete(cacheKey)
    popularCache.set(cacheKey, { time: Date.now(), items: ordered })
    while (popularCache.size > 12) popularCache.delete(popularCache.keys().next().value)
  }
  const totalPages = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE))
  return {
    items: ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    page,
    total: ordered.length,
    totalPages,
    hasNext: page < totalPages
  }
}

/** 取单篇：数字 ID 走 /posts/{id}，否则当 slug 查；命中筛选规则的直接报错 */
async function getPost(c, value) {
  const id = idValue(value)
  const cacheKey = `${c.key}:${id}`
  const cached = postCache.get(cacheKey)
  if (cached && Date.now() - cached.time < 5 * 60 * 1000) {
    if (!allowed(c, cached.post)) throw new Error('此图集已被筛选规则屏蔽')
    return cached.post
  }
  let post
  if (/^[1-9]\d{0,14}$/.test(id)) {
    const resp = await api.rawGet({
      url: `${rest(c)}/posts/${id}`,
      params: { _embed: 'wp:term,wp:featuredmedia' },
      timeout: 20000
    })
    if (resp.status !== 200) throw new Error(resp.status === 404 ? '图集不存在' : `HTTP ${resp.status}`)
    post = resp.data
  } else {
    const { data } = await posts(c, { slug: id, per_page: 1 })
    post = data[0]
  }
  if (!post || !post.id) throw new Error('图集不存在')
  if (!allowed(c, post)) throw new Error('此图集已被筛选规则屏蔽')
  if (!item(c, post)) throw new Error('此图集没有可用图片')
  remember(c, post)
  return post
}

/** 分类下拉选项：按文章数降序拉分类（最多 5 页），过滤掉排除项与没有文章的 */
async function categories(c, rating = 'all') {
  const cacheKey = `${c.key}:${rating}`
  const cached = categoryCache.get(cacheKey)
  if (cached && Date.now() - cached.time < 5 * 60 * 1000) return cached.data
  const allowedIds = c.ero
    ? rating === 'ero'
      ? [c.ero]
      : rating === 'nude'
        ? [c.nude]
        : [c.ero, c.nude]
    : c.categories
  const data = []
  let pages = 1
  for (let page = 1; page <= pages; page++) {
    const resp = await api.rawGet({
      url: `${rest(c)}/categories`,
      params: {
        hide_empty: true,
        per_page: 100,
        page,
        orderby: 'count',
        order: 'desc',
        ...(allowedIds.length ? { include: allowedIds.join(',') } : {})
      },
      timeout: 20000
    })
    if (resp.status !== 200) throw new Error(`HTTP ${resp.status}`)
    const batch = resp.data
    if (!Array.isArray(batch)) throw new Error('分类数据格式无效')
    data.push(...batch)
    pages = headersNumber(resp.headers, 'x-wp-totalpages') || 1
    if (pages > 5) throw new Error('分类数据格式无效')
  }
  const result = data
    .filter(
      (cat) =>
        Number.isInteger(cat.id) &&
        cat.count > 0 &&
        !c.excludeCategories.includes(cat.id) &&
        !c.aiCategories.includes(cat.id) &&
        (!allowedIds.length || allowedIds.includes(cat.id))
    )
    .map((cat) => ({ id: String(cat.id), name: text(cat.name) }))
  categoryCache.set(cacheKey, { time: Date.now(), data: result })
  return result
}

export default {
  /** 站点配置（feed 入口、是否需要图片代理等），供渲染层生成工具栏 */
  siteInfo(site) {
    const c = config(site)
    return {
      key: c.key,
      home: c.home,
      feeds: [
        { key: 'popular', label: '热门' },
        ...(c.month ? [{ key: 'month', label: '本月热门' }] : []),
        ...(c.week ? [{ key: 'week', label: '本周热门' }] : []),
        { key: 'latest', label: '最新' }
      ],
      hasRating: !!c.ero,
      imageProxy: !!c.imageProxy
    }
  },

  /**
   * 列表 / 搜索
   * @returns {Promise<{items:Array, page:number, totalPages?:number, total?:number, hasNext:boolean}>}
   */
  async list(site, { feed = 'latest', page = 1, keyword = '', ...filters } = {}) {
    const c = config(site)
    const p = pageNumber(page)
    const kw = String(keyword || '').trim()
    if (kw) return listing(c, p, filters, { search: kw })
    if (feed === 'latest') return listing(c, p, filters)
    if (feed === 'popular' && c.popular) return popular(c, p, filters, c.popular)
    if (feed === 'month' && c.month) return popular(c, p, filters, c.month)
    if (feed === 'week' && c.week) return popular(c, p, filters, c.week)
    throw new Error('未知图片列表')
  },

  async categories(site, rating = 'all') {
    return categories(config(site), rating)
  },

  /** 详情：图集的全部图片地址与分类/标签 */
  async detail(site, idOrSlug) {
    const c = config(site)
    const post = await getPost(c, idOrSlug)
    const entry = item(c, post)
    return {
      ...entry,
      images: images(post),
      description: text(post.excerpt && post.excerpt.rendered)
    }
  },

  /** 取回一张图片（带站点 Referer），渲染层转成 blob 地址使用 */
  async getImage(site, url) {
    return getImage(config(site), url)
  },

  /** 下载一张图片到 savePath */
  async downloadImage(site, url, savePath) {
    const data = await getImage(config(site), url)
    fs.mkdirSync(path.dirname(savePath), { recursive: true })
    fs.writeFileSync(savePath, Buffer.from(data))
  }
}
