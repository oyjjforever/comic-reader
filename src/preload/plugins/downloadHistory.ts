import sqlite from './sqlite'
import appData from './appData'
import type { Database } from 'sqlite'
import type { downloadHistory } from '../../typings/database'

export type downloadMonthlyStat = { month: string; count: number }

/**
 * 从设置中读取最近下载最大条数
 * @returns Promise<number> 最大条数，默认100
 */
const getMaxDownloadCount = async (): Promise<number> => {
    try {
        const settingStr = await appData.get('setting')
        if (settingStr) {
            const settingData = JSON.parse(settingStr)
            const count = Number(settingData.downloadMaxCount)
            if (Number.isFinite(count) && count > 0) {
                return count
            }
        }
    } catch (error) {
        console.error('读取最近下载最大条数设置失败:', error)
    }
    return 100
}

// ===== 下载按月累计（统计页"近 12 个月下载完成"的数据源，表结构见 sqlite.ts）=====
// download_history 是"最近下载"列表的数据源：会按设置裁剪最旧的记录，也能被整表清空，
// 拿它直接做统计时总数恒等于条数上限。累计表只增不改，列表的裁剪 / 删除 / 清空都不动它。
//
// 同步方式是按 id 水位线增量补算：把 id 大于水位的下载历史按月累加，再把水位推到最大 id。
//  - addDownloadHistory 内先补算再裁剪，且 id 自增不复用、裁剪只删最旧的行，
//    所以经本入口写入的记录不会在补算之前被裁掉；
//  - 不依赖写入方，HTTP 服务等其它入口写进来的记录会在下一次同步时补上；
//  - 一条记录只计入它首次出现的月份，重下同一路径（只刷新 created_at）不会追溯改写过去的月份。

/** app_data 中记录"已补算到的下载历史 id"的键 */
const DOWNLOAD_STATS_WATERMARK = 'downloadStatsWatermark'

const pad = (n: number): string => String(n).padStart(2, '0')

/** ISO 时间串 → 本地月份 YYYY-MM，无效时间返回 null（created_at 是 ISO/UTC，直接截取会把月初的下载算进上个月） */
const toLocalMonth = (iso: string): string | null => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

const getDownloadStatsWatermark = async (db: Database): Promise<number> => {
    const row = await db.get<{ value: string }>(
        'SELECT value FROM app_data WHERE key = ?',
        [DOWNLOAD_STATS_WATERMARK]
    )
    return Number(row?.value) || 0
}

/**
 * 把水位之后的下载历史补算进累计表（升级后首次调用即完成回填）
 * 失败只记日志、不抛出：不影响调用方，未补算的记录留待下次同步
 * @returns Promise<void>
 */
const syncDownloadStats = async (db: Database): Promise<void> => {
    try {
        const maxRow = await db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM download_history')
        const maxId = maxRow?.id || 0
        if (maxId <= (await getDownloadStatsWatermark(db))) return

        // 写事务：多开窗口 / HTTP 服务并发补算时，后到的一方在事务内重读到已推进的水位，不会重复累加
        await db.exec('BEGIN IMMEDIATE')
        try {
            const watermark = await getDownloadStatsWatermark(db)
            if (maxId > watermark) {
                const rows = await db.all<{ created_at: string; module: string }[]>(
                    'SELECT created_at, module FROM download_history WHERE id > ? AND id <= ?',
                    [watermark, maxId]
                )
                const counts = new Map<string, { month: string; module: string; count: number }>()
                for (const row of rows) {
                    const month = toLocalMonth(row.created_at)
                    if (!month) continue
                    const key = `${month}|${row.module}`
                    const entry = counts.get(key)
                    if (entry) entry.count++
                    else counts.set(key, { month, module: row.module, count: 1 })
                }
                for (const { month, module, count } of counts.values()) {
                    await db.run(
                        `INSERT INTO download_monthly_stats (month, module, count) VALUES (?, ?, ?)
                         ON CONFLICT (month, module) DO UPDATE SET count = count + excluded.count`,
                        [month, module, count]
                    )
                }
                await db.run(
                    'INSERT OR REPLACE INTO app_data (key, value) VALUES (?, ?)',
                    [DOWNLOAD_STATS_WATERMARK, String(maxId)]
                )
            }
            await db.exec('COMMIT')
        } catch (error) {
            await db.exec('ROLLBACK').catch(() => {})
            throw error
        }
    } catch (error) {
        console.error('同步下载统计失败:', error)
    }
}

/**
 * 添加下载历史记录
 * @param fullPath 文件/文件夹完整路径
 * @param module 模块类型，例如'jmtt'、'pixiv'或'twitter'
 * @returns Promise<boolean> 是否添加成功
 */
const addDownloadHistory = async (fullPath: string, module: string): Promise<boolean> => {
    try {
        // 空值防护：取消/失败/删除的任务可能以 undefined 路径调用，不落库
        if (!fullPath || typeof fullPath !== 'string' || !module) {
            console.warn('下载历史写入参数无效，已跳过:', fullPath, module)
            return false
        }
        const db = await sqlite.openDatabase()
        const now = new Date().toISOString()

        // 先检查是否已存在相同路径的记录，如果存在则更新时间
        const existingRecord = await db.get<downloadHistory>(
            'SELECT * FROM download_history WHERE fullPath = ? AND module = ?',
            [fullPath, module]
        )

        if (existingRecord) {
            // 更新现有记录的时间
            await db.run(
                'UPDATE download_history SET created_at = ? WHERE id = ?',
                [now, existingRecord.id]
            )
        } else {
            // 插入新记录
            await db.run(
                'INSERT INTO download_history (fullPath, module, created_at) VALUES (?, ?, ?)',
                [fullPath, module, now]
            )
        }

        // 新纪录补算进按月统计，须先于下面的裁剪
        await syncDownloadStats(db)

        // 清理超过100条的记录
        await cleanupOldDownloadHistory()

        return true
    } catch (error) {
        console.error('添加下载历史失败:', error)
        return false
    }
}

/**
 * 获取下载历史记录
 * @param limit 限制返回的记录数量，默认100
 * @param module 可选，指定模块类型过滤，例如'jmtt'、'pixiv'或'twitter'
 * @returns Promise<downloadHistory[]> 下载历史记录列表
 */
const getDownloadHistory = async (limit: number = 100, module?: string): Promise<downloadHistory[]> => {
    try {
        const db = await sqlite.openDatabase()
        let query = 'SELECT * FROM download_history ORDER BY created_at DESC LIMIT ?'
        let params: any[] = [limit]

        // 如果指定了模块类型，添加过滤条件
        if (module) {
            query = 'SELECT * FROM download_history WHERE module = ? ORDER BY created_at DESC LIMIT ?'
            params = [module, limit]
        }

        const history = await db.all<downloadHistory[]>(query, params)
        return history
    } catch (error) {
        console.error('获取下载历史失败:', error)
        return []
    }
}

/**
 * 获取按月下载完成数（统计页"近 12 个月下载完成"数据源）
 * @returns Promise<downloadMonthlyStat[]> 月份升序；只含有过记录的月份，其余由调用方按 0 补齐
 */
const getDownloadMonthlyStats = async (): Promise<downloadMonthlyStat[]> => {
    try {
        const db = await sqlite.openDatabase()
        // 升级后还没发生新下载时，统计页一打开即完成回填；其它入口写入的记录也在这里补算
        await syncDownloadStats(db)
        return await db.all<downloadMonthlyStat[]>(
            `SELECT month, SUM(count) AS count FROM download_monthly_stats GROUP BY month ORDER BY month`
        )
    } catch (error) {
        console.error('获取下载统计失败:', error)
        return []
    }
}

/**
 * 删除下载历史记录
 * @param id 记录ID
 * @returns Promise<boolean> 是否删除成功
 */
const deleteDownloadHistory = async (id: number): Promise<boolean> => {
    try {
        const db = await sqlite.openDatabase()
        const result = await db.run('DELETE FROM download_history WHERE id = ?', [id])
        return (result.changes || 0) > 0
    } catch (error) {
        console.error('删除下载历史失败:', error)
        return false
    }
}

/**
 * 清空所有下载历史记录
 * @param module 可选，指定模块类型，例如'jmtt'、'pixiv'或'twitter'
 * @returns Promise<boolean> 是否清空成功
 */
const clearDownloadHistory = async (module?: string): Promise<boolean> => {
    try {
        const db = await sqlite.openDatabase()
        let query = 'DELETE FROM download_history'
        let params: any[] = []
        
        if (module) {
            query += ' WHERE module = ?'
            params.push(module)
        }
        
        await db.run(query, params)
        return true
    } catch (error) {
        console.error('清空下载历史失败:', error)
        return false
    }
}

/**
 * 清理超过最大条数的旧记录
 * @param maxCount 可选，最大条数，不传则从设置中读取
 * @returns Promise<void>
 */
const cleanupOldDownloadHistory = async (maxCountParam?: number): Promise<void> => {
    try {
        const db = await sqlite.openDatabase()

        // 获取最大条数设置
        const maxCount = maxCountParam && maxCountParam > 0 ? maxCountParam : await getMaxDownloadCount()

        // 获取总记录数
        const countResult = await db.get<{ count: number }>(
            'SELECT COUNT(*) as count FROM download_history'
        )
        const totalCount = countResult?.count || 0

        // 如果超过最大条数，删除最旧的记录
        if (totalCount > maxCount) {
            const deleteCount = totalCount - maxCount
            await db.run(
                `DELETE FROM download_history 
         WHERE id IN (
           SELECT id FROM download_history 
           ORDER BY created_at ASC 
           LIMIT ?
         )`,
                [deleteCount]
            )
        }
    } catch (error) {
        console.error('清理旧下载历史失败:', error)
    }
}

export default {
    addDownloadHistory,
    getDownloadHistory,
    getDownloadMonthlyStats,
    deleteDownloadHistory,
    clearDownloadHistory,
    cleanupOldDownloadHistory
}