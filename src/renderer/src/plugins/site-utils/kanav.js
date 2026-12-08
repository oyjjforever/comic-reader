import { queue } from '@renderer/plugins/store/downloadQueue'
import { getDefaultDownloadPath } from '@renderer/plugins/site-utils/utils.js'

const { file } = window

const SITE_ORIGIN = 'https://kanav.ad'

// 播放页（苹果 CMS 10 路由）：/index.php/vod/play/id/{id}/sid/{sid}/nid/{nid}.html
const PLAY_PAGE_RE = /\/vod\/play\/id\/\d+(?:\/sid\/\d+)?(?:\/nid\/\d+)?/

// 站点自身域名（含子域）：kanav.info 是播放器代码里提到的备用域名。
// 页面广告脚本会弹窗、劫持点击跳向站外域名，这个 webview 只允许停留在这些域名内
const ALLOWED_HOSTS = ['kanav.ad', 'kanav.info']

export const siteView = {
  url: `${SITE_ORIGIN}/`,
  updateStatus(currentUrl) {
    let pathname = ''
    try {
      pathname = new URL(currentUrl).pathname
    } catch {
      /* ignore */
    }
    // 站点没有作者页，只做单视频下载
    return { canDownload: PLAY_PAGE_RE.test(pathname), canAttention: false, extra: {} }
  },
  // 弹窗与站外跳转交给主进程管制：新窗口一律不开，地址在站点域名内时改为当前页跳转
  // （站内 target=_blank 链接靠这个才点得动），离开站点域名的导航一律拦截。
  // 管制要在 guest 挂载后登记：did-attach 时就能拿到 webContentsId，赶在页面脚本执行之前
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
      window.systemInterface
        .restrictSiteGuest(guestId, ALLOWED_HOSTS)
        .then((ok) => {
          // 登记没成功（主进程没认下这个 guest）就放行重试，交给兜底的 dom-ready
          if (!ok) registered = false
        })
    }
    webview.addEventListener('did-attach', restrict)
    webview.addEventListener('dom-ready', restrict)
    // 返回清理函数
    return () => {
      webview.removeEventListener('did-attach', restrict)
      webview.removeEventListener('dom-ready', restrict)
    }
  },
  async download({ getCurrentUrl, tip }) {
    const currentUrl = getCurrentUrl()

    tip.info('正在解析视频地址...')
    const info = await window.kanav.getVideoInfo(currentUrl)
    if (!info?.success || !info.sources?.length) {
      throw new Error(info?.error || '未解析到播放地址')
    }
    const source = info.sources[0]

    const baseDir = await getDefaultDownloadPath('downloadPathKanav')
    const fileName = file.simpleSanitize(info.title || info.videoId || 'kanav_video')

    queue.addTask({
      site: 'kanav',
      title: info.title || fileName,
      type: 'video',
      payload: {
        pageUrl: currentUrl,
        videoUrl: source.url,
        format: source.format,
        quality: source.quality || 0,
        fileName,
        baseDir
      }
    })
    tip.success(`已加入下载队列（${source.label}）`)
  }
}

export default {
  siteView
}
