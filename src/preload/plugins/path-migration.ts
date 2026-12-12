/**
 * 路径迁移服务：作品移动后同步更新按路径引用的关联记录
 * 覆盖：收藏、评分、文件夹标签、浏览历史、下载历史、精彩片段、视频封面缓存、阅读统计
 */
import path from 'path'
import { ipcRenderer } from 'electron'
import { Database } from 'sqlite'
import database from './sqlite'

let db: Database | null = null

const getDb = async () => {
    if (!db) {
        db = await database.openDatabase()
    }
    return db
}

/** 路径归一化：统一分隔符并小写（Windows 路径不区分大小写）；replace/toLowerCase 均不改变长度，便于按偏移拼接后缀 */
const normalize = (p: string) => p.replaceAll('\\', '/').toLowerCase()

/** 去掉尾部多余分隔符，避免前缀匹配误伤同前缀目录（如 a/b 与 a/b2） */
const trimSep = (p: string) => p.replace(/[\\/]+$/, '')

export interface AffectedSummary {
    favorites: number
    ratings: number
    folderTags: number
    browseHistory: number
    downloadHistory: number
    videoBookmarks: number
    videoCovers: number
    /** 阅读会话记录数：不改写的话同一部作品改名/移动后在统计里会被拆成两部 */
    readingSessions: number
}

interface RowWithPath {
    id: number
    path: string
    module?: string
}

/** 一个源路径在各表命中的行（精确命中或为其子孙路径） */
interface AffectedRows {
    favHits: RowWithPath[]
    ratingHits: RowWithPath[]
    tagHits: RowWithPath[]
    browseHits: RowWithPath[]
    downloadHits: RowWithPath[]
    bookmarkHits: RowWithPath[]
    sessionHits: RowWithPath[]
    /** 需要迁移封面缓存的视频文件路径 */
    videoPaths: string[]
}

const emptySummary = (): AffectedSummary => ({
    favorites: 0,
    ratings: 0,
    folderTags: 0,
    browseHistory: 0,
    downloadHistory: 0,
    videoBookmarks: 0,
    videoCovers: 0,
    readingSessions: 0
})

/** 精确命中或为旧路径的子孙路径 */
const matchRows = <T extends RowWithPath>(rows: T[], normOld: string): T[] =>
    rows.filter((r) => {
        const n = normalize(r.path)
        return n === normOld || n.startsWith(normOld + '/')
    })

/**
 * 批量版匹配：每行归入它精确命中或作为其子孙路径命中的全部源路径，
 * 返回与 normOlds 一一对应的行列表。口径与逐个 startsWith 完全一致，但每行只沿
 * 祖先链查一遍（路径长度次哈希查找）——全选 / 只移动子文件夹一次几百个源路径时，
 * 逐行逐源前缀比较是几十万到上亿次字符串操作
 */
const matchRowsBatch = <T extends RowWithPath>(rows: T[], normOlds: string[]): T[][] => {
    const out = normOlds.map(() => [] as T[])
    const owners = new Map<string, number[]>()
    normOlds.forEach((n, i) => {
        const list = owners.get(n)
        if (list) list.push(i)
        else owners.set(n, [i])
    })
    for (const r of rows) {
        let n = normalize(r.path)
        while (true) {
            const idxs = owners.get(n)
            if (idxs) for (const i of idxs) out[i].push(r)
            const cut = n.lastIndexOf('/')
            if (cut < 0) break
            n = n.slice(0, cut)
        }
    }
    return out
}

/**
 * 收集各表受影响的行，并汇总其中需要迁移封面缓存的视频文件路径
 * （video_bookmarks 全部是视频；其余表仅 video 模块的 fullPath 是视频文件）。
 * 批量版：各表只读一次，返回与 srcPaths 一一对应
 */
const collectAffectedBatch = async (srcPaths: string[]): Promise<AffectedRows[]> => {
    const result: AffectedRows[] = srcPaths.map(() => ({
        favHits: [],
        ratingHits: [],
        tagHits: [],
        browseHits: [],
        downloadHits: [],
        bookmarkHits: [],
        sessionHits: [],
        videoPaths: []
    }))
    if (srcPaths.length === 0) return result

    const d = await getDb()
    const normOlds = srcPaths.map((p) => normalize(trimSep(p)))

    const [favRows, ratingRows, tagRows, browseRows, downloadRows, bookmarkRows, sessionRows] = await Promise.all([
        d.all<RowWithPath[]>('SELECT id, fullPath AS path, module FROM favorites'),
        d.all<RowWithPath[]>('SELECT id, fullPath AS path, module FROM ratings'),
        d.all<RowWithPath[]>('SELECT id, folderPath AS path FROM tags WHERE folderPath IS NOT NULL'),
        d.all<RowWithPath[]>('SELECT id, fullPath AS path, module FROM browse_history'),
        d.all<RowWithPath[]>('SELECT id, fullPath AS path, module FROM download_history'),
        d.all<RowWithPath[]>('SELECT id, video_path AS path FROM video_bookmarks'),
        d.all<RowWithPath[]>('SELECT id, full_path AS path, module FROM reading_sessions')
    ])

    const [favHits, ratingHits, tagHits, browseHits, downloadHits, bookmarkHits, sessionHits] = [
        matchRowsBatch(favRows, normOlds),
        matchRowsBatch(ratingRows, normOlds),
        matchRowsBatch(tagRows, normOlds),
        matchRowsBatch(browseRows, normOlds),
        matchRowsBatch(downloadRows, normOlds),
        matchRowsBatch(bookmarkRows, normOlds),
        matchRowsBatch(sessionRows, normOlds)
    ]

    result.forEach((affected, i) => {
        affected.favHits = favHits[i]
        affected.ratingHits = ratingHits[i]
        affected.tagHits = tagHits[i]
        affected.browseHits = browseHits[i]
        affected.downloadHits = downloadHits[i]
        affected.bookmarkHits = bookmarkHits[i]
        affected.sessionHits = sessionHits[i]

        const videoPathSet = new Set<string>()
        affected.bookmarkHits.forEach((r) => videoPathSet.add(r.path))
        ;[
            affected.favHits,
            affected.ratingHits,
            affected.browseHits,
            affected.downloadHits,
            affected.sessionHits
        ].forEach((hits) => {
            hits.forEach((hit) => {
                if (hit.module === 'video') {
                    videoPathSet.add(hit.path)
                }
            })
        })
        affected.videoPaths = [...videoPathSet]
    })
    return result
}

/** 单个源路径的受影响行（迁移内核 migratePaths 用） */
const collectAffected = async (srcPath: string): Promise<AffectedRows> =>
    (await collectAffectedBatch([srcPath]))[0]

/**
 * 批量统计：一次算出多个源路径各自的关联记录条数（封面缓存仅统计已存在缓存的，
 * 各源的并集只查一次 IPC），返回与 srcPaths 一一对应
 */
const countAffectedBatch = async (srcPaths: string[]): Promise<AffectedSummary[]> => {
    const affectedList = await collectAffectedBatch(srcPaths)
    const allVideoPaths = [...new Set(affectedList.flatMap((a) => a.videoPaths))]
    let existing: string[] = []
    try {
        existing = (await ipcRenderer.invoke('videoCover:existsBatch', allVideoPaths)) as string[]
    } catch (error) {
        console.warn('检查视频封面缓存失败:', error)
    }
    const hasCover = new Set(existing)
    return affectedList.map((affected) => ({
        ...emptySummary(),
        favorites: affected.favHits.length,
        ratings: affected.ratingHits.length,
        folderTags: affected.tagHits.length,
        browseHistory: affected.browseHits.length,
        downloadHistory: affected.downloadHits.length,
        videoBookmarks: affected.bookmarkHits.length,
        videoCovers: affected.videoPaths.filter((p) => hasCover.has(p)).length,
        readingSessions: affected.sessionHits.length
    }))
}

/**
 * 统计移动 srcPath 会影响的关联记录条数（封面缓存仅统计已存在缓存的）
 */
const countAffected = async (srcPath: string): Promise<AffectedSummary> =>
    (await countAffectedBatch([srcPath]))[0]

/**
 * 路径迁移内核：将 srcPath（含子孙路径）的关联记录改写到 newFullPath 前缀下
 * （按记录原有前缀的分隔符风格输出，避免混合风格路径），返回各表实际迁移条数
 */
const migratePaths = async (srcPath: string, newFullPath: string): Promise<AffectedSummary> => {
    const d = await getDb()
    const old = trimSep(srcPath)
    const normOld = normalize(old)
    const newPrefixFs = newFullPath
    const newPrefixFwd = newFullPath.replaceAll('\\', '/')
    const prefixFor = (raw: string) =>
        raw.slice(0, old.length).includes('\\') ? newPrefixFs : newPrefixFwd

    const affected = await collectAffected(srcPath)
    const summary = emptySummary()

    // UPDATE OR REPLACE：新路径若已存在同路径的遗留记录（UNIQUE 约束），以本次迁移为准
    const rewrite = async (rows: RowWithPath[], sql: string): Promise<number> => {
        let count = 0
        for (const row of matchRows(rows, normOld)) {
            try {
                await d.run(sql, prefixFor(row.path) + row.path.slice(old.length), row.id)
                count++
            } catch (error) {
                console.warn(`路径迁移失败 (id=${row.id}, ${row.path}):`, error)
            }
        }
        return count
    }

    summary.favorites = await rewrite(affected.favHits, 'UPDATE OR REPLACE favorites SET fullPath = ? WHERE id = ?')
    summary.ratings = await rewrite(affected.ratingHits, 'UPDATE OR REPLACE ratings SET fullPath = ? WHERE id = ?')
    summary.folderTags = await rewrite(affected.tagHits, 'UPDATE OR REPLACE tags SET folderPath = ? WHERE id = ?')
    summary.browseHistory = await rewrite(affected.browseHits, 'UPDATE OR REPLACE browse_history SET fullPath = ? WHERE id = ?')
    summary.downloadHistory = await rewrite(affected.downloadHits, 'UPDATE OR REPLACE download_history SET fullPath = ? WHERE id = ?')
    summary.videoBookmarks = await rewrite(affected.bookmarkHits, 'UPDATE OR REPLACE video_bookmarks SET video_path = ? WHERE id = ?')
    summary.readingSessions = await rewrite(affected.sessionHits, 'UPDATE reading_sessions SET full_path = ? WHERE id = ?')

    // 视频封面缓存：按 md5(路径) 命名，直接重命名缓存文件，避免移动后重新截帧
    if (affected.videoPaths.length > 0) {
        try {
            const pairs = affected.videoPaths.map((p) => [p, prefixFor(p) + p.slice(old.length)])
            summary.videoCovers = (await ipcRenderer.invoke(
                'videoCover:renameByPaths',
                pairs
            )) as number
        } catch (error) {
            console.warn('迁移视频封面缓存失败:', error)
        }
    }

    return summary
}

/**
 * 移动完成后将关联记录从 srcPath 改写到 destFolderPath 下的新位置
 * （新路径拼法与 systemInterface.movePath 一致：path.join(destFolderPath, basename(srcPath))），
 * 返回各表实际迁移条数
 */
const migrateByMove = (srcPath: string, destFolderPath: string): Promise<AffectedSummary> =>
    migratePaths(srcPath, path.join(trimSep(destFolderPath), path.basename(trimSep(srcPath))))

/**
 * 重命名后同步关联记录：同目录改 basename（新路径拼法与 systemInterface.renamePath 一致）
 */
const migrateByRename = (srcPath: string, newName: string): Promise<AffectedSummary> =>
    migratePaths(srcPath, path.join(path.dirname(trimSep(srcPath)), newName.trim()))

export default {
    countAffected,
    countAffectedBatch,
    migrateByMove,
    migrateByRename
}
