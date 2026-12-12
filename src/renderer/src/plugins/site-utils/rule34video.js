import { queue } from '@renderer/plugins/store/downloadQueue'
import { useSettingStore, pinia } from '@renderer/plugins/store'
import { getDefaultDownloadPath } from '@renderer/plugins/site-utils/utils.js'
const settingStore = useSettingStore(pinia)
const { file } = window

const SITE = 'rule34video'
export const SITE_ORIGIN = 'https://rule34video.com'

// 视频页地址：/video/＜数字 id＞/＜slug＞/
const VIDEO_PAGE_RE = /\/video\/(\d{1,12}\/[a-z0-9-]{1,240})\/?/

/**
 * 列表（排行）/ 搜索
 * @param {object} query { page, cursor, keyword?, sort? }
 * @returns {Promise<{items:Array, page:number, hasNext:boolean, cursor:string}>}
 */
async function fetchList(query) {
  return await window.rule34video.list(query)
}

/** 分类下的列表（普通路径分页） */
async function fetchCategoryList(query) {
  return await window.rule34video.categoryList(query)
}

/**
 * 分类目录某一分组的数据，三级下拉用：groups = 分组；total = 该分组标签总数；
 * items = 当前索引段（每 100 个一段）里的标签
 */
async function fetchCatalog(group, offset = 0) {
  return await window.rule34video.catalog(group, offset)
}

/** 解析观看页：标题与多清晰度 MP4 直链（直链带时效，播放与下载前都要重新取） */
async function fetchVideos(id) {
  return await window.rule34video.videos(id)
}

/** 获取视频的本地保存路径 */
function getDownloadPath(fileName) {
  const downloadPath =
    settingStore.setting?.downloadPathRule34video || settingStore.setting?.defaultDownloadPath
  return `${downloadPath}\\${file.simpleSanitize(fileName)}.mp4`
}

/** 检查视频是否已本地下载 */
function isLocalDownloaded(fileName) {
  try {
    const p = getDownloadPath(fileName)
    return !!p && file.pathExists(p)
  } catch (e) {
    console.error('检查本地下载状态失败:', e)
    return false
  }
}

/**
 * 添加下载任务到队列
 * 只记视频 id 与所选清晰度：直链带时效，任务开始执行时再解析
 * @param {string} id 视频 id
 * @param {string} title 文件名（不加扩展名）
 * @param {number} [quality] 选中的清晰度，缺省取不超过 720P 的最高一档
 */
async function downloadVideo(id, title, quality) {
  const baseDir = await getDefaultDownloadPath('downloadPathRule34video')
  const fileName = file.simpleSanitize(String(title || id).replace(/\s+/g, ' ').trim())
  queue.addTask({
    site: SITE,
    title,
    type: 'video',
    payload: {
      videoId: id,
      quality,
      fileName,
      baseDir
    }
  })
}

export const siteView = {
  url: `${SITE_ORIGIN}/`,
  updateStatus(currentUrl) {
    let pathname = ''
    try {
      pathname = new URL(currentUrl).pathname
    } catch {
      /* ignore */
    }
    const match = VIDEO_PAGE_RE.exec(pathname)
    return match
      ? { canDownload: true, canAttention: false, extra: { videoId: match[1] } }
      : { canDownload: false, canAttention: false, extra: {} }
  },
  // 弹窗与站外跳转交给主进程管制（同 kanav 的内嵌网页）
  onMounted(webview) {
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
      window.systemInterface.restrictSiteGuest(guestId, ['rule34video.com']).then((ok) => {
        if (!ok) registered = false
      })
    }
    webview.addEventListener('did-attach', restrict)
    webview.addEventListener('dom-ready', restrict)
    return () => {
      webview.removeEventListener('did-attach', restrict)
      webview.removeEventListener('dom-ready', restrict)
    }
  },
  async download({ extra, tip }) {
    tip.info('正在解析视频地址...')
    const info = await window.rule34video.videos(extra.videoId)
    await downloadVideo(info.id, info.title)
    tip.success('已加入下载队列')
  }
}

export default {
  SITE,
  fetchList,
  fetchCategoryList,
  fetchCatalog,
  fetchVideos,
  downloadVideo,
  isLocalDownloaded,
  getDownloadPath,
  siteView
}
