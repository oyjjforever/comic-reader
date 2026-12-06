import sqlite3 from 'sqlite3'
import { Database, open } from 'sqlite'
import fs from 'fs'
import path from 'path'
import os from 'os'

let db: Database<sqlite3.Database, sqlite3.Statement> | null = null

/**
 * @description: 打开数据库，并保存链接到全局变量
 * @return {Promise<void>} Promise
 */
const openDatabase = (): Promise<Database<sqlite3.Database, sqlite3.Statement>> => {
    return new Promise(async (resolve, reject) => {
        // 计算用户数据目录，并确保存在（优先使用 Windows 的 %APPDATA%/漫画阅读器；其它平台使用 ~/<.comic-reader>）
        const productName = '漫画阅读器'
        const appDataDir =
            process.platform === 'win32'
                ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), productName)
                : path.join(os.homedir(), '.comic-reader')

        if (!fs.existsSync(appDataDir)) {
            fs.mkdirSync(appDataDir, { recursive: true })
        }
        const dbPath = path.join(appDataDir, 'database.db')

        try {
            db = await open({
                filename: dbPath,
                driver: sqlite3.Database
            })

            await createTable()

            resolve(db)
        } catch (error) {
            reject(error)
        }
    })
}
async function hasCol(table: string, name: string) {
    const cols = await db?.all<{ name: string }[]>(`PRAGMA table_info('${table}')`)
    return Array.isArray(cols) && cols.some((c: any) => c.name === name)
}

/**
 * 下载按月累计表建表语句：本地月份 × 站点 × 类型 → 部数。
 * 单独导出：downloadHistory.ts 把旧口径（没有站点维度）的表升级时要按它重建
 */
export const DOWNLOAD_MONTHLY_STATS_DDL = `
    CREATE TABLE IF NOT EXISTS download_monthly_stats (
        month TEXT NOT NULL,
        site TEXT NOT NULL DEFAULT '',
        module TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (month, site, module)
    )
`

/**
 * @description: 创建表
 */
const createTable = async () => {
    // 创建App数据表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS app_data (
            key TEXT PRIMARY KEY,
            value TEXT
        )
    `)

    // 创建收藏表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS favorites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fullPath TEXT NOT NULL UNIQUE,
            module TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    `)
    if (!await hasCol('favorites', 'tags')) {
        db?.exec(`
            ALTER TABLE favorites ADD COLUMN tags TEXT
        `)
    }

    // 先删除旧的tags表
    // db?.exec(`DROP TABLE IF EXISTS tags`)

    // 创建新的标签表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'normal',
            folderPath TEXT,
            namespace TEXT NOT NULL DEFAULT 'default',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            UNIQUE(label, namespace)
        )
    `)

    // 创建视频时间点收藏表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS video_bookmarks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_path TEXT NOT NULL,
            time_point REAL NOT NULL,
            title TEXT,
            description TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(video_path, time_point)
        )
    `)

    // 创建浏览历史表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS browse_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fullPath TEXT NOT NULL,
            module TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    `)

    // 创建下载历史表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS download_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fullPath TEXT NOT NULL,
            module TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    `)
    // 下载来源站点（jmtt / 4khd / pornhub …）：统计页按站点区分下载量。module 记的是类型（book / video），不是站点
    if (!await hasCol('download_history', 'site')) {
        db?.exec(`ALTER TABLE download_history ADD COLUMN site TEXT`)
    }

    // 下载按月累计表（统计页"近 12 个月下载完成"的数据源），month 为本地月份 YYYY-MM。
    // download_history 是"最近下载"列表的数据源：会按设置裁剪最旧的记录，也能被整表清空，
    // 拿它做统计总数恒等于条数上限，故另记这张不裁剪、不随列表增删的累计表。
    // site 为空串表示站点未知（加站点记录之前的下载）。
    // 读写逻辑见 downloadHistory.ts。
    db?.exec(DOWNLOAD_MONTHLY_STATS_DDL)

    // 创建番茄短剧书架表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS fanqie_shelf (
            book_id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            subtitle TEXT,
            abstract TEXT,
            cover_url TEXT,
            episode_count INTEGER,
            tag_text TEXT,
            tag_colors TEXT,
            last_episode_index INTEGER,
            last_time REAL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )
    `)

    if (!await hasCol('fanqie_shelf', 'seasons')) {
        db?.exec(`ALTER TABLE fanqie_shelf ADD COLUMN seasons TEXT`)
    }
    if (!await hasCol('fanqie_shelf', 'last_season_id')) {
        db?.exec(`ALTER TABLE fanqie_shelf ADD COLUMN last_season_id TEXT`)
    }

    // 创建评分表
    db?.exec(`
        CREATE TABLE IF NOT EXISTS ratings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fullPath TEXT NOT NULL,
            module TEXT NOT NULL,
            rating REAL NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(fullPath, module)
        )
    `)

    // 创建阅读会话表（统计埋点）：一次打开到关闭一行，append-only 不裁剪。
    // 时长只认 active_seconds（前端可见性心跳累计），ended_at 仅标记正常关闭，
    // 崩溃/杀进程留下的空 ended_at 行同样有效（心跳每 30s 已落盘，最多丢 30s）。
    // local_date/local_hour 是插入时的本地日期与小时（started_at 为 ISO/UTC，
    // 直接按它分组会把东八区的阅读算到前一天，故冗余存本地口径供聚合）。
    db?.exec(`
        CREATE TABLE IF NOT EXISTS reading_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            module TEXT NOT NULL,
            full_path TEXT NOT NULL,
            title TEXT,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            active_seconds INTEGER NOT NULL DEFAULT 0,
            pages_read INTEGER NOT NULL DEFAULT 0,
            local_date TEXT NOT NULL,
            local_hour INTEGER NOT NULL,
            ended_normally INTEGER NOT NULL DEFAULT 0
        )
    `)
    db?.exec(`CREATE INDEX IF NOT EXISTS idx_reading_sessions_date ON reading_sessions (local_date)`)
    db?.exec(`CREATE INDEX IF NOT EXISTS idx_reading_sessions_path ON reading_sessions (full_path)`)
}

export default {
    openDatabase,
}