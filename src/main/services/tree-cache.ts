import { app } from 'electron'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import log from '../../utils/log'

/**
 * 目录树缓存服务（主进程）。
 *
 * 一次递归 readdir 建整棵目录树（目录骨架 + 每目录的 fileCount/封面/内容类型），
 * 常驻内存 + 落盘 userData/tree-cache/<namespace>.json；fs.watch 递归监听实时增量，
 * 外部（资源管理器）建/删/改名/移动文件夹半秒内补丁进内存树。
 * 内存树是唯一真相源；查询接口（children）供目录树/全量树快速取数
 * （右侧网格列表不缓存，走各处原有实时链路），打开作品仍走原有实时校验，
 * 本服务只做展示索引。
 *
 * 扩展名清单与 determineMediaType 逻辑镜像自 src/preload/plugins/media.ts，
 * 保证 contentType / 封面口径与 getFolderInfo 一致（改动需两处同步）。
 */

// ===== 与 media.ts 保持一致的口径 =====
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico']
const VIDEO_EXTENSIONS = [
    '.mp4',
    '.avi',
    '.mov',
    '.mkv',
    '.wmv',
    '.flv',
    '.webm',
    '.m4v',
    '.ogg',
    '.ogv'
]

/** 与 media.sortFiles 名称排序一致的 Natural Sort（仅用于文件序=封面首图选择） */
const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })

/**
 * 目录显示序：复刻旧实时链路（NTFS readdir / fast-glob）的感知顺序——
 * 大小写折叠后按码位比较。中文按码位（非拼音），数字按字符（非数值，12x<3x）。
 * 勿换 naturalCompare（zh-CN collation 会把中文排成拼音序，用户感知大变）。
 */
const ntfsCompare = (a: string, b: string) => {
    const fa = a.toUpperCase()
    const fb = b.toUpperCase()
    return fa < fb ? -1 : fa > fb ? 1 : 0
}

/** extName → contentType（镜像 determineMediaType；fileExts 为带点的全小写扩展名，无扩展名为 ''） */
function determineContentType(fileExts: string[]): string {
    if (fileExts.length === 0) return 'empty'
    const extSet = new Set(fileExts)
    const imageCount = fileExts.filter((e) => IMAGE_EXTENSIONS.includes(e)).length
    const videoCount = fileExts.filter((e) => VIDEO_EXTENSIONS.includes(e)).length
    if (imageCount === fileExts.length && imageCount > 0) return 'image'
    if (videoCount === fileExts.length && videoCount > 0) return 'video'
    if (extSet.size > 1) return 'mixed'
    if (extSet.size === 1) return Array.from(extSet)[0].slice(1)
    return 'unknown'
}

const isImageExt = (e: string) => IMAGE_EXTENSIONS.includes(e)

/** 目录自身文件里的图片 / 视频个数（与 determineContentType 用同一份扩展名清单） */
function countMediaFiles(fileExts: string[]): { imageCount: number; videoCount: number } {
    let imageCount = 0
    let videoCount = 0
    for (const e of fileExts) {
        if (isImageExt(e)) imageCount++
        else if (VIDEO_EXTENSIONS.includes(e)) videoCount++
    }
    return { imageCount, videoCount }
}

// ===== 类型 =====

/** 内存树节点（childPaths 由扫描/补丁维护，不序列化——可由 fullPath 父子关系推导） */
interface TreeNode {
    fullPath: string
    name: string
    isLeaf: boolean
    mtimeMs: number
    fileCount: number
    /** 目录自身直接包含的图片 / 视频文件数（作品计数用，不含子目录里的） */
    imageCount: number
    videoCount: number
    coverPath: string | null
    contentType: string
    childPaths: string[]
}

/** 序列化节点（扁平数组元素） */
export interface SnapshotNode {
    p: string
    n: string
    l: number
    m: number
    f: number
    /** 图片 / 视频文件数（v2 起；见 CACHE_VERSION） */
    i: number
    v: number
    c: string | null
    ct: string
}

/** 发给渲染进程的快照（扁平数组，渲染侧按路径前缀自行挂父子） */
export interface TreeSnapshotData {
    version: number
    namespace: string
    roots: string[]
    builtAt: string
    nodes: SnapshotNode[]
}

/**
 * 缓存文件版本。2：节点增加图片 / 视频文件数（i / v）。版本不符的缓存文件直接作废，
 * 下次访问时全量重扫一次再落盘——不这样做的话旧节点没有这两个数，作品计数会偏小
 */
const CACHE_VERSION = 2

interface NamespaceTree {
    namespace: string
    roots: string[]
    userDataDir: string
    nodes: Map<string, TreeNode>
    watchers: fs.FSWatcher[]
    /** watcher 事件聚头的待补丁目录 */
    pendingDirs: Set<string>
    watchTimer: NodeJS.Timeout | null
    persistTimer: NodeJS.Timeout | null
    verifyTimer: NodeJS.Timeout | null
    dirty: boolean
    /** 启动后台校验是否已执行过（每次运行一次） */
    verified: boolean
}

const SCAN_CONCURRENCY = 12
const WATCH_DEBOUNCE_MS = 400
const PERSIST_DEBOUNCE_MS = 3000
const VERIFY_DELAY_MS = 3000

const store = new Map<string, NamespaceTree>()

/** 树变化通知（渲染进程），由 main/index.ts 注册 */
let notifier: ((namespace: string) => void) | null = null
export function setNotifier(fn: (namespace: string) => void): void {
    notifier = fn
}

// ===== 基础工具 =====

/** 路径归一：统一反斜杠 + 去尾部分隔符（Windows 口径） */
function norm(p: string): string {
    const normalized = path.normalize(p)
    return normalized.length > 1 ? normalized.replace(/[\\/]+$/, '') : normalized
}

function basename(p: string): string {
    const n = norm(p)
    const idx = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/'))
    return idx > 0 ? n.slice(idx + 1) : n
}

function dirname(p: string): string {
    const n = norm(p)
    const idx = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/'))
    return idx > 0 ? n.slice(0, idx) : ''
}

const isUNCPath = (p: string) => p.startsWith('\\\\') || p.startsWith('//')

interface DirEntries {
    dirNames: string[]
    fileExts: string[]
    fileNames: string[]
}

/** readdir 一次：目录名 + 文件扩展名/名称（目录按 NTFS 显示序、文件按自然序供封面取首图） */
async function readDirEntries(dirPath: string): Promise<DirEntries> {
    const items = await fsp.readdir(dirPath, { withFileTypes: true })
    const dirNames: string[] = []
    const files: { name: string; ext: string }[] = []
    for (const item of items) {
        if (item.isDirectory()) {
            dirNames.push(item.name)
        } else if (item.isFile()) {
            files.push({ name: item.name, ext: path.extname(item.name).toLowerCase() })
        }
    }
    dirNames.sort(ntfsCompare)
    files.sort((a, b) => naturalCompare(a.name, b.name))
    return { dirNames, fileExts: files.map((f) => f.ext), fileNames: files.map((f) => f.name) }
}

/** 单目录扫描：readdir 一次得出节点全部元数据（isLeaf/封面/类型免费得出） */
async function scanNode(dirPath: string): Promise<TreeNode | null> {
    try {
        const [entries, stat] = await Promise.all([readDirEntries(dirPath), fsp.stat(dirPath)])
        const firstImage = entries.fileNames.find((n) => isImageExt(path.extname(n).toLowerCase()))
        const media = countMediaFiles(entries.fileExts)
        return {
            fullPath: dirPath,
            name: basename(dirPath),
            isLeaf: entries.dirNames.length === 0,
            mtimeMs: stat.mtimeMs,
            fileCount: entries.fileNames.length,
            imageCount: media.imageCount,
            videoCount: media.videoCount,
            coverPath: firstImage ? path.join(dirPath, firstImage) : null,
            contentType: determineContentType(entries.fileExts),
            childPaths: entries.dirNames.map((d) => path.join(dirPath, d))
        }
    } catch {
        return null // 目录消失/无权限：跳过
    }
}

/** 限并发任务池 */
async function runPool(tasks: (() => Promise<unknown>)[], concurrency: number): Promise<void> {
    let cursor = 0
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
        while (cursor < tasks.length) {
            const task = tasks[cursor++]
            await task()
        }
    })
    await Promise.all(workers)
}

/** 从起点递归整树扫描（BFS 分层并发），nodes 表增量填充（含起点自身） */
async function scanSubtree(starts: string[], nodes: Map<string, TreeNode>): Promise<void> {
    let level = starts.filter((p) => !nodes.has(p))
    let depth = 0
    while (level.length > 0 && depth < 64) {
        const nextLevel: string[] = []
        await runPool(
            level.map((dirPath) => async () => {
                if (nodes.has(dirPath)) return
                const node = await scanNode(dirPath)
                if (!node) return
                nodes.set(node.fullPath, node)
                nextLevel.push(...node.childPaths)
            }),
            SCAN_CONCURRENCY
        )
        level = nextLevel.filter((p) => !nodes.has(p))
        depth++
    }
}

// ===== 序列化 =====

function serialize(tree: NamespaceTree): TreeSnapshotData {
    const nodes: SnapshotNode[] = []
    for (const node of tree.nodes.values()) {
        nodes.push({
            p: node.fullPath,
            n: node.name,
            l: node.isLeaf ? 1 : 0,
            m: Math.round(node.mtimeMs),
            f: node.fileCount,
            i: node.imageCount,
            v: node.videoCount,
            c: node.coverPath,
            ct: node.contentType
        })
    }
    return {
        version: CACHE_VERSION,
        namespace: tree.namespace,
        roots: tree.roots,
        builtAt: new Date().toISOString(),
        nodes
    }
}

function cacheFilePath(namespace: string, userDataDir: string): string {
    return path.join(userDataDir, 'tree-cache', `${namespace}.json`)
}

async function persist(tree: NamespaceTree): Promise<void> {
    try {
        const file = cacheFilePath(tree.namespace, tree.userDataDir)
        await fsp.mkdir(path.dirname(file), { recursive: true })
        const data = JSON.stringify(serialize(tree))
        const tmp = `${file}.tmp`
        await fsp.writeFile(tmp, data, 'utf-8')
        await fsp.rename(tmp, file) // 原子替换，不留半截文件
        tree.dirty = false
    } catch (e) {
        log.warn('[TreeCache] 落盘失败:', tree.namespace, e)
    }
}

function schedulePersist(tree: NamespaceTree): void {
    tree.dirty = true
    if (tree.persistTimer) clearTimeout(tree.persistTimer)
    tree.persistTimer = setTimeout(() => {
        tree.persistTimer = null
        if (tree.dirty) void persist(tree)
    }, PERSIST_DEBOUNCE_MS)
}

/** 读缓存文件 → 快照；文件缺失/损坏/版本不符返回 null */
function readCacheFile(namespace: string, userDataDir: string): TreeSnapshotData | null {
    try {
        const file = cacheFilePath(namespace, userDataDir)
        if (!fs.existsSync(file)) return null
        const data = JSON.parse(fs.readFileSync(file, 'utf-8'))
        if (data?.version !== CACHE_VERSION || !Array.isArray(data.nodes) || !Array.isArray(data.roots)) {
            return null
        }
        return data as TreeSnapshotData
    } catch (e) {
        log.warn('[TreeCache] 缓存文件读取失败:', namespace, e)
        return null
    }
}

/** 快照 → 内存树（childPaths 按父路径重挂） */
function hydrate(snapshot: TreeSnapshotData, namespace: string, userDataDir: string): NamespaceTree {
    const nodes = new Map<string, TreeNode>()
    const tree: NamespaceTree = {
        namespace,
        roots: snapshot.roots.map(norm),
        userDataDir,
        nodes,
        watchers: [],
        pendingDirs: new Set(),
        watchTimer: null,
        persistTimer: null,
        verifyTimer: null,
        dirty: false,
        verified: false
    }
    for (const s of snapshot.nodes) {
        const fullPath = norm(s.p)
        nodes.set(fullPath, {
            fullPath,
            name: s.n,
            isLeaf: !!s.l,
            mtimeMs: s.m,
            fileCount: s.f,
            imageCount: s.i || 0,
            videoCount: s.v || 0,
            coverPath: s.c,
            contentType: s.ct,
            childPaths: [] // 二次填充
        })
    }
    for (const node of nodes.values()) {
        const parent = dirname(node.fullPath)
        if (nodes.has(parent)) nodes.get(parent)!.childPaths.push(node.fullPath)
    }
    for (const node of nodes.values()) {
        node.childPaths.sort(ntfsCompare)
    }
    return tree
}

// ===== watcher 与增量补丁 =====

function startWatchers(tree: NamespaceTree): void {
    stopWatchers(tree)
    for (const root of tree.roots) {
        if (isUNCPath(root)) continue // 网络盘 recursive watch 不可靠，退化为手动刷新
        try {
            const watcher = fs.watch(root, { recursive: true }, (_eventType, filename) => {
                onWatchEvent(tree, root, filename)
            })
            watcher.on('error', (e) => {
                log.warn('[TreeCache] watcher 出错，降级为手动刷新:', root, e)
                stopWatchers(tree)
            })
            tree.watchers.push(watcher)
        } catch (e) {
            log.warn('[TreeCache] watcher 启动失败:', root, e)
        }
    }
}

function stopWatchers(tree: NamespaceTree): void {
    for (const w of tree.watchers) {
        try {
            w.close()
        } catch {
            /* 已关闭 */
        }
    }
    tree.watchers = []
}

function onWatchEvent(tree: NamespaceTree, root: string, filename: fs.PathLike | null): void {
    let rel = ''
    try {
        rel =
            filename == null
                ? ''
                : typeof filename === 'string'
                  ? filename
                  : filename.toString('utf8')
    } catch {
        return
    }
    // 事件落在哪个目录，补哪个目录（filename 可带子路径，也可能为 null = 根目录本身）
    const affected = rel ? dirname(path.join(root, rel)) : norm(root)
    tree.pendingDirs.add(norm(affected))
    if (tree.watchTimer) clearTimeout(tree.watchTimer)
    tree.watchTimer = setTimeout(() => {
        tree.watchTimer = null
        void flushPatches(tree)
    }, WATCH_DEBOUNCE_MS)
}

/** 批量补丁：父目录优先（先挂上新子树，后续事件命中已注册节点） */
async function flushPatches(tree: NamespaceTree): Promise<void> {
    if (tree.pendingDirs.size === 0) return
    const pending = [...tree.pendingDirs].sort(
        (a, b) => a.split(/[\\/]/).length - b.split(/[\\/]/).length
    )
    tree.pendingDirs.clear()
    const done = new Set<string>()
    let changed = false
    for (const dir of pending) {
        if (done.has(dir)) continue
        const target = resolvePatchTarget(tree, dir)
        if (!target) continue
        changed = (await patchDir(tree, target, done)) || changed
    }
    if (changed) {
        schedulePersist(tree)
        notifier?.(tree.namespace)
    }
}

/** 事件路径 → 应补丁的目录：优先自身在树中，其次父目录在（新增/删除落在父目录） */
function resolvePatchTarget(tree: NamespaceTree, dir: string): string | null {
    if (tree.nodes.has(dir) || tree.roots.includes(dir)) return dir
    const parent = dirname(dir)
    if (tree.nodes.has(parent) || tree.roots.includes(parent)) return parent
    return null
}

/**
 * 补丁单目录：readdir 一次，diff 出新增/删除/变更的子目录。
 * 新增子目录整棵递归扫描；存续子目录 mtime 变了递归 patchDir（新孙目录也会注册，
 * 同批事件的重复命中由 done 去重）。入口 mtime 短路：目录未变直接跳过。
 * 返回是否有变化。
 */
async function patchDir(tree: NamespaceTree, dirPath: string, done: Set<string>): Promise<boolean> {
    if (done.has(dirPath)) return false
    done.add(dirPath)
    let stat: fs.Stats
    try {
        stat = await fsp.stat(dirPath)
    } catch {
        // 目录消失：从树中剪掉整棵子树
        if (tree.nodes.has(dirPath) || tree.roots.includes(dirPath)) {
            pruneSubtree(tree, dirPath)
            return true
        }
        return false
    }
    const old = tree.nodes.get(dirPath)
    if (old && Math.abs(stat.mtimeMs - old.mtimeMs) < 1) return false // 目录未变

    let entries: DirEntries
    try {
        entries = await readDirEntries(dirPath)
    } catch {
        if (tree.nodes.has(dirPath) || tree.roots.includes(dirPath)) {
            pruneSubtree(tree, dirPath)
            return true
        }
        return false
    }

    const newChildPaths = entries.dirNames.map((d) => path.join(dirPath, d))
    const oldChildSet = new Set(old?.childPaths || [])

    let changed = false
    // 新增子目录：递归扫描整棵新子树
    const added = newChildPaths.filter((p) => !oldChildSet.has(p))
    if (added.length > 0) {
        await scanSubtree(added, tree.nodes)
        changed = true
    }
    // 删除子目录：剪子树
    for (const child of old?.childPaths || []) {
        if (!newChildPaths.includes(child)) {
            pruneSubtree(tree, child)
            changed = true
        }
    }
    // 存续子目录：mtime 变了递归补丁（内部同样有 mtime 短路，新孙目录在此注册）
    const kept = newChildPaths.filter((p) => oldChildSet.has(p))
    if (kept.length > 0) {
        await runPool(
            kept.map((child) => () => patchDir(tree, child, done)),
            SCAN_CONCURRENCY
        )
    }

    // 更新目录自身
    const firstImage = entries.fileNames.find((n) => isImageExt(path.extname(n).toLowerCase()))
    const media = countMediaFiles(entries.fileExts)
    const freshNode: TreeNode = {
        fullPath: dirPath,
        name: old?.name || basename(dirPath),
        isLeaf: newChildPaths.length === 0,
        mtimeMs: stat.mtimeMs,
        fileCount: entries.fileNames.length,
        imageCount: media.imageCount,
        videoCount: media.videoCount,
        coverPath: firstImage ? path.join(dirPath, firstImage) : null,
        contentType: determineContentType(entries.fileExts),
        childPaths: newChildPaths
    }
    if (
        !old ||
        old.isLeaf !== freshNode.isLeaf ||
        old.fileCount !== freshNode.fileCount ||
        old.imageCount !== freshNode.imageCount ||
        old.videoCount !== freshNode.videoCount ||
        old.coverPath !== freshNode.coverPath ||
        old.contentType !== freshNode.contentType ||
        old.childPaths.length !== freshNode.childPaths.length
    ) {
        changed = true
    }
    tree.nodes.set(dirPath, freshNode)
    return changed
}

/** 剪掉整棵子树（含自身） */
function pruneSubtree(tree: NamespaceTree, rootPath: string): void {
    const stack = [rootPath]
    while (stack.length > 0) {
        const p = stack.pop() as string
        const node = tree.nodes.get(p)
        if (node) {
            stack.push(...node.childPaths)
            tree.nodes.delete(p)
        }
        tree.pendingDirs.delete(p)
    }
}

/** 启动后台校验：全量复扫对比内存树，静默修正停机期间的变更 */
async function verifyTree(tree: NamespaceTree): Promise<void> {
    const t0 = Date.now()
    const fresh = new Map<string, TreeNode>()
    await scanSubtree(tree.roots, fresh)
    if (fresh.size === 0) return // 全部根离线：保留旧缓存
    let changed = fresh.size !== tree.nodes.size
    if (!changed) {
        for (const [p, node] of fresh) {
            const oldNode = tree.nodes.get(p)
            if (
                !oldNode ||
                oldNode.isLeaf !== node.isLeaf ||
                oldNode.fileCount !== node.fileCount ||
                oldNode.imageCount !== node.imageCount ||
                oldNode.videoCount !== node.videoCount ||
                oldNode.coverPath !== node.coverPath ||
                oldNode.contentType !== node.contentType ||
                oldNode.childPaths.length !== node.childPaths.length
            ) {
                changed = true
                break
            }
        }
    }
    if (changed) {
        tree.nodes = fresh
        schedulePersist(tree)
        notifier?.(tree.namespace)
        log.info(`[TreeCache] 启动校验修正: ${tree.namespace}（${Date.now() - t0}ms）`)
    } else {
        log.info(`[TreeCache] 启动校验无差异: ${tree.namespace}（${Date.now() - t0}ms）`)
    }
}

// ===== 对外 API =====

function snapshotOf(tree: NamespaceTree): TreeSnapshotData {
    return serialize(tree)
}

/**
 * 内存树就绪（roots 一致）直接用；否则读缓存文件水合。未命中返回 null，由调用方决定 refresh
 */
async function ensureLoaded(
    namespace: string,
    roots: string[],
    userDataDir: string
): Promise<NamespaceTree | null> {
    const cleanRoots = roots.map(norm).filter(Boolean)
    if (cleanRoots.length === 0) return null
    const existing = store.get(namespace)
    if (existing && sameRoots(existing.roots, cleanRoots)) {
        return existing
    }
    // roots 不一致时不动内存树：返回 null 由调用方决定 refresh（refresh 内部会换树），
    // 避免一次误传 roots 的 load 把已加载的树清空

    const snapshot = readCacheFile(namespace, userDataDir)
    if (!snapshot || !sameRoots(snapshot.roots.map(norm), cleanRoots)) return null
    if (existing) unload(namespace) // 缓存文件与新 roots 匹配，替换内存中的旧树

    const tree = hydrate(snapshot, namespace, userDataDir)
    store.set(namespace, tree)
    startWatchers(tree)
    // 停机期间的目录变更由后台静默校验兜底（每次运行最多一次）
    if (!tree.verified) {
        tree.verified = true
        tree.verifyTimer = setTimeout(() => {
            tree.verifyTimer = null
            void verifyTree(tree)
        }, VERIFY_DELAY_MS)
    }
    log.info(`[TreeCache] 缓存已加载: ${namespace}，${tree.nodes.size} 个目录`)
    return tree
}

/**
 * 加载缓存：命中且 roots 匹配 → 水合内存树 + 启动 watcher + 排期后台校验，返回快照；
 * 未命中返回 null（调用方走 refresh）。幂等：同 roots 重复调用直接返回内存快照。
 */
export async function load(
    namespace: string,
    roots: string[],
    userDataDir: string = app.getPath('userData')
): Promise<TreeSnapshotData | null> {
    const tree = await ensureLoaded(namespace, roots, userDataDir)
    return tree ? snapshotOf(tree) : null
}

/** 进行中的全量扫描：同一 namespace + roots 的并发请求共用同一次（书架与统计页同时未命中时不重复扫） */
const refreshing = new Map<string, Promise<TreeSnapshotData | null>>()

/**
 * 全量扫描：建/换内存树 + 立即落盘 + 启动 watcher。首次建树或手动刷新走这里。
 */
export function refresh(
    namespace: string,
    roots: string[],
    userDataDir: string = app.getPath('userData')
): Promise<TreeSnapshotData | null> {
    const cleanRoots = roots.map(norm).filter(Boolean)
    if (cleanRoots.length === 0) return Promise.resolve(null)
    const key = JSON.stringify([namespace, ...cleanRoots])
    const inflight = refreshing.get(key)
    if (inflight) return inflight
    const task = scanWholeTree(namespace, cleanRoots, userDataDir).finally(() =>
        refreshing.delete(key)
    )
    refreshing.set(key, task)
    return task
}

async function scanWholeTree(
    namespace: string,
    cleanRoots: string[],
    userDataDir: string
): Promise<TreeSnapshotData | null> {
    const existing = store.get(namespace)
    if (existing && !sameRoots(existing.roots, cleanRoots)) unload(namespace)

    const t0 = Date.now()
    const nodes = new Map<string, TreeNode>()
    await scanSubtree(cleanRoots, nodes)
    if (nodes.size === 0) {
        log.warn('[TreeCache] 扫描结果为空（根目录都不可达？）:', namespace)
        return null
    }
    const old = store.get(namespace)
    const tree: NamespaceTree = {
        namespace,
        roots: cleanRoots,
        userDataDir: old?.userDataDir || userDataDir,
        nodes,
        watchers: [],
        pendingDirs: new Set(),
        watchTimer: null,
        persistTimer: null,
        verifyTimer: null,
        dirty: false,
        verified: true
    }
    store.set(namespace, tree)
    if (old && old !== tree) stopWatchers(old)
    startWatchers(tree)
    await persist(tree)
    notifier?.(namespace)
    log.info(
        `[TreeCache] 全量扫描完成: ${namespace}，${nodes.size} 个目录，耗时 ${Date.now() - t0}ms`
    )
    return snapshotOf(tree)
}

/** 取当前内存快照（渲染进程收到 updated 通知后重取用） */
export function get(namespace: string): TreeSnapshotData | null {
    const tree = store.get(namespace)
    return tree ? snapshotOf(tree) : null
}

/** 作品计数（纯内存遍历，口径见 countWorks） */
export interface WorkCounts {
    /** 含图片的文件夹作品（分章 / 分卷的整部算 1 部） */
    imageWorks: number
    /** 其中分章 / 分卷存放的部数 */
    imageChapteredWorks: number
    /** 这些作品下面的章节目录数（不单独计为作品） */
    imageChapterDirs: number
    /** 只含视频的文件夹作品（口径同上；书架上的光盘盒） */
    videoWorks: number
    videoChapteredWorks: number
    videoChapterDirs: number
    /** 图片 / 视频文件总数（全部目录求和，每个文件只属于一个目录） */
    imageFiles: number
    videoFiles: number
}

/**
 * 归类一部作品：有图片算图片作品，只有视频算视频作品，都没有的不计（空目录、只有压缩包等）。
 * chapterDirs > 0 表示它是分章存放的（章节目录数）
 */
function classifyWork(
    counts: WorkCounts,
    imageCount: number,
    videoCount: number,
    chapterDirs = 0
): void {
    if (imageCount > 0) {
        counts.imageWorks++
        counts.imageChapteredWorks += chapterDirs > 0 ? 1 : 0
        counts.imageChapterDirs += chapterDirs
    } else if (videoCount > 0) {
        counts.videoWorks++
        counts.videoChapteredWorks += chapterDirs > 0 ? 1 : 0
        counts.videoChapterDirs += chapterDirs
    }
}

/**
 * 数作品。文件夹作品 = 叶子目录，或"子目录全是叶子"的目录——后者是分章 / 分卷的作品，
 * 整部算 1 部（与书架的显示叶同一口径，见 getChildren 的 noLeaf），它下面的章节目录不再单计。
 * 按作品自身 + 各章的文件构成归类（classifyWork）。文件数是全部目录求和：
 * 文件模块（视频库）的作品是单个视频文件。
 */
function countWorks(tree: NamespaceTree): WorkCounts {
    const counts: WorkCounts = {
        imageWorks: 0,
        imageChapteredWorks: 0,
        imageChapterDirs: 0,
        videoWorks: 0,
        videoChapteredWorks: 0,
        videoChapterDirs: 0,
        imageFiles: 0,
        videoFiles: 0
    }
    // 第一遍：分章 / 分卷的作品整部计，并记下它下面的章节目录
    const chapterPaths = new Set<string>()
    for (const node of tree.nodes.values()) {
        if (node.childPaths.length === 0) continue
        let allLeaves = true
        let imageCount = node.imageCount
        let videoCount = node.videoCount
        for (const childPath of node.childPaths) {
            const child = tree.nodes.get(childPath)
            if (!child || !child.isLeaf) {
                allLeaves = false
                break
            }
            imageCount += child.imageCount
            videoCount += child.videoCount
        }
        if (!allLeaves) continue
        classifyWork(counts, imageCount, videoCount, node.childPaths.length)
        for (const childPath of node.childPaths) chapterPaths.add(childPath)
    }
    // 第二遍：其余叶子目录各自算一部
    for (const node of tree.nodes.values()) {
        counts.imageFiles += node.imageCount
        counts.videoFiles += node.videoCount
        if (node.childPaths.length === 0 && !chapterPaths.has(node.fullPath)) {
            classifyWork(counts, node.imageCount, node.videoCount)
        }
    }
    return counts
}

/**
 * 作品计数：树未加载时先读缓存文件水合（毫秒级）。缓存未命中返回 null——调用方可触发
 * refresh 建树，完成后有 tree-cache:updated 通知再取
 */
export async function workCounts(namespace: string, roots: string[]): Promise<WorkCounts | null> {
    const tree = await ensureLoaded(namespace, roots, app.getPath('userData'))
    return tree ? countWorks(tree) : null
}

function findTreeWithNode(namespace: string, fullPath: string): NamespaceTree | null {
    const primary = store.get(namespace)
    if (primary && (primary.nodes.has(fullPath) || primary.roots.includes(fullPath))) return primary
    // namespace 未命中时在其余已加载树中找（media 层不知道 namespace，路径归属唯一）
    for (const tree of store.values()) {
        if (tree.namespace === namespace) continue
        if (tree.nodes.has(fullPath) || tree.roots.includes(fullPath)) return tree
    }
    return null
}

function toFolderInfo(node: TreeNode) {
    return {
        name: node.name,
        // 出口统一正斜杠：旧实时链路 fast-glob 的绝对路径即正斜杠，收藏/标签等
        // 库表按 fullPath 精确匹配（isFolderTagged），反斜杠会查表 miss → 书签图标消失。
        // 仅转换输出对象；内存树/childPaths/watcher 仍是 Windows 反斜杠口径。
        fullPath: node.fullPath.replace(/\\/g, '/'),
        isLeaf: node.isLeaf,
        fileCount: node.fileCount,
        coverPath: node.coverPath || undefined,
        contentType: node.contentType
    }
}

/** 目录的子目录里是否还有非叶（noLeaf 口径下过滤后还有可展开的层） */
function hasNonLeafChild(tree: NamespaceTree, node: TreeNode): boolean {
    return node.childPaths.some((p) => {
        const child = tree.nodes.get(p)
        return !!child && !child.isLeaf
    })
}

/**
 * 目录的子目录列表（FolderInfo 形状）。namespace 或路径未命中返回 null（调用方回退实时扫描）。
 * noLeaf（书架口径）：过滤叶子，并把"子目录全是叶子"的目录标成显示叶（isLeaf:true）——
 * 过滤后它已无可展开层，显式 isLeaf:false 会让 naive-ui treemate 渲染展开箭头（点了只展开出空）。
 * 与渲染层 getSnapshotChildren / getSnapshotLeafState 同规则（三处同步改）。
 */
export function getChildren(
    namespace: string,
    dirPath: string,
    noLeaf: boolean = false
): ReturnType<typeof toFolderInfo>[] | null {
    const n = norm(dirPath)
    const tree = findTreeWithNode(namespace, n)
    if (!tree) return null
    const node = tree.nodes.get(n)
    if (!node) return null
    const out: ReturnType<typeof toFolderInfo>[] = []
    for (const child of node.childPaths) {
        const childNode = tree.nodes.get(child)
        if (!childNode) continue
        if (noLeaf && childNode.isLeaf) continue
        const info = toFolderInfo(childNode)
        if (noLeaf && !hasNonLeafChild(tree, childNode)) info.isLeaf = true
        out.push(info)
    }
    return out
}

/**
 * 确定性补丁：App 内操作（移动/改名/删除）后同步重扫该目录，返回其最新子目录列表
 * （noLeaf 口径透传给 getChildren，与懒加载同一套显示口径）。
 * 目录不在树中时补其父目录（新增/删除场景）。无可用树返回 null。
 */
export async function rescanDir(
    namespace: string,
    dirPath: string,
    noLeaf: boolean = false
): Promise<ReturnType<typeof getChildren> | null> {
    const n = norm(dirPath)
    const tree = store.get(namespace)
    if (!tree) return null
    const target = resolvePatchTarget(tree, n)
    if (!target) return null
    const done = new Set<string>()
    await patchDir(tree, target, done)
    schedulePersist(tree)
    notifier?.(namespace)
    return getChildren(namespace, n, noLeaf)
}

/** 卸载一棵树（关 watcher、清定时器；缓存文件保留，脏数据先落盘） */
function unload(namespace: string): void {
    const tree = store.get(namespace)
    if (!tree) return
    stopWatchers(tree)
    if (tree.watchTimer) clearTimeout(tree.watchTimer)
    if (tree.persistTimer) clearTimeout(tree.persistTimer)
    if (tree.verifyTimer) clearTimeout(tree.verifyTimer)
    if (tree.dirty) void persist(tree)
    store.delete(namespace)
}

/** 应用退出：落盘脏数据（同步，保证退出前完成）+ 关 watcher */
export function shutdown(): void {
    for (const tree of store.values()) {
        if (tree.dirty) {
            try {
                const file = cacheFilePath(tree.namespace, tree.userDataDir)
                fs.mkdirSync(path.dirname(file), { recursive: true })
                const tmp = `${file}.tmp`
                fs.writeFileSync(tmp, JSON.stringify(serialize(tree)), 'utf-8')
                fs.renameSync(tmp, file)
                log.info(`[TreeCache] 退出落盘: ${tree.namespace}`)
            } catch (e) {
                log.warn('[TreeCache] 退出落盘失败:', tree.namespace, e)
            }
        }
        stopWatchers(tree)
        if (tree.watchTimer) clearTimeout(tree.watchTimer)
        if (tree.persistTimer) clearTimeout(tree.persistTimer)
        if (tree.verifyTimer) clearTimeout(tree.verifyTimer)
    }
    store.clear()
}

function sameRoots(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false
    const setB = new Set(b)
    return a.every((p) => setB.has(p))
}
