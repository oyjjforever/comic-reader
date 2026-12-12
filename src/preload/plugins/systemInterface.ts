import { exec } from 'child_process'
import fs from 'fs/promises'
import { createReadStream, createWriteStream } from 'fs'
import path from 'path'
import { ipcRenderer } from 'electron'
import FileUtils from './file'

function openExplorer(path: string) {
    path = path.replaceAll('/', '\\')
    exec(`explorer /select,"${path}"`);
}

/** 站点白名单（部署配置）：主进程启动时读取 resources/config/site-whitelist.json，
 *  空数组表示不限制 */
function getSiteWhitelist(): Promise<string[]> {
    return ipcRenderer.invoke('site:getWhitelist')
}

/** 站点 webview 管制：弹窗一律拒绝（站点域名内的改为当前页跳转），站外导航一律拦截。
 *  guestId 取自 <webview>.getWebContentsId()，须在 webview 的 did-attach 之后调用 */
function restrictSiteGuest(guestId: number, allowedHosts: string[]): Promise<boolean> {
    return ipcRenderer.invoke('site:restrict-guest', guestId, allowedHosts)
}
function unzip(path: string) {
    // const fileName = FileUtils.getFileNameWithoutExtension(path)
    exec(`7z x ${path} -o${FileUtils}`);
}

/** 删除作品：文件与目录通用（rm -rf 语义，递归删除目录、直接删除文件） */
async function deleteFolder(folderPath: string): Promise<boolean> {
    try {
        // fs.rm 对文件与目录均适用，无需区分类型（视频作品是单文件）
        await fs.rm(folderPath, { recursive: true, force: true });
        return true;
    } catch (error) {
        console.error('Failed to delete:', error);
        return false;
    }
}

/** 仅删除空文件夹：先 readdir 校验，rmdir 本身也只允许空目录（双保险） */
async function deleteFolderIfEmpty(folderPath: string): Promise<{ success: boolean; error?: string }> {
    try {
        const stats = await fs.stat(folderPath);
        if (!stats.isDirectory()) {
            throw new Error('路径不是文件夹');
        }
        const entries = await fs.readdir(folderPath);
        if (entries.length > 0) {
            throw new Error('文件夹不为空，只能删除空文件夹');
        }
        await fs.rmdir(folderPath);
        return { success: true };
    } catch (error) {
        console.error('Failed to delete empty folder:', error);
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

async function createFolder(parentPath: string, folderName: string): Promise<{ success: boolean; error?: string }> {
    try {
        const stats = await fs.stat(parentPath);
        if (!stats.isDirectory()) {
            throw new Error('父路径不是文件夹');
        }
        // Windows 文件名非法字符
        if (/[\\/:*?"<>|]/.test(folderName)) {
            throw new Error('文件夹名称包含非法字符 \\ / : * ? " < > |');
        }
        const newPath = path.join(parentPath, folderName);
        const exists = await fs.stat(newPath).then(() => true, () => false);
        if (exists) {
            throw new Error('同名文件夹已存在');
        }
        await fs.mkdir(newPath);
        return { success: true };
    } catch (error) {
        console.error('Failed to create folder:', error);
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

interface CopyProgress {
    bytes: number
    totalBytes: number
}

/**
 * 流式复制（兼容单文件/目录），跨盘移动时用于上报字节级进度
 * 进度回调按 ~100ms 节流
 */
async function copyWithProgress(
    srcPath: string,
    destPath: string,
    onProgress?: (p: CopyProgress) => void
): Promise<void> {
    const stat = await fs.stat(srcPath);
    const files: Array<{ src: string; dest: string; size: number }> = [];
    if (stat.isFile()) {
        files.push({ src: srcPath, dest: destPath, size: stat.size });
    } else {
        const walk = async (dir: string, rel: string): Promise<void> => {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const src = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    await walk(src, rel ? path.join(rel, entry.name) : entry.name);
                } else if (entry.isFile()) {
                    const fileStat = await fs.stat(src);
                    files.push({ src, dest: path.join(destPath, rel, entry.name), size: fileStat.size });
                }
            }
        };
        await walk(srcPath, '');
    }

    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    let copiedBytes = 0;
    let lastReport = 0;
    const report = (force = false) => {
        if (!onProgress) return;
        const now = Date.now();
        if (force || now - lastReport >= 100) {
            lastReport = now;
            onProgress({ bytes: copiedBytes, totalBytes });
        }
    };

    for (const file of files) {
        await fs.mkdir(path.dirname(file.dest), { recursive: true });
        await new Promise<void>((resolve, reject) => {
            const rs = createReadStream(file.src);
            const ws = createWriteStream(file.dest);
            let settled = false;
            const fail = (err: Error) => {
                if (!settled) {
                    settled = true;
                    rs.destroy();
                    ws.destroy();
                    reject(err);
                }
            };
            rs.on('data', (chunk: string | Buffer) => {
                copiedBytes += chunk.length;
                report();
            });
            rs.on('error', fail);
            ws.on('error', fail);
            ws.on('close', () => {
                if (!settled) {
                    settled = true;
                    resolve();
                }
            });
            rs.pipe(ws);
        });
        report(true);
    }
    report(true);
}

async function movePath(
    srcPath: string,
    destFolderPath: string,
    onProgress?: (p: CopyProgress) => void
): Promise<{ success: boolean; error?: string }> {
    try {
        const destStats = await fs.stat(destFolderPath);
        if (!destStats.isDirectory()) {
            throw new Error('目标路径不是文件夹');
        }
        // 不允许移动到自身或自身的子目录下
        const normalizedSrc = path.resolve(srcPath) + path.sep;
        if (path.resolve(destFolderPath).startsWith(normalizedSrc)) {
            throw new Error('不能移动到自身或其子目录下');
        }
        // 源与目标在同一目录时无需移动
        if (path.dirname(path.resolve(srcPath)) === path.resolve(destFolderPath)) {
            throw new Error('作品已在目标文件夹中');
        }
        const baseName = path.basename(srcPath);
        const destPath = path.join(destFolderPath, baseName);
        const exists = await fs.stat(destPath).then(() => true, () => false);
        if (exists) {
            throw new Error(`目标位置已存在同名项: ${baseName}`);
        }
        try {
            // 同盘 rename 瞬时完成，无进度可报
            await fs.rename(srcPath, destPath);
            onProgress?.({ bytes: 1, totalBytes: 1 });
        } catch (err: any) {
            if (err.code === 'EXDEV') {
                // 跨盘移动：流式复制（带字节级进度）后删除源
                await copyWithProgress(srcPath, destPath, onProgress);
                await fs.rm(srcPath, { recursive: true, force: true });
            } else {
                throw err;
            }
        }
        return { success: true };
    } catch (error) {
        console.error('Failed to move:', error);
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

/** 递归统计路径列表的文件数与总大小（文件本身计 1，目录计其下所有文件；不统计空目录本身） */
async function countFiles(paths: string[]): Promise<{ count: number; size: number }> {
    let count = 0;
    let size = 0;
    const walk = async (p: string): Promise<void> => {
        let stat;
        try {
            stat = await fs.stat(p);
        } catch {
            return; // 路径不可访问时跳过
        }
        if (!stat.isDirectory()) {
            count++;
            size += stat.size;
            return;
        }
        const entries = await fs.readdir(p, { withFileTypes: true });
        await Promise.all(
            entries.map(async (entry) => {
                const child = path.join(p, entry.name);
                if (entry.isDirectory()) {
                    await walk(child);
                } else {
                    count++;
                    try {
                        const childStat = await fs.stat(child);
                        size += childStat.size;
                    } catch {
                        // 无法 stat 的文件只计数不计大小
                    }
                }
            })
        );
    };
    await Promise.all(paths.map((p) => walk(p)));
    return { count, size };
}

/**
 * 批量版 countFiles：逐路径统计，结果与入参一一对应。
 * 限并发（同时最多 8 个路径）——全选 / 只移动子文件夹一次带上几百个路径，
 * 全放开会同时发起上万次 stat。目录不可读的保持 0（移动阶段会逐项报失败）
 */
async function countFilesBatch(paths: string[]): Promise<Array<{ count: number; size: number }>> {
    const results = paths.map(() => ({ count: 0, size: 0 }));
    let cursor = 0;
    await Promise.all(
        Array.from({ length: Math.min(8, paths.length) }, async () => {
            while (cursor < paths.length) {
                const i = cursor++;
                try {
                    results[i] = await countFiles([paths[i]]);
                } catch {
                    /* 路径不可访问：跳过 */
                }
            }
        })
    );
    return results;
}

/** 目录的直接子文件夹名称（只看一层，不含文件）。移动弹窗的「只移动子文件夹」用：
 *  移动对象以磁盘现状为准，不走树缓存（缓存补丁有防抖延迟，网络盘没有 watcher） */
async function listSubfolders(
    folderPath: string
): Promise<{ success: boolean; names?: string[]; error?: string }> {
    try {
        const stats = await fs.stat(folderPath);
        if (!stats.isDirectory()) {
            throw new Error('路径不是文件夹');
        }
        const entries = await fs.readdir(folderPath, { withFileTypes: true });
        const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
        return { success: true, names };
    } catch (error) {
        console.error('Failed to list subfolders:', error);
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

/** 重命名（同目录改名，文件与目录通用），返回新路径 */
async function renamePath(
    srcPath: string,
    newName: string
): Promise<{ success: boolean; newPath?: string; error?: string }> {
    try {
        const trimmed = newName.trim();
        if (!trimmed) {
            throw new Error('名称不能为空');
        }
        // 与 createFolder 相同的 Windows 非法字符校验
        if (/[\\/:*?"<>|]/.test(trimmed)) {
            throw new Error('名称包含非法字符 \\ / : * ? " < > |');
        }
        const old = srcPath.replace(/[\\/]+$/, '');
        const destPath = path.join(path.dirname(old), trimmed);
        if (destPath === old) {
            throw new Error('名称未变化');
        }
        const exists = await fs.stat(destPath).then(() => true, () => false);
        if (exists) {
            throw new Error(`目标位置已存在同名项: ${trimmed}`);
        }
        // 同目录改名不会跨盘，rename 原子完成
        await fs.rename(old, destPath);
        return { success: true, newPath: destPath };
    } catch (error) {
        console.error('Failed to rename:', error);
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

export default {
    openExplorer,
    unzip,
    deleteFolder,
    deleteFolderIfEmpty,
    createFolder,
    movePath,
    renamePath,
  countFiles,
  countFilesBatch,
  listSubfolders,
  getSiteWhitelist,
    restrictSiteGuest
}