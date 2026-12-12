import { useSettingStore, pinia } from '@renderer/plugins/store'
import PixivUtil from './pixiv.js'
import TwitterUtil from './twitter.js'
import WeiboUtil from './weibo.js'
import JmttUtil from './jmtt.js'
import PicamanUtil from './picaman.js'
import PornhubUtil from './pornhub.js'
import KanavUtil from './kanav.js'
import YfantasyUtil from './yfantasy.js'
import FourkhdUtil from './4khd.js'
import HuangguoUtil from './huangguo.js'
import FanqieUtil from './fanqie.js'
import WpGalleryUtil from './wpGallery.js'
import Rule34VideoUtil from './rule34video.js'
import jmttImg from '@renderer/assets/jmtt.jpg'
import pixivImg from '@renderer/assets/pixiv.jpg'
import twitterImg from '@renderer/assets/twitter.jpg'
import weiboImg from '@renderer/assets/weibo.ico'
import picamanImg from '@renderer/assets/picaman.ico'
import pornhubImg from '@renderer/assets/pornhub.ico'
import kanavImg from '@renderer/assets/kanav.ico'
// yfantasy 图标待用户提供，暂用应用图标占位
import yfantasyImg from '@renderer/assets/icon.png'
// 4khd 站点图标
import fourkhdImg from '@renderer/assets/4khd.png'
// huangguo 站点图标
import huangguoImg from '@renderer/assets/huangguo.png'
// fanqie 站点图标
import fanqieImg from '@renderer/assets/fanqie.png'
import xiurenImg from '@renderer/assets/xiuren.png'
import nudecosplayImg from '@renderer/assets/nudecosplay.png'
import cosplayteleImg from '@renderer/assets/cosplaytele.png'
import rule34videoImg from '@renderer/assets/rule34video.png'
const settingStore = useSettingStore(pinia)

// 站点配置映射，以站点类型为键
const sites = {
  pixiv: {
    util: PixivUtil,
    icon: pixivImg,
    downloadPathSetting: 'downloadPathPixiv'
  },
  twitter: {
    util: TwitterUtil,
    icon: twitterImg,
    downloadPathSetting: 'downloadPathTwitter'
  },
  weibo: {
    util: WeiboUtil,
    icon: weiboImg,
    downloadPathSetting: 'downloadPathWeibo'
  },
  jmtt: {
    util: JmttUtil,
    icon: jmttImg,
    downloadPathSetting: 'downloadPathJmtt'
  },
  picaman: {
    util: PicamanUtil,
    icon: picamanImg,
    downloadPathSetting: 'downloadPathPicaman'
  },
  pornhub: {
    util: PornhubUtil,
    icon: pornhubImg,
    downloadPathSetting: 'downloadPathPornhub'
  },
  kanav: {
    util: KanavUtil,
    icon: kanavImg,
    downloadPathSetting: 'downloadPathKanav'
  },
  yfantasy: {
    util: YfantasyUtil,
    icon: yfantasyImg,
    downloadPathSetting: 'defaultDownloadPath'
  },
  '4khd': {
    util: FourkhdUtil,
    icon: fourkhdImg,
    downloadPathSetting: 'downloadPath4khd'
  },
  huangguo: {
    util: HuangguoUtil,
    icon: huangguoImg,
    downloadPathSetting: 'downloadPathHuangguo'
  },
  fanqie: {
    util: FanqieUtil,
    icon: fanqieImg,
    downloadPathSetting: 'defaultDownloadPath'
  },
  // 三个 WordPress 图集站共用一个工具模块，内嵌网页配置按站点各一份
  xiuren: {
    util: WpGalleryUtil.siteViews.xiuren,
    icon: xiurenImg,
    downloadPathSetting: 'downloadPathXiuren'
  },
  nudecosplay: {
    util: WpGalleryUtil.siteViews.nudecosplay,
    icon: nudecosplayImg,
    downloadPathSetting: 'downloadPathNudecosplay'
  },
  cosplaytele: {
    util: WpGalleryUtil.siteViews.cosplaytele,
    icon: cosplayteleImg,
    downloadPathSetting: 'downloadPathCosplaytele'
  },
  rule34video: {
    util: Rule34VideoUtil,
    icon: rule34videoImg,
    downloadPathSetting: 'downloadPathRule34video'
  }
}

/**
 * 获取指定站点的工具函数
 * @param {string} site - 站点名称 (pixiv, twitter, weibo, jmtt)
 * @returns {Object} 站点工具对象
 */
function getSiteUtil(site) {
  return sites[site]?.util
}

/**
 * 获取站点图标
 * @param {string} site - 站点名称
 * @returns {string} 图标URL
 */
function getSiteIcon(site) {
  return sites[site]?.icon
}

/**
 * 获取指定站点的下载路径
 * @param {string} site - 站点名称
 * @returns {string} 下载路径
 */
function getDownloadPath(site) {
  try {
    const settingKey = sites[site]?.downloadPathSetting
    return settingStore.setting?.[settingKey] || settingStore.setting?.defaultDownloadPath
  } catch (error) {
    console.error('获取下载路径失败:', error)
    return settingStore.setting?.defaultDownloadPath
  }
}

/**
 * 获取作者的所有作品
 * @param {string} site - 站点名称
 * @param {string} authorId - 作者ID
 * @returns {Promise<Array>} 作品ID数组
 */
async function fetchArtworks(site, authorId) {
  try {
    const util = getSiteUtil(site)
    if (util && util.fetchArtworks) {
      return await util.fetchArtworks(authorId)
    }
    return null
  } catch (error) {
    console.error('获取作品列表失败:', error)
    return []
  }
}
/**
 * 获取作品详情
 * @param {string} artworkId - 作品ID
 * @returns {Promise<Array>} 作品ID数组
 */
async function getArtworkInfo(site, artworkId) {
  try {
    const util = getSiteUtil(site)
    if (util && util.getArtworkInfo) {
      const artworkInfo = await util.getArtworkInfo(artworkId)
      return {
        ...artworkInfo,
        source: site
      }
    }
    return null
  } catch (error) {
    console.error('获取作品详情失败:', error)
    return []
  }
}
/**
 * 分页获取作者的作品图片
 * @param {string} site - 站点名称
 * @param {string} authorName - 作者名称
 * @param {string} authorId - 作者ID
 * @param {Object} grid - 网格对象，包含allRows
 * @param {Object} page - 分页对象，包含index和size
 * @returns {Promise<Array>} 作品对象数组
 */
async function pagingImage(site, authorName, authorId, grid, page) {
  try {
    const util = getSiteUtil(site)
    return await util.pagingImage(authorName, authorId, grid, page)
  } catch (error) {
    console.error('分页获取图片失败:', error)
    return []
  }
}

/**
 * 预览图片
 * @param {string} site - 站点名称
 * @param {string|Array} url - 图片URL或URL数组
 * @returns {Promise<string>} Blob URL
 */
async function previewImage(site, url) {
  try {
    const util = getSiteUtil(site)
    return await util.previewImage(url)
  } catch (error) {
    console.error('预览图片失败:', error)
    return null
  }
}

/**
 * 检查作者是否有新作品
 * @param {string} site - 站点名称
 * @param {string} authorName - 作者名称
 * @param {string} authorId - 作者ID
 * @returns {Promise<boolean>} 如果有新作品返回true
 */
async function hasNewArtwork(site, authorName, authorId) {
  try {
    const util = getSiteUtil(site)
    return await util.hasNewArtwork(authorName, authorId)
  } catch (error) {
    console.error('检查新作品失败:', error)
    return false
  }
}

/**
 * 检查作品是否已本地下载
 * @param {string} site - 站点名称
 * @param {string} authorName - 作者名称
 * @param {string} workName - 作品名称
 * @returns {boolean} 如果已下载返回true
 */
function isLocalDownloaded(site, authorName, workName) {
  try {
    const util = getSiteUtil(site)
    return util.isLocalDownloaded(authorName, workName)
  } catch (error) {
    console.error('检查本地下载状态失败:', error)
    return false
  }
}

/**
 * 下载单个作品
 * @param {string} site - 站点名称
 * @param {Object} row - 作品行对象
 * @param {Object} item - 作者对象
 */
async function downloadArtwork(site, row, item) {
  try {
    const util = getSiteUtil(site)
    const downloadMethods = {
      pixiv: () => util.downloadArtwork(row.artworkId),
      twitter: () => util.downloadArtwork(item.authorName, item.authorId, row.title, row.url),
      jmtt: () => util.downloadArtwork(item.authorName, row.artworkId),
      weibo: () => util.downloadArtwork(item.authorName, item.authorId, row.title, row.url),
      picaman: () => util.downloadArtwork(item.authorName, row.artworkId),
      huangguo: () => util.downloadArtwork(item.authorName, item.authorId, row.artworkId),
      pornhub: () => util.downloadArtwork(item.authorName, row.url, row.title)
    }

    const downloadMethod = downloadMethods[site]
    if (downloadMethod) {
      await downloadMethod()
    }
  } catch (error) {
    console.error('下载作品失败:', error)
  }
}

/**
 * 下载作者的所有作品
 * @param {string} site - 站点名称
 * @param {Object} item - 作者对象
 * @returns {Promise<boolean>} 是否成功加入下载
 */
async function downloadAll(site, item) {
  try {
    const util = getSiteUtil(site)
    await util.downloadAllMedia(item.authorName, item.authorId)
    return true
  } catch (error) {
    console.error('下载全部作品失败:', error)
    return false
  }
}

/**
 * 追更：只下载未下载过的最新作品
 * @param {string} site - 站点名称
 * @param {Object} item - 作者对象
 * @param {Function} [onProgress] - 进度回调，参数为(已新增数量, 当前作品ID)
 * @returns {Promise<number>} 新增下载的数量
 */
async function downloadNew(site, item, onProgress) {
  try {
    const util = getSiteUtil(site)
    if (util && util.downloadNewMedia) {
      return await util.downloadNewMedia(item.authorName, item.authorId, onProgress)
    }
    return 0
  } catch (error) {
    console.error('追更失败:', error)
    return 0
  }
}

/**
 * 直接获取站点工具对象
 * @param {string} site - 站点名称
 * @returns {Object} 站点工具对象
 */
function getUtil(site) {
  return sites[site]?.util
}

/**
 * 查找作品
 * @param {string} keyword - 作品ID
 * @returns {Promise<Array>} 作品ID数组
 */
async function searchArtworks(site, keyword, page = 1) {
  try {
    const util = getSiteUtil(site)
    if (util && util.searchArtworks) {
      return await util.searchArtworks(keyword, page)
    }
    return null
  } catch (error) {
    console.error('查找作品失败:', error)
    return []
  }
}

/**
 * 获取站点 view 配置（用于统一的 site/index.vue 组件）
 * @param {string} site - 站点名称
 * @returns {Object|null} 站点 view 配置
 */
function getSiteViewConfig(site) {
  const util = getSiteUtil(site)
  return util?.siteView || null
}

export default {
  getSiteUtil,
  getSiteIcon,
  getDownloadPath,
  getUtil,
  getArtworkInfo,
  fetchArtworks,
  pagingImage,
  previewImage,
  hasNewArtwork,
  isLocalDownloaded,
  downloadArtwork,
  downloadAll,
  downloadNew,
  searchArtworks,
  getSiteViewConfig
}
