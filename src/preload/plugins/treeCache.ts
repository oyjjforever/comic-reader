import { ipcRenderer } from 'electron'

/**
 * 目录树缓存 IPC 桥：主进程内存树的快照/查询/确定性补丁 + 变更通知。
 * 快照结构见 src/main/services/tree-cache.ts 的 TreeSnapshotData。
 */
export default {
    /** 读缓存文件并水合内存树（roots 不匹配/文件缺失返回 null） */
    load: (namespace: string, roots: string[]) =>
        ipcRenderer.invoke('tree-cache:load', namespace, roots),

    /** 全量复扫（首次建树/手动刷新） */
    refresh: (namespace: string, roots: string[]) =>
        ipcRenderer.invoke('tree-cache:refresh', namespace, roots),

    /** 当前内存快照（收到 updated 通知后重取） */
    get: (namespace: string) => ipcRenderer.invoke('tree-cache:get', namespace),

    /**
     * 作品计数（主进程内存树遍历，毫秒级）。树未加载时先读缓存文件水合；
     * 缓存未命中返回 null，调用方可触发 refresh，完成后有 updated 通知再取
     */
    workCounts: (namespace: string, roots: string[]) =>
        ipcRenderer.invoke('tree-cache:work-counts', namespace, roots),

    /**
     * App 内目录操作后的确定性补丁，返回该目录最新子目录列表。
     * noLeaf（书架口径）：过滤叶子 + 把"子目录全是叶子"的目录标成显示叶（isLeaf:true）
     */
    rescanDir: (namespace: string, dirPath: string, noLeaf?: boolean) =>
        ipcRenderer.invoke('tree-cache:rescan-dir', namespace, dirPath, noLeaf),

    /** 目录的子目录列表（FolderInfo 形状；未命中返回 null）。noLeaf 口径同 rescanDir */
    children: (namespace: string, dirPath: string, noLeaf?: boolean) =>
        ipcRenderer.invoke('tree-cache:children', namespace, dirPath, noLeaf),

    /** 树变更通知（watcher/refresh/校验后触发），返回退订函数 */
    onUpdated: (callback: (namespace: string) => void): (() => void) => {
        const handler = (_event: unknown, namespace: string) => callback(namespace)
        ipcRenderer.on('tree-cache:updated', handler)
        return () => ipcRenderer.removeListener('tree-cache:updated', handler)
    }
}
