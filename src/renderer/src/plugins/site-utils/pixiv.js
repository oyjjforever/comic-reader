const { pixiv, file } = window
import { queue } from '@renderer/plugins/store/downloadQueue'
import { useSettingStore, pinia } from '@renderer/plugins/store'
const settingStore = useSettingStore(pinia)
/**
 * 逐个取作品信息后加入下载队列。
 * 单部失败不中断整批：大批量（如整个主页的全部作品）时中间失败会把后面的全部丢掉，结束时再汇总
 * @param {string[]} artworkIds 作品 ID 列表
 * @param {object} [tip] 站点视图的提示气泡，用来显示入队进度与结果
 */
async function addToQueue(artworkIds, tip) {
  const downloadPath =
    settingStore.setting?.downloadPathPixiv || settingStore.setting?.defaultDownloadPath
  if (artworkIds.length === 0) {
    tip?.success('没有找到可下载的作品')
    return
  }
  let added = 0
  const failed = []
  for (const artworkId of artworkIds) {
    tip?.info(`正在加入下载队列（${added + failed.length + 1}/${artworkIds.length}）`)
    try {
      const artworkInfo = await pixiv.getArtworkInfo(artworkId)
      queue.addTask({
        site: 'pixiv',
        title: `[${artworkInfo.author}]${artworkInfo.title}`,
        payload: {
          artworkId,
          artworkInfo,
          baseDir: downloadPath
        }
      })
      added++
    } catch (e) {
      console.error(`获取作品 ${artworkId} 信息失败:`, e)
      failed.push(artworkId)
    }
  }
  if (failed.length) tip?.error(`有 ${failed.length} 部作品未能加入下载队列（${failed.join('、')}）`)
  else tip?.success(`已加入下载队列：${added} 部`)
}
/**
 * 关键字是作品 ID（纯数字）或作品页链接（…/artworks/<id>）时取出该 ID，否则返回 null
 * @param {string} keyword 搜索关键字
 * @returns {string|null} 作品 ID
 */
function parseArtworkId(keyword) {
  const text = String(keyword || '').trim()
  if (/^\d+$/.test(text)) return text
  return /pixiv\.net\/artworks\/(\d+)/.exec(text)?.[1] ?? null
}
/**
 * 按关键字搜索作品 ID。关键字是作品 ID 或作品页链接时直接定位该作品：
 * 只在第 1 页返回这一部，后续页为空；先取一次作品信息确认它存在且可访问，
 * 避免结果里留一张取不到详情的空卡片
 * @param {string} keyword 搜索关键字
 * @param {number} page 页码
 * @returns {Promise<string[]>} 作品 ID 列表
 */
async function searchArtworks(keyword, page = 1) {
  const artworkId = parseArtworkId(keyword)
  if (artworkId) {
    if (page > 1) return []
    try {
      await pixiv.getArtworkInfo(artworkId)
      return [artworkId]
    } catch (error) {
      console.error(`作品 ${artworkId} 不存在或无法访问:`, error)
      return []
    }
  }
  const res = await pixiv.searchByPage(keyword, page)
  return (res?.data || []).map((_) => _.id)
}
async function downloadArtwork(artworkId, tip) {
  addToQueue([artworkId], tip)
}
async function downloadIllusts(authorId, tip) {
  const profile = await pixiv.getArtworksByUserId(authorId)
  addToQueue(profile.illusts, tip)
}
/** 作者"漫画"页签下的全部漫画作品；某部系列漫画的各话另见 downloadManga */
async function downloadMangas(authorId, tip) {
  const profile = await pixiv.getArtworksByUserId(authorId)
  addToQueue(profile.manga, tip)
}
/** 作者的全部作品：插画 + 漫画 */
async function downloadAllMedia(authorName, authorId, tip) {
  const profile = await pixiv.getArtworksByUserId(authorId)
  addToQueue(profile.illusts.concat(profile.manga), tip)
}
// 追更：从新到旧遍历，连续5个已下载则结束
async function downloadNewMedia(authorName, authorId, onProgress) {
  const profile = await pixiv.getArtworksByUserId(authorId)
  const artworkIds = profile.illusts.concat(profile.manga).sort((a, b) => b - a)
  const newIds = []
  let consecutiveDownloaded = 0
  for (const id of artworkIds) {
    try {
      const info = await pixiv.getArtworkInfo(id)
      if (await isLocalDownloaded(authorName, info.title, id)) {
        if (++consecutiveDownloaded >= 5) break
      } else {
        consecutiveDownloaded = 0
        newIds.push(id)
        if (onProgress) onProgress(newIds.length, id)
      }
    } catch (e) {
      console.error(`检查作品 ${id} 失败:`, e)
    }
  }
  addToQueue(newIds)
  return newIds.length
}
async function downloadManga(mangaId, tip) {
  const mangaInfo = await pixiv.getMangaInfo(mangaId)
  addToQueue(mangaInfo.series, tip)
}
async function fetchArtworks(authorId) {
  // 获取作品集
  const profile = await pixiv.getArtworksByUserId(authorId)
  return profile.illusts.concat(profile.manga).sort((a, b) => b - a)
}
async function previewImage(url) {
  const blobUrl = await pixiv.getImage(url)
  return blobUrl
}
async function hasNewArtwork(authorName, authorId) {
  try {
    const ids = await fetchArtworks(authorId)
    const id = ids[0]
    const info = await pixiv.getArtworkInfo(id)
    const downloaded = await isLocalDownloaded(authorName, info.title, id)
    return !downloaded
  } catch (error) {
    return false
  }
}
const typeMap = {
  0: null, //'插画',
  1: null, //'漫画',
  2: 'GIF'
}
async function getArtworkInfo(artworkId) {
  const [info, images] = await Promise.all([
    pixiv.getArtworkInfo(artworkId),
    pixiv.getArtworkImages(artworkId)
  ])
  // 获取图片流并转换为Blob URL
  const coverUrl = await previewImage(images[0].urls.small) //thumb_mini
  // 检测本地是否已下载
  const downloaded = await isLocalDownloaded(info.author, info.title, artworkId)
  return {
    artworkId,
    author: info.author,
    title: info.title || '',
    illustType: info.illustType,
    artworkType: typeMap[info.illustType],
    cover: coverUrl,
    pages: images.length,
    imageUrls: images.map((image) => image.urls.original),
    downloaded
  }
}
async function pagingImage(authorName, authorId, grid, page) {
  const start = page.index * page.size
  const ids = grid.allRows.slice(start, start + page.size)
  const promises = ids.map(async (id) => {
    try {
      // 获取作品详情
      const artworkInfo = await getArtworkInfo(id)
      return artworkInfo
    } catch (error) {
      console.error(`获取作品 ${id} 信息失败:`, error)
      return {}
    }
  })
  return await Promise.all(promises)
}

function isLocalDownloaded(authorName, workName, artworkId) {
  const downloadPath =
    settingStore.setting?.downloadPathPixiv || settingStore.setting?.defaultDownloadPath
  const workDir = `${downloadPath}/${file.simpleSanitize(authorName)}/${file.simpleSanitize(workName)}`
  return file.existsArtworkFiles(workDir, artworkId)
}
import { extractFromUrl } from '@renderer/plugins/site-utils/utils.js'

const siteView = {
  url: 'https://www.pixiv.net/',
  updateStatus(currentUrl) {
    // 用户主页各页签按子路径精确区分：
    //   /users/<id>               主页：插画 + 漫画
    //   /users/<id>/artworks      全部作品：插画 + 漫画
    //   /users/<id>/illustrations 插画
    //   /users/<id>/manga         漫画
    // 其余页面沿用关键字匹配：单作品 /artworks/<id>、系列漫画 /series/<id>
    const userPage = /\/users\/(\d+)(\/[^?#]*)?/i.exec(currentUrl)
    const userTab = (userPage?.[2] || '').replace(/\/+$/, '').toLowerCase()
    const userTabTypes = { '': 'all', '/artworks': 'all', '/illustrations': 'illusts', '/manga': 'manga' }

    let downloadType = null
    let canDownload = true
    if (userPage && Object.hasOwn(userTabTypes, userTab)) {
      downloadType = userTabTypes[userTab]
    } else if (currentUrl.includes('artworks')) {
      downloadType = 'artwork'
    } else if (currentUrl.includes('illustrations')) {
      downloadType = 'illusts'
    } else if (currentUrl.includes('series')) {
      downloadType = 'series'
    } else {
      canDownload = false
    }
    const canAttention = !!currentUrl && currentUrl.includes('users')
    return { canDownload, canAttention, extra: { downloadType } }
  },
  // 当前页面作者标识（用户主页 URL 直接携带数字 ID）
  getAttentionKey({ getCurrentUrl }) {
    const userId = extractFromUrl(getCurrentUrl(), 'users')
    return userId ? { authorId: userId } : null
  },
  async download({ extra, getCurrentUrl, tip }) {
    if (extra.downloadType === 'artwork') {
      const artworkId = extractFromUrl(getCurrentUrl(), 'artworks')
      if (!artworkId) throw new Error('未获取到作品ID')
      await downloadArtwork(artworkId, tip)
    } else if (extra.downloadType === 'series') {
      const mangaId = extractFromUrl(getCurrentUrl(), 'series')
      if (!mangaId) throw new Error('未获取到漫画ID')
      await downloadManga(mangaId, tip)
    } else {
      // 其余都是"某位作者的作品集"，作者 ID 取自用户主页 URL
      const userId = extractFromUrl(getCurrentUrl(), 'users')
      if (!userId) throw new Error('未获取到用户ID')
      if (extra.downloadType === 'illusts') await downloadIllusts(userId, tip)
      else if (extra.downloadType === 'manga') await downloadMangas(userId, tip)
      else await downloadAllMedia(undefined, userId, tip)
    }
  },
  async addSpecialAttention({ getCurrentUrl, tip }) {
    const userId = extractFromUrl(getCurrentUrl(), 'users')
    const firstArtworkId = (await pixiv.getArtworksByUserId(userId)).illusts[0]
    const authorName = (await pixiv.getArtworkInfo(firstArtworkId)).author
    await window.specialAttention.add({
      source: 'pixiv',
      authorId: userId,
      authorName
    })
    tip.success('已添加到特别关注')
  }
}

export default {
  siteView,
  downloadArtwork,
  downloadIllusts,
  downloadMangas,
  downloadAllMedia,
  downloadNewMedia,
  downloadManga,
  getArtworkInfo,
  fetchArtworks,
  pagingImage,
  previewImage,
  hasNewArtwork,
  searchArtworks,
  isLocalDownloaded
}
