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

    /** App 内目录操作后的确定性补丁，返回该目录最新子目录列表 */
    rescanDir: (namespace: string, dirPath: string) =>
        ipcRenderer.invoke('tree-cache:rescan-dir', namespace, dirPath),

    /** 目录的子目录列表（FolderInfo 形状；未命中返回 null） */
    children: (namespace: string, dirPath: string) =>
        ipcRenderer.invoke('tree-cache:children', namespace, dirPath),

    /** 单目录元数据（fileCount/封面/类型；未命中返回 null） */
    lookup: (namespace: string, fullPath: string) =>
        ipcRenderer.invoke('tree-cache:lookup', namespace, fullPath),

    /** 树变更通知（watcher/refresh/校验后触发），返回退订函数 */
    onUpdated: (callback: (namespace: string) => void): (() => void) => {
        const handler = (_event: unknown, namespace: string) => callback(namespace)
        ipcRenderer.on('tree-cache:updated', handler)
        return () => ipcRenderer.removeListener('tree-cache:updated', handler)
    }
}
