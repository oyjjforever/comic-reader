import { queue } from '@renderer/plugins/store/downloadQueue'
import { useSettingStore, pinia } from '@renderer/plugins/store'
import { getDefaultDownloadPath } from '@renderer/plugins/site-utils/utils.js'
const settingStore = useSettingStore(pinia)
const { file } = window

// 三个 WordPress 图集站共用这一套：差别只在域名、下载路径设置键与名称
export const WP_GALLERY_SITES = {
  xiuren: { name: '秀人网', home: 'https://xiuren.biz', downloadPath: 'downloadPathXiuren' },
  nudecosplay: { name: 'NudeCosplay', home: 'https://nudecosplay.biz', downloadPath: 'downloadPathNudecosplay' },
  cosplaytele: { name: 'CosplayTele', home: 'https://cosplaytele.com', downloadPath: 'downloadPathCosplaytele' }
}

// 文章地址是 /<slug>/ 的单段路径；这些是站内的非文章入口，不算图集
const RESERVED_PATHS = new Set([
  'page',
  'tag',
  'author',
  'category',
  'date',
  'search',
  'feed',
  'wp-json',
  'wp-content',
  'wp-admin',
  'most_popular',
  'most-popular',
  'popular-this-month',
  'popular-this-week'
])

/**
 * 从当前网页地址里解析出图集 slug（/＜slug＞/ 且不是站内功能页）
 * @param {string} site 站点 key
 * @param {string} currentUrl webview 当前地址
 * @returns {string} slug，不是图集页返回空串
 */
export function slugFromUrl(site, currentUrl) {
  let u
  try {
    u = new URL(currentUrl)
  } catch {
    return ''
  }
  const domain = new URL(WP_GALLERY_SITES[site].home).hostname
  if (u.protocol !== 'https:' || !(u.hostname === domain || u.hostname.endsWith('.' + domain))) {
    return ''
  }
  const match = /^\/([^/]+)\/$/.exec(u.pathname)
  if (!match || RESERVED_PATHS.has(match[1])) return ''
  let slug = match[1]
  try {
    slug = decodeURIComponent(slug)
  } catch {
    /* 保留原样交给 preload 校验 */
  }
  return slug
}

/** 获取作品名的本地目录名（压缩空白 + 仅剔除文件系统非法字符） */
function getWorkDirName(workTitle) {
  return file.simpleSanitize(String(workTitle || 'untitled').replace(/\s+/g, ' ').trim())
}

/** 获取作品的本地下载目录 */
function getDownloadDir(site, workTitle) {
  const setting = WP_GALLERY_SITES[site]
  const downloadPath =
    settingStore.setting?.[setting.downloadPath] || settingStore.setting?.defaultDownloadPath
  return `${downloadPath}\\${getWorkDirName(workTitle)}`
}

/** 检查作品是否已本地下载 */
function isLocalDownloaded(site, workTitle) {
  try {
    const dir = getDownloadDir(site, workTitle)
    return !!dir && file.pathExists(dir)
  } catch (e) {
    console.error('检查本地下载状态失败:', e)
    return false
  }
}

/**
 * 列表 / 搜索（feed、分级、分类、屏蔽 AI 等筛选项原样透传给 preload）
 * @returns {Promise<{items:Array, page:number, totalPages?:number, hasNext:boolean}>}
 */
async function fetchList(site, query) {
  return await window.wpGallery.list(site, query)
}

/** 分类下拉候选（分级站按当前分级取） */
async function fetchCategories(site, rating = 'all') {
  return await window.wpGallery.categories(site, rating)
}

/** 详情：条目字段 + 全部图片地址 */
async function fetchDetail(site, id) {
  return await window.wpGallery.detail(site, id)
}

/** 取一张图片并转成 blob 地址（图片做了防盗链的站点用；用完由调用方 revoke） */
async function getImage(site, url) {
  const data = await window.wpGallery.getImage(site, url)
  return URL.createObjectURL(new Blob([data]))
}

/** 站点配置：feed 入口、是否有分级、是否需要图片代理 */
async function fetchSiteInfo(site) {
  return await window.wpGallery.siteInfo(site)
}

/**
 * 添加下载任务到队列
 * @param {string} site 站点 key
 * @param {Object} detail fetchDetail 返回对象
 */
async function downloadWork(site, detail) {
  const baseDir = await getDefaultDownloadPath(WP_GALLERY_SITES[site].downloadPath)
  const title = String(detail?.title || 'untitled')
  queue.addTask({
    site,
    title,
    type: 'book',
    payload: {
      images: (detail?.images || []).map((img) => img.url),
      dirName: getWorkDirName(title),
      baseDir
    }
  })
}

/**
 * 内嵌网页的导航管制：新窗口一律不开，地址在站点域名内时改为当前页跳转，离开站点域名一律拦截
 * （同 kanav / jmtt）。管制要在 guest 挂载后登记：did-attach 时就能拿到 webContentsId。
 * @param {string} home 站点主页
 */
function createGuestGuard(home) {
  const allowedHosts = [new URL(home).hostname]
  return (webview) => {
    let registered = false
    const restrict = () => {
      if (registered) return
      let guestId = -1
      try {
        guestId = webview.getWebContentsId()
      } catch {
        /* guest 还没挂载，等下一次事件 */
      }
      if (!(guestId > 0)) return
      registered = true
      window.systemInterface.restrictSiteGuest(guestId, allowedHosts).then((ok) => {
        // 登记没成功就放行重试，交给兜底的 dom-ready
        if (!ok) registered = false
      })
    }
    webview.addEventListener('did-attach', restrict)
    webview.addEventListener('dom-ready', restrict)
    return () => {
      webview.removeEventListener('did-attach', restrict)
      webview.removeEventListener('dom-ready', restrict)
    }
  }
}

/** 各站点的内嵌网页配置：进入某篇图集时顶栏出现下载按钮 */
const siteViews = {}
for (const [site, setting] of Object.entries(WP_GALLERY_SITES)) {
  siteViews[site] = {
    url: `${setting.home}/`,
    updateStatus(currentUrl) {
      const slug = slugFromUrl(site, currentUrl)
      return slug
        ? { canDownload: true, canAttention: false, extra: { slug } }
        : { canDownload: false, canAttention: false, extra: {} }
    },
    // 弹窗与站外跳转交给主进程管制（同 kanav / jmtt 的内嵌网页）
    onMounted: createGuestGuard(setting.home),
    async download({ extra, tip }) {
      tip.info('正在获取图集信息...')
      const detail = await window.wpGallery.detail(site, extra.slug)
      await downloadWork(site, detail)
      tip.success('已加入下载队列')
    }
  }
}

export default {
  fetchSiteInfo,
  fetchList,
  fetchCategories,
  fetchDetail,
  getImage,
  downloadWork,
  isLocalDownloaded,
  getDownloadDir,
  siteViews
}
