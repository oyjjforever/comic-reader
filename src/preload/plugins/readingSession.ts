import sqlite from './sqlite'
import type { Database } from 'sqlite'

/**
 * 阅读会话统计埋点。
 *
 * 写入侧由阅读器组件驱动：打开作品 startSession、每 30s 可见性心跳
 * heartbeat（累计 active_seconds 顺带落盘）、关闭 endSession。
 * 读取侧供统计页做聚合查询，全部在 SQL 侧完成，按 local_date/local_hour
 * （插入时算好的本地口径）分组，不用 ISO/UTC 的 started_at 直接分组。
 */

const pad = (n: number): string => String(n).padStart(2, '0')

/** Date → 本地日期串 YYYY-MM-DD */
const toLocalDate = (d: Date): string =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** 今天往前推 n-1 天的本地日期串（n 天窗口含今天） */
const dateNDaysAgo = (n: number): string => {
    const d = new Date()
    d.setDate(d.getDate() - (n - 1))
    return toLocalDate(d)
}

/**
 * 插件内复用一条连接。心跳每 30s 调一次，若每次都 openDatabase() 会不断新开连接且从不关闭
 * （实测阅读器每开 1 小时涨约 5.5MB）。缓存 Promise 而不是连接：并发首调不会各开一条
 */
let dbPromise: Promise<Database> | null = null
const getDb = (): Promise<Database> => {
    if (!dbPromise) {
        dbPromise = sqlite.openDatabase().catch((error) => {
            dbPromise = null
            throw error
        })
    }
    return dbPromise
}

/**
 * 作品归一化键：统一分隔符并小写。同一部作品从不同入口打开时传入的路径风格不一致
 * （书架树是正斜杠，最近下载 / 浏览历史等库表记录是反斜杠），直接按 full_path 分组会被拆成两部
 */
const pathKey = (column: string): string => `LOWER(REPLACE(${column}, '\\', '/'))`

/**
 * 开始一次阅读会话
 * @returns 会话 ID；失败返回 null（统计失败不应影响阅读）
 */
const startSession = async (params: {
    module: string
    fullPath: string
    title: string
}): Promise<number | null> => {
    try {
        const db = await getDb()
        const now = new Date()
        const result = await db.run(
            `INSERT INTO reading_sessions
                (module, full_path, title, started_at, active_seconds, pages_read, local_date, local_hour)
             VALUES (?, ?, ?, ?, 0, 0, ?, ?)`,
            [params.module, params.fullPath, params.title, now.toISOString(), toLocalDate(now), now.getHours()]
        )
        return result.lastID ?? null
    } catch (error) {
        console.error('记录阅读会话失败:', error)
        return null
    }
}

/**
 * 心跳：更新累计时长与翻页数（前端传总量，幂等，崩溃最多丢一个心跳周期）
 */
const heartbeat = async (id: number, activeSeconds: number, pagesRead: number): Promise<void> => {
    try {
        const db = await getDb()
        await db.run(
            `UPDATE reading_sessions SET active_seconds = ?, pages_read = ? WHERE id = ?`,
            [Math.round(activeSeconds), Math.round(pagesRead), id]
        )
    } catch (error) {
        console.error('更新阅读心跳失败:', error)
    }
}

/**
 * 结束会话：补记最终累计值与结束时间
 */
const endSession = async (id: number, activeSeconds: number, pagesRead: number): Promise<void> => {
    try {
        const db = await getDb()
        await db.run(
            `UPDATE reading_sessions
             SET active_seconds = ?, pages_read = ?, ended_at = ?, ended_normally = 1
             WHERE id = ?`,
            [Math.round(activeSeconds), Math.round(pagesRead), new Date().toISOString(), id]
        )
    } catch (error) {
        console.error('结束阅读会话失败:', error)
    }
}

export type statsOverview = {
    totalSeconds: number
    totalSessions: number
    totalWorks: number
    totalPages: number
    todaySeconds: number
    last7DaysSeconds: number
    last30DaysSeconds: number
    longestSessionSeconds: number
    streakDays: number
    trackingSince: string | null
}

/** 总览数字：累计/今日/近7天/近30天时长、作品数、翻页数、连续天数 */
const getStatsOverview = async (): Promise<statsOverview> => {
    const empty: statsOverview = {
        totalSeconds: 0,
        totalSessions: 0,
        totalWorks: 0,
        totalPages: 0,
        todaySeconds: 0,
        last7DaysSeconds: 0,
        last30DaysSeconds: 0,
        longestSessionSeconds: 0,
        streakDays: 0,
        trackingSince: null
    }
    try {
        const db = await getDb()
        const totals = await db.get<{
            total_seconds: number | null
            total_sessions: number
            total_works: number
            total_pages: number | null
            longest: number | null
            since: string | null
        }>(
            `SELECT
                COALESCE(SUM(active_seconds), 0) AS total_seconds,
                COUNT(*) AS total_sessions,
                COUNT(DISTINCT ${pathKey('full_path')}) AS total_works,
                COALESCE(SUM(pages_read), 0) AS total_pages,
                COALESCE(MAX(active_seconds), 0) AS longest,
                MIN(local_date) AS since
             FROM reading_sessions`
        )
        const today = await db.get<{ seconds: number | null }>(
            `SELECT COALESCE(SUM(active_seconds), 0) AS seconds FROM reading_sessions WHERE local_date = ?`,
            [toLocalDate(new Date())]
        )
        const last7 = await db.get<{ seconds: number | null }>(
            `SELECT COALESCE(SUM(active_seconds), 0) AS seconds FROM reading_sessions WHERE local_date >= ?`,
            [dateNDaysAgo(7)]
        )
        const last30 = await db.get<{ seconds: number | null }>(
            `SELECT COALESCE(SUM(active_seconds), 0) AS seconds FROM reading_sessions WHERE local_date >= ?`,
            [dateNDaysAgo(30)]
        )
        // 连续天数：从今天（今天没读则从昨天起算）往回数连续有记录的天数
        const dates = await db.all<{ local_date: string }[]>(
            `SELECT DISTINCT local_date FROM reading_sessions
             WHERE local_date >= date('now', 'localtime', '-400 days')
             ORDER BY local_date DESC`
        )
        let streak = 0
        const dateSet = new Set(dates.map((d) => d.local_date))
        const cursor = new Date()
        if (!dateSet.has(toLocalDate(cursor))) {
            cursor.setDate(cursor.getDate() - 1)
        }
        while (dateSet.has(toLocalDate(cursor))) {
            streak++
            cursor.setDate(cursor.getDate() - 1)
        }
        return {
            totalSeconds: totals?.total_seconds ?? 0,
            totalSessions: totals?.total_sessions ?? 0,
            totalWorks: totals?.total_works ?? 0,
            totalPages: totals?.total_pages ?? 0,
            todaySeconds: today?.seconds ?? 0,
            last7DaysSeconds: last7?.seconds ?? 0,
            last30DaysSeconds: last30?.seconds ?? 0,
            longestSessionSeconds: totals?.longest ?? 0,
            streakDays: streak,
            trackingSince: totals?.since ?? null
        }
    } catch (error) {
        console.error('读取阅读统计总览失败:', error)
        return empty
    }
}

export type statsDaily = { date: string; seconds: number; works: number }

/** 近 n 天每日时长（含今天；缺天数补 0，保证图表横轴连续） */
const getStatsDaily = async (days: number): Promise<statsDaily[]> => {
    try {
        const db = await getDb()
        const startDate = dateNDaysAgo(days)
        const rows = await db.all<{ local_date: string; seconds: number; works: number }[]>(
            `SELECT local_date, COALESCE(SUM(active_seconds), 0) AS seconds,
                    COUNT(DISTINCT ${pathKey('full_path')}) AS works
             FROM reading_sessions WHERE local_date >= ?
             GROUP BY local_date`,
            [startDate]
        )
        const byDate = new Map(rows.map((r) => [r.local_date, r]))
        const result: statsDaily[] = []
        const cursor = new Date()
        cursor.setDate(cursor.getDate() - (days - 1))
        for (let i = 0; i < days; i++) {
            const key = toLocalDate(cursor)
            const row = byDate.get(key)
            result.push({ date: key, seconds: row?.seconds ?? 0, works: row?.works ?? 0 })
            cursor.setDate(cursor.getDate() + 1)
        }
        return result
    } catch (error) {
        console.error('读取每日阅读统计失败:', error)
        return []
    }
}

export type statsHourly = { hour: number; seconds: number }

/** 24 小时活跃时段分布（按会话开始时刻的本地小时聚合） */
const getStatsHourly = async (): Promise<statsHourly[]> => {
    try {
        const db = await getDb()
        const rows = await db.all<{ local_hour: number; seconds: number }[]>(
            `SELECT local_hour, COALESCE(SUM(active_seconds), 0) AS seconds
             FROM reading_sessions GROUP BY local_hour`
        )
        const byHour = new Map(rows.map((r) => [r.local_hour, r.seconds]))
        return Array.from({ length: 24 }, (_, h) => ({ hour: h, seconds: byHour.get(h) ?? 0 }))
    } catch (error) {
        console.error('读取时段分布失败:', error)
        return []
    }
}

export type statsWork = {
    title: string
    full_path: string
    module: string
    seconds: number
    sessions: number
    pages: number
    lastDate: string
}

/**
 * 作品排行（按归一化路径聚合，title 取该作品最近一次会话记录的值）
 * @param metric 排序口径：seconds=时长 sessions=次数 pages=翻页数
 */
const getStatsTopWorks = async (
    limit: number = 10,
    metric: 'seconds' | 'sessions' | 'pages' = 'seconds'
): Promise<statsWork[]> => {
    try {
        const db = await getDb()
        const orderColumn = metric === 'sessions' ? 'sessions' : metric === 'pages' ? 'pages' : 'seconds'
        return await db.all<statsWork[]>(
            `WITH top AS (
                 SELECT MAX(full_path) AS full_path,
                        MAX(module) AS module,
                        COALESCE(SUM(active_seconds), 0) AS seconds,
                        COUNT(*) AS sessions,
                        COALESCE(SUM(pages_read), 0) AS pages,
                        MAX(local_date) AS lastDate
                 FROM reading_sessions
                 GROUP BY ${pathKey('full_path')}
                 ORDER BY ${orderColumn} DESC
                 LIMIT ?
             )
             SELECT full_path,
                    (SELECT r2.title FROM reading_sessions r2
                      WHERE ${pathKey('r2.full_path')} = ${pathKey('top.full_path')}
                      ORDER BY r2.started_at DESC LIMIT 1) AS title,
                    module, seconds, sessions, pages, lastDate
             FROM top
             ORDER BY ${orderColumn} DESC`,
            [limit]
        )
    } catch (error) {
        console.error('读取作品排行失败:', error)
        return []
    }
}

export type statsModule = { module: string; seconds: number; sessions: number; works: number }

/** 模块构成（book/video 等各占多少时长） */
const getStatsModules = async (): Promise<statsModule[]> => {
    try {
        const db = await getDb()
        return await db.all<statsModule[]>(
            `SELECT module,
                    COALESCE(SUM(active_seconds), 0) AS seconds,
                    COUNT(*) AS sessions,
                    COUNT(DISTINCT ${pathKey('full_path')}) AS works
             FROM reading_sessions GROUP BY module ORDER BY seconds DESC`
        )
    } catch (error) {
        console.error('读取模块统计失败:', error)
        return []
    }
}

export default {
    startSession,
    heartbeat,
    endSession,
    getStatsOverview,
    getStatsDaily,
    getStatsHourly,
    getStatsTopWorks,
    getStatsModules
}
