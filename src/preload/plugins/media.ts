import fs from 'fs'
import { Input, ALL_FORMATS, FilePathSource } from 'mediabunny'
import File from './file'
import treeCache from './treeCache'
import { FolderInfo, FileInfo, SortOptions } from '@/typings/file'

/**
 * 支持的图片格式
 */
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico']

/**
 * 支持的视频格式
 */
const VIDEO_EXTENSIONS = ['.mp4', '.avi', '.mov', '.mkv', '.wmv', '.flv', '.webm', '.m4v', '.ogg', '.ogv']

/**
 * 基本文件夹信息接口（用于快速加载）
 */
interface BasicFolderInfo {
    name: string
    fullPath: string
    createdTime: Date
    modifiedTime: Date
    parentPath?: string
    contentType: 'loading'
    fileCount: number
    isLeaf?: boolean
}

/**
 * 文件夹信息缓存
 */
const folderInfoCache = new Map<string, { info: FolderInfo, timestamp: number }>()
const CACHE_TTL = 5 * 60 * 1000 // 5分钟缓存

/**
 * 判断文件是否为图片
 */
function isImageFile(file: FileInfo): boolean {
    return IMAGE_EXTENSIONS.includes(file.extension.toLowerCase())
}

/**
 * 判断文件是否为视频
 */
function isVideoFile(file: FileInfo): boolean {
    return VIDEO_EXTENSIONS.includes(file.extension.toLowerCase())
}

/**
 * 判断媒体类型
 */
function determineMediaType(files: FileInfo[]): 'image' | 'video' | 'mixed' | 'empty' | string {
    if (files.length === 0) {
        return 'empty'
    }

    const extensions = new Set(files.map((file) => file.extension.toLowerCase()))
    const imageCount = files.filter(isImageFile).length
    const videoCount = files.filter(isVideoFile).length

    // 如果全是图片
    if (imageCount === files.length && imageCount > 0) {
        return 'image'
    }
    // 如果全是视频
    if (videoCount === files.length && videoCount > 0) {
        return 'video'
    }
    // 如果包含多种类型
    if (extensions.size > 1) {
        return 'mixed'
    }
    // 单一类型但不是图片或视频
    if (extensions.size === 1) {
        return Array.from(extensions)[0].toString().slice(1)
    }

    return 'unknown'
}

/**
 * 可直接作为作品打开的文件扩展名。
 * 书架（文件夹模块）现在会列出散图等单文件条目，
 * 收藏/历史等聚合视图对这类路径调用 getFolderInfo 时需兼容返回文件信息。
 */
const DIRECT_FILE_EXTENSIONS = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, '.pdf', '.epub']

/**
 * 判断路径是否为受支持的媒体/文档文件
 */
function isMediaFilePath(p: string): boolean {
    const dot = p.lastIndexOf('.')
    if (dot === -1) return false
    return DIRECT_FILE_EXTENSIONS.includes(p.substring(dot).toLowerCase())
}

async function getFolderInfo(path: string, sortOptions?: SortOptions): Promise<FolderInfo> {
    try {
        // 文件路径（如书架散图）：返回文件信息，封面即自身路径
        if (isMediaFilePath(path)) {
            return await getFileInfo(path)
        }
        // 先获取文件夹信息
        const folder = await File.getFolderInfo(path)
        // 在获取内部文件列表
        let files = await getFiles(path, sortOptions)
        // 判断文件夹类型
        const contentType = determineMediaType(files)
        // 封面优先取第一张图片：混合内容文件夹按名称排序的首个文件可能是视频等非图片
        const firstImage = files.find((f) => isImageFile(f))
        const coverPath = (firstImage || files[0])?.fullPath
        return {
            ...folder,
            fileCount: files.length,
            coverPath,
            contentType
        }
    } catch (error) {
        throw new Error(
            `获取文件夹详细信息失败: ${error instanceof Error ? error.message : String(error)}`
        )
    }
}

async function getFolderTree(
    dirPath: string,
    noLeaf: boolean = false
): Promise<FolderInfo[]> {
    // 快路径：主进程树缓存（内存树，外部变动由 watcher 实时同步）；未命中回退实时扫描
    const cached = await treeCache.children('', dirPath).catch(() => null)
    if (cached) return noLeaf ? cached.filter(_ => !_.isLeaf) : cached
    try {
        const tree = await File.getDirectFoldersFromPath(dirPath)
        return noLeaf ? tree.filter(_ => !_.isLeaf) : tree
    } catch (error) {
        throw new Error(`获取文件夹列表失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

async function getFolderList(
    dirPath: string,
): Promise<FolderInfo[]> {
    try {
        const folders = (await File.getDirectFoldersFromPath(dirPath)).filter(_ => _.isLeaf)
        // 为每个文件夹分析内容类型
        const folderInfo = await Promise.all(
            folders.map(async (folder) => {
                return await getFolderInfo(folder.fullPath)
            })
        )
        return folderInfo
    } catch (error) {
        throw new Error(`获取文件夹列表失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 分页获取文件夹列表
 * @param dirPath 目录路径
 * @param page 页码（从0开始）
 * @param pageSize 每页大小
 * @returns 文件夹列表和是否还有更多数据
 */
async function getFolderListPaginated(
    dirPath: string,
    page: number = 0,
    pageSize: number = 50
): Promise<{ folders: FolderInfo[], hasMore: boolean }> {
    try {
        // 快路径：树缓存的叶子列表（省掉对目录级上万子节点的逐个 readdir）；未命中回退实时扫描
        const cachedChildren = await treeCache.children('', dirPath).catch(() => null)
        const allFolders = cachedChildren
            ? cachedChildren.filter(_ => _.isLeaf)
            : (await File.getDirectFoldersFromPath(dirPath)).filter(_ => _.isLeaf)
        const startIndex = page * pageSize
        const endIndex = startIndex + pageSize
        const paginatedFolders = allFolders.slice(startIndex, endIndex)

        // 只处理当前页的文件夹
        const folderInfo = await Promise.all(
            paginatedFolders.map(async (folder) => {
                return await getFolderInfoCached(folder.fullPath)
            })
        )

        return {
            folders: folderInfo,
            hasMore: endIndex < allFolders.length
        }
    } catch (error) {
        throw new Error(`获取文件夹列表失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 快速获取基本文件夹信息（不扫描内容）
 * @param dirPath 目录路径
 * @returns 基本文件夹信息数组
 */
async function getFolderListBasic(dirPath: string): Promise<BasicFolderInfo[]> {
    try {
        // 快路径：树缓存的叶子列表；未命中回退实时扫描
        const cachedChildren = await treeCache.children('', dirPath).catch(() => null)
        const folders = cachedChildren
            ? cachedChildren.filter(_ => _.isLeaf)
            : (await File.getDirectFoldersFromPath(dirPath)).filter(_ => _.isLeaf)
        return folders.map(folder => ({
            name: folder.name,
            fullPath: folder.fullPath,
            createdTime: folder.createdTime || new Date(),
            modifiedTime: folder.modifiedTime || new Date(),
            parentPath: folder.parentPath,
            contentType: 'loading' as const,
            fileCount: 0,
            isLeaf: folder.isLeaf
        }))
    } catch (error) {
        throw new Error(`获取文件夹列表失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 按需加载文件夹详细信息
 * @param folderPath 文件夹路径
 * @returns 完整的文件夹信息
 */
async function loadFolderDetails(folderPath: string): Promise<FolderInfo> {
    return await getFolderInfoCached(folderPath)
}

/**
 * 带缓存的获取文件夹信息
 * @param folderPath 文件夹路径
 * @returns 文件夹信息
 */
async function getFolderInfoCached(folderPath: string): Promise<FolderInfo> {
    const cached = folderInfoCache.get(folderPath)
    const now = Date.now()

    if (cached && (now - cached.timestamp) < CACHE_TTL) {
        return cached.info
    }

    // 快路径：主进程树缓存的元数据（省掉 getFiles 全列内容）；补一次廉价 stat 取时间戳
    const hit = await treeCache.lookup('', folderPath).catch(() => null)
    if (hit) {
        let createdTime = new Date()
        let modifiedTime = new Date()
        try {
            const stat = await fs.promises.stat(folderPath)
            createdTime = stat.birthtime
            modifiedTime = stat.mtime
        } catch {
            /* 目录正被移动/删除：返回缓存元数据，上层打开校验会兜底 */
        }
        const info: FolderInfo = {
            name: hit.name,
            fullPath: folderPath,
            createdTime,
            modifiedTime,
            fileCount: hit.fileCount,
            isLeaf: hit.isLeaf,
            contentType: hit.contentType,
            coverPath: hit.coverPath || undefined
        }
        folderInfoCache.set(folderPath, { info, timestamp: now })
        return info
    }

    const info = await getFolderInfo(folderPath)
    folderInfoCache.set(folderPath, { info, timestamp: now })
    return info
}

/**
 * 清除过期的缓存条目
 */
function clearExpiredCache(): void {
    const now = Date.now()
    for (const [key, value] of folderInfoCache.entries()) {
        if (now - value.timestamp >= CACHE_TTL) {
            folderInfoCache.delete(key)
        }
    }
}

async function getFileInfo(
    dirPath: string,
): Promise<FileInfo> {
    try {
        return await File.getFileInfo(dirPath)
    } catch (error) {
        throw new Error(`获取文件信息: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 获取指定文件夹路径下的所有文件（支持排序）
 * @param dirPath 目录路径
 * @param sortOptions 排序选项，可选
 * @param filterExtensions 文件扩展名过滤器，可选
 * @param mediaType 媒体类型过滤器，可选 'image', 'video', 'all'
 * @returns 文件信息数组
 */
async function getFiles(
    dirPath: string,
    sortOptions: SortOptions = {
        type: 'name',
        order: 'asc'
    },
    filterExtensions?: string[],
    mediaType: 'image' | 'video' | 'all' = 'all'
): Promise<FileInfo[]> {
    try {
        let files = await File.getFilesFromPath(dirPath, false)

        // 根据媒体类型过滤文件
        if (mediaType === 'image') {
            files = files.filter(isImageFile)
        } else if (mediaType === 'video') {
            files = files.filter(isVideoFile)
        }

        // 如果指定了扩展名过滤器，进一步过滤
        if (filterExtensions && filterExtensions.length > 0) {
            files = files.filter(file =>
                filterExtensions.includes(file.extension.toLowerCase())
            )
        }

        // 如果指定了排序选项，进行排序
        if (sortOptions) {
            files = sortFiles(files, sortOptions)
        }
        return files
    } catch (error) {
        throw new Error(`获取文件列表失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 对文件列表进行排序
 * @param files 文件信息数组
 * @param sortOptions 排序选项
 * @returns 排序后的文件信息数组
 */
function sortFiles(files: FileInfo[], sortOptions: SortOptions): FileInfo[] {
    const { type, order } = sortOptions

    return files.sort((a, b) => {
        let comparison = 0

        switch (type) {
            case 'name':
                comparison = a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })
                break
            case 'createdTime':
                comparison = a.createdTime.getTime() - b.createdTime.getTime()
                break
            case 'modifiedTime':
                comparison = a.modifiedTime.getTime() - b.modifiedTime.getTime()
                break
            case 'size':
                comparison = a.size - b.size
                break
            default:
                comparison = 0
        }

        return order === 'desc' ? -comparison : comparison
    })
}

/**
 * 获取文件夹封面信息
 * @param filePath 文件夹路径
 * @returns 封面路径和封面文件名
 */
async function getFolderCoverInfo(filePath: string): Promise<{ coverPath?: string; coverFileName?: string }> {
    try {
        const files = await getFiles(filePath, { type: 'name', order: 'asc' })
        if (files.length === 0) {
            return {}
        }

        // 优先返回图片作为封面
        const imageFiles = files.filter(isImageFile)
        if (imageFiles.length > 0) {
            return {
                coverPath: imageFiles[0].fullPath,
                coverFileName: imageFiles[0].name
            }
        }

        // 如果没有图片，返回第一个文件
        return {
            coverPath: files[0].fullPath,
            coverFileName: files[0].name
        }
    } catch (error) {
        throw new Error(`获取封面信息失败: ${error instanceof Error ? error.message : String(error)}`)
    }
}

/**
 * 视频文件元数据（单视频文件封面副标题用：分辨率 + 时长）
 */
export interface VideoMeta {
    duration: number | null
    width: number | null
    height: number | null
}

/**
 * 视频元数据缓存：key = 路径，按文件大小 + 修改时间做失效判断。
 * 元数据稳定，解析一次即可反复用于卡片副标题。
 */
const videoMetaCache = new Map<string, { size: number; mtimeMs: number; value: VideoMeta }>()

const EMPTY_VIDEO_META: VideoMeta = { duration: null, width: null, height: null }

/**
 * 用 Mediabunny 读取视频文件的时长与分辨率。
 * 只解析头部（moov 等），不做整文件解码，开销小。
 * 失败（不支持/损坏/删除）返回全 null 值。
 */
async function getVideoMetadata(videoPath: string): Promise<VideoMeta> {
    try {
        const stat = fs.statSync(videoPath)
        const cached = videoMetaCache.get(videoPath)
        if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
            return cached.value
        }

        const input = new Input({
            formats: ALL_FORMATS,
            source: new FilePathSource(videoPath)
        })

        let duration: number | null = null
        let width: number | null = null
        let height: number | null = null
        try {
            const track = await input.getPrimaryVideoTrack()
            if (track) {
                width = await track.getDisplayWidth()
                height = await track.getDisplayHeight()
                // 优先从元数据读时长（getDurationFromMetadata 廉价，仅读文件头元数据；
                // 读不到返回 null），比 computeDuration 快得多，适合批量
                duration = await track.getDurationFromMetadata()
            }
            if (duration == null) {
                // 元数据无时长（或不支持）再退回 computeDuration（慢但准确）
                duration = await input.computeDuration()
            }
        } finally {
            // 释放内部文件句柄
            input.dispose()
        }

        const value: VideoMeta = {
            duration: Number.isFinite(duration) ? duration : null,
            width: Number.isFinite(width) ? width : null,
            height: Number.isFinite(height) ? height : null
        }
        videoMetaCache.set(videoPath, { size: stat.size, mtimeMs: stat.mtimeMs, value })
        return value
    } catch (error) {
        console.warn(`[media] 读取视频元数据失败: ${videoPath}`, error)
        // 失败结果同样按路径缓存（文件未变前不再反复解析）；文件已删除则不缓存
        try {
            const stat = fs.statSync(videoPath)
            videoMetaCache.set(videoPath, { size: stat.size, mtimeMs: stat.mtimeMs, value: EMPTY_VIDEO_META })
        } catch {
            /* 文件已不存在 */
        }
        return EMPTY_VIDEO_META
    }
}

export default {
    getFolderTree,
    getFolderList,
    getFolderListPaginated,
    getFolderListBasic,
    loadFolderDetails,
    getFiles,
    getFolderInfo,
    getFolderInfoCached,
    getFileInfo,
    getFolderCoverInfo,
    getVideoMetadata,
    clearExpiredCache,
    // 工具函数
    isImageFile,
    isVideoFile,
    determineMediaType,
    // 常量
    IMAGE_EXTENSIONS,
    VIDEO_EXTENSIONS
}