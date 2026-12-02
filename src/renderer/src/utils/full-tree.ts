/**
 * 全量目录树共享模块：move-dialog、书架侧栏树（provideTree 快路径）与顶栏搜索的
 * 目录树结果（searchSnapshot / buildSearchTree）共用。
 *
 * 数据来源已统一为主进程树缓存（src/main/services/tree-cache.ts）：一次 IPC 读
 * 快照（本地文件缓存命中秒回，未命中触发主进程递归扫描），水合成 FullTreeNode
 * 图放入 moduleTreeCache。moduleTreeCache 仍是引用共享语义——弹窗内就地改
 * children 的行为依赖它，收到树变更通知时只失效缓存、不热替换已打开的树。
 * 主进程缓存不可用时（理论兜底）回退旧的渲染进程逐目录递归构建。
 */
import { shallowRef } from 'vue'

export interface FullTreeNode {
  name: string
  fullPath: string
  isRoot: boolean
  /** 无子目录（作品层） */
  isLeaf: boolean
  children: FullTreeNode[]
  /** move-dialog 使用：节点是否禁选（随机等场景无需设置） */
  disabled?: boolean
}

/** 全量树模块级缓存（key: namespace|资源根列表；引用共享，勿深拷） */
export const moduleTreeCache = new Map<string, FullTreeNode[]>()

export const treeCacheKey = (namespace: string, roots: string[]) =>
  `${namespace}|${roots.join('||')}`

// ===== 路径归一（去尾分隔符 + 统一正斜杠） =====
// 输出正斜杠是刻意的：旧实时链路 fast-glob 的绝对路径就是正斜杠，收藏/标签等
// 库表按 fullPath 精确匹配（isFolderTagged 无归一化），树节点路径必须与此对齐，
// 否则书签图标查表 miss。主进程树缓存内部用反斜杠，IPC 出口已转正斜杠。
const normPath = (p: string) => p.replace(/[\\/]+$/, '').replace(/\\/g, '/')
const baseName = (p: string) => {
  const n = normPath(p)
  const idx = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/'))
  return idx > 0 ? n.slice(idx + 1) : n
}
const parentName = (p: string) => {
  const n = normPath(p)
  const idx = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/'))
  return idx > 0 ? n.slice(0, idx) : ''
}
/**
 * 目录显示序：与主进程 tree-cache.ts 的 ntfsCompare 保持一致——
 * 复刻旧实时链路（NTFS readdir / fast-glob）感知顺序（大小写折叠+码位：
 * 中文按码位非拼音、数字按字符非数值），勿换 zh-CN 自然序（拼音序用户感知大变）。
 */
const ntfsCompare = (a: string, b: string) => {
  const fa = a.toUpperCase()
  const fb = b.toUpperCase()
  return fa < fb ? -1 : fa > fb ? 1 : 0
}

// ===== 快照持有（侧栏树 provideTree 的数据源） =====

interface SnapshotEntry {
  roots: string[]
  /** fullPath → 名称 / isLeaf */
  meta: Map<string, { n: string; l: boolean }>
  /** 目录 → 子目录 fullPath 列表（自然序） */
  childrenMap: Map<string, string[]>
}

const snapshotStore = new Map<string, SnapshotEntry>()

/**
 * 快照版本号：每次快照写入/移除自增。snapshotStore 是普通 Map（非响应式），
 * 依赖快照内容的 computed（如目录树搜索结果）通过读取本值来追踪重算。
 */
export const snapshotVersion = shallowRef(0)

function setSnapshot(namespace: string, entry: SnapshotEntry): void {
  snapshotStore.set(namespace, entry)
  snapshotVersion.value++
}

function removeSnapshot(namespace: string): void {
  snapshotStore.delete(namespace)
  snapshotVersion.value++
}

type TreeSnapshotData = NonNullable<
  Awaited<ReturnType<typeof window.treeCache.load>>
>

function hydrateSnapshot(snapshot: TreeSnapshotData): SnapshotEntry {
  const meta = new Map<string, { n: string; l: boolean }>()
  const childrenMap = new Map<string, string[]>()
  for (const s of snapshot.nodes) {
    meta.set(normPath(s.p), { n: s.n, l: !!s.l })
  }
  for (const fullPath of meta.keys()) {
    const parent = parentName(fullPath)
    if (!meta.has(parent)) continue // 根的父级在树外
    const list = childrenMap.get(parent)
    if (list) list.push(fullPath)
    else childrenMap.set(parent, [fullPath])
  }
  for (const list of childrenMap.values()) list.sort(ntfsCompare)
  return { roots: snapshot.roots.map(normPath), meta, childrenMap }
}

/**
 * 侧栏树快路径：目录的子目录列表（FolderInfo 形状）。
 * 快照未就绪或目录不在快照内返回 null，调用方回退逐层 IPC。
 */
export function getSnapshotChildren(
  namespace: string,
  dirPath: string,
  noLeaf: boolean
): Array<{ name: string; fullPath: string; isLeaf: boolean }> | null {
  const entry = snapshotStore.get(namespace)
  if (!entry) return null
  const p = normPath(dirPath)
  const childPaths = entry.childrenMap.get(p)
  if (childPaths) {
    const out: Array<{ name: string; fullPath: string; isLeaf: boolean }> = []
    for (const cp of childPaths) {
      const m = entry.meta.get(cp)
      if (!m) continue
      if (noLeaf && m.l) continue // 书架口径：过滤叶子（与 getFolderTree(noLeaf) 一致）
      out.push({ name: m.n, fullPath: cp, isLeaf: isDisplayLeaf(entry, cp, m.l, noLeaf) })
    }
    return out
  }
  // 目录在快照中但无子目录（叶子）→ 空数组；完全不在快照中 → null 走回退
  return entry.meta.has(p) ? [] : null
}

/**
 * 单个路径的显示叶判定（收藏分组节点用）：true = 树上不渲染展开箭头。
 * 快照未就绪或路径不在树内返回 null（未知，调用方按可展开兜底走 on-load 懒加载）。
 */
export function getSnapshotLeafState(
  namespace: string,
  fullPath: string,
  noLeaf: boolean
): boolean | null {
  const entry = snapshotStore.get(namespace)
  if (!entry) return null
  const p = normPath(fullPath)
  const m = entry.meta.get(p)
  if (!m) return null
  return isDisplayLeaf(entry, p, m.l, noLeaf)
}

/**
 * 显示叶规则（与主进程 tree-cache.ts getChildren 同规则，两处同步改）：
 * 普通口径按真实 isLeaf；书架口径（noLeaf）下"子目录全是叶子"的目录也算——
 * 过滤后它已无可展开层，显式 isLeaf:false 会让 naive-ui treemate 渲染展开箭头（点了只展开出空）。
 */
function isDisplayLeaf(
  entry: SnapshotEntry,
  dirPath: string,
  isLeaf: boolean,
  noLeaf: boolean
): boolean {
  return noLeaf ? !hasNonLeafChild(entry, dirPath) : isLeaf
}

/** 目录的子目录里是否还有非叶（书架口径下还有可展开的层） */
function hasNonLeafChild(entry: SnapshotEntry, dirPath: string): boolean {
  const children = entry.childrenMap.get(dirPath)
  if (!children) return false
  return children.some((cp) => {
    const m = entry.meta.get(cp)
    return !!m && !m.l
  })
}

// ===== 目录树搜索 =====

export interface TreeSearchHit {
  /** 正斜杠完整路径 */
  fullPath: string
  name: string
  /** 显示叶（树上不渲染展开箭头） */
  isLeaf: boolean
  /** 由资源根到父目录（根在首位；根的 name 为完整路径，与树上的根节点标签一致） */
  ancestors: Array<{ fullPath: string; name: string }>
}

export interface TreeSearchResult {
  hits: TreeSearchHit[]
  /** 命中数超过 limit，结果被截断 */
  truncated: boolean
}

/**
 * 目录树搜索：在快照里按名称找树上显示的节点（不分大小写、包含即命中，与网格过滤同规则）。
 * 从各资源根逐层广度优先——浅层命中排在前，同层内保持树的顺序。资源根本身不参与匹配
 * （只作为结果的顶层容器）；noLeaf（书架口径）下真叶子不进树，直接跳过。
 * 快照未就绪返回 null（调用方保持普通树）。
 */
export function searchSnapshot(
  namespace: string,
  keyword: string,
  noLeaf: boolean,
  limit: number
): TreeSearchResult | null {
  // 先读版本号再判空：快照未就绪时也要建立依赖，否则快照到了调用方的 computed 不会重算
  void snapshotVersion.value
  const entry = snapshotStore.get(namespace)
  if (!entry) return null

  const result: TreeSearchResult = { hits: [], truncated: false }
  const kw = keyword.trim().toLowerCase()
  if (!kw) return result

  interface Item {
    path: string
    /** 本节点的祖先链（不含自身） */
    ancestors: TreeSearchHit['ancestors']
  }
  // 多收 1 条用于判定是否还有更多命中
  const maxCollect = limit + 1
  let level: Item[] = entry.roots.map((path) => ({ path, ancestors: [] }))
  while (level.length > 0) {
    const next: Item[] = []
    for (const item of level) {
      const m = entry.meta.get(item.path)
      if (!m) continue
      const isRoot = item.ancestors.length === 0
      if (!isRoot && m.n.toLowerCase().includes(kw)) {
        result.hits.push({
          fullPath: item.path,
          name: m.n,
          isLeaf: isDisplayLeaf(entry, item.path, m.l, noLeaf),
          ancestors: item.ancestors
        })
        if (result.hits.length >= maxCollect) {
          result.truncated = true
          result.hits.pop()
          return result
        }
      }
      if (m.l) continue // 真叶子：无子目录
      const childAncestors = [...item.ancestors, { fullPath: item.path, name: isRoot ? item.path : m.n }]
      for (const child of entry.childrenMap.get(item.path) ?? []) {
        const cm = entry.meta.get(child)
        if (!cm) continue
        if (noLeaf && cm.l) continue // 书架口径：真叶子不进树
        next.push({ path: child, ancestors: childAncestors })
      }
    }
    level = next
  }
  return result
}

/** 结果树节点（n-tree 数据；treeKey 口径同 resource-browser：普通节点 = fullPath） */
export type SearchTreeNode = {
  name: string
  fullPath: string
  treeKey: string
  isRoot: boolean
  isLeaf: boolean
  /** 命中节点（高亮命中片段） */
  isSearchHit?: boolean
  /** 仅作为命中祖先的容器节点 */
  isSearchAncestor?: boolean
  /** 仅容器节点带（见 buildSearchTree） */
  children?: SearchTreeNode[]
}

/**
 * 扁平命中 → 结果树：资源根 → 命中节点的祖先链 → 命中节点。
 * 命中须按层产出（searchSnapshot 即 BFS）：浅层在前，同层内直接命中排在"仅作容器"的祖先前。
 * 容器节点自带 children 数组（只装通向命中的路径）——naive-ui 对"在展开键里且 isLeaf:false
 * 又没有 children"的节点会自动触发 on-load，把全部真实子目录都拉出来。
 * toDisplayPath：资源根的展示路径（设置里的原始字符串），用作根节点的 fullPath/treeKey/标签。
 */
export function buildSearchTree(
  hits: TreeSearchHit[],
  toDisplayPath: (fullPath: string) => string = (p) => p
): { data: SearchTreeNode[]; containers: string[] } {
  const data: SearchTreeNode[] = []
  const byPath = new Map<string, SearchTreeNode>()
  const containers = new Set<string>()
  for (const hit of hits) {
    let siblings = data
    hit.ancestors.forEach((anc, depth) => {
      const isRoot = depth === 0
      const fullPath = isRoot ? toDisplayPath(anc.fullPath) : anc.fullPath
      let node = byPath.get(fullPath)
      if (!node) {
        node = {
          name: isRoot ? fullPath : anc.name,
          fullPath,
          treeKey: fullPath,
          isRoot,
          isLeaf: false,
          isSearchAncestor: true,
          children: []
        }
        byPath.set(fullPath, node)
        siblings.push(node)
      }
      // 自身命中、又是更深命中的祖先：补上容器 children
      const children = (node.children ??= [])
      containers.add(fullPath)
      siblings = children
    })
    const existing = byPath.get(hit.fullPath)
    if (existing) {
      // 该节点已作为更深命中的祖先容器建过：标为命中（高亮），保留其容器 children
      existing.isSearchHit = true
      existing.isSearchAncestor = false
    } else {
      const node: SearchTreeNode = {
        name: hit.name,
        fullPath: hit.fullPath,
        treeKey: hit.fullPath,
        isRoot: false,
        isLeaf: hit.isLeaf,
        isSearchHit: true
      }
      byPath.set(hit.fullPath, node)
      siblings.push(node)
    }
  }
  return { data, containers: [...containers] }
}

/** 树变更通知 → 重取快照 + 失效对应 moduleTreeCache（不热替换已打开的树） */
let bridgeReady = false
function initTreeCacheBridge(): void {
  if (bridgeReady) return
  bridgeReady = true
  window.treeCache.onUpdated(async (namespace) => {
    try {
      const snapshot = await window.treeCache.get(namespace)
      if (snapshot) setSnapshot(namespace, hydrateSnapshot(snapshot))
      else removeSnapshot(namespace)
    } catch (e) {
      console.warn('[FullTree] 重取树快照失败:', e)
    }
    for (const key of [...moduleTreeCache.keys()]) {
      if (key.startsWith(`${namespace}|`)) moduleTreeCache.delete(key)
    }
  })
}
initTreeCacheBridge()

/** 预热进行中的 promise（按 namespace 去重：并发的 provideTree 共用同一次 load） */
const ensuring = new Map<string, Promise<void>>()

const sameRoots = (a: string[], b: string[]) => a.length === b.length && a.every((p) => b.includes(p))

/**
 * 确保 namespace 的快照就绪（侧栏树 provideTree 的数据源），可 await。
 * 只等"快阶段"——缓存文件命中（load，毫秒级）；未命中则后台触发主进程全量扫描
 * （refresh，秒级；完成时经 onUpdated 通知重取快照），不阻塞调用方，侧栏先走实时链路。
 * 已就绪且 roots 一致时立即返回；并发调用共用同一次 load。
 */
export function ensureSnapshot(namespace: string, roots: string[]): Promise<void> {
  const clean = roots.filter(Boolean).map(normPath)
  if (clean.length === 0) return Promise.resolve()
  const ready = snapshotStore.get(namespace)
  if (ready && sameRoots(ready.roots, clean)) return Promise.resolve()
  const inflight = ensuring.get(namespace)
  if (inflight) return inflight
  const task = (async () => {
    try {
      const loaded = await window.treeCache.load(namespace, clean)
      if (loaded) {
        setSnapshot(namespace, hydrateSnapshot(loaded))
        return
      }
      void window.treeCache.refresh(namespace, clean).catch(() => {})
    } catch (e) {
      console.warn('[FullTree] 树缓存预热失败（侧栏/网格走原实时链路）:', e)
    } finally {
      ensuring.delete(namespace)
    }
  })()
  ensuring.set(namespace, task)
  return task
}

/** 快照 → FullTreeNode 图（含叶子节点，move-dialog 口径） */
function buildFromSnapshot(
  snapshot: TreeSnapshotData,
  roots: string[]
): FullTreeNode[] {
  const meta = new Map<string, { n: string; l: boolean }>()
  const childrenMap = new Map<string, string[]>()
  for (const s of snapshot.nodes) meta.set(normPath(s.p), { n: s.n, l: !!s.l })
  for (const fullPath of meta.keys()) {
    const parent = parentName(fullPath)
    if (!meta.has(parent)) continue
    const list = childrenMap.get(parent)
    if (list) list.push(fullPath)
    else childrenMap.set(parent, [fullPath])
  }
  for (const list of childrenMap.values()) list.sort(ntfsCompare)

  const buildNode = (fullPath: string, name: string, isRoot: boolean): FullTreeNode => {
    const childPaths = childrenMap.get(fullPath) || []
    const children = childPaths.map((cp) => {
      const m = meta.get(cp)
      return buildNode(cp, m?.n || baseName(cp), false)
    })
    return {
      name,
      fullPath,
      isRoot,
      isLeaf: children.length === 0,
      children
    }
  }
  return roots.map((r) => buildNode(normPath(r), baseName(r), true))
}

/** 旧链路兜底：渲染进程逐目录递归（主进程缓存不可用时才走） */
async function buildFullTreeLegacy(roots: string[]): Promise<FullTreeNode[]> {
  const buildNode = async (path: string, name?: string, isRoot = false): Promise<FullTreeNode> => {
    let folders: any[] = []
    try {
      folders = await window.media.getFolderTree(path, false)
    } catch {
      /* 单个分支失败跳过 */
    }
    const children = await Promise.all(folders.map((c: any) => buildNode(c.fullPath, c.name)))
    return {
      name: name ?? path,
      fullPath: path,
      isRoot,
      isLeaf: children.length === 0,
      children
    }
  }
  return Promise.all(roots.map((p) => buildNode(p, p, true)))
}

/**
 * 构建全量目录树（含叶子）：主进程缓存 load → refresh → 渲染进程递归兜底。
 * 调用方（move-dialog）拿到后放入 moduleTreeCache，引用共享。
 */
export async function buildFullTree(namespace: string, roots: string[]): Promise<FullTreeNode[]> {
  const clean = roots.filter(Boolean)
  if (clean.length === 0) return []
  try {
    let snapshot = await window.treeCache.load(namespace, clean)
    if (!snapshot) snapshot = await window.treeCache.refresh(namespace, clean)
    if (snapshot) {
      snapshotStore.set(namespace, hydrateSnapshot(snapshot))
      return buildFromSnapshot(snapshot, clean)
    }
  } catch (e) {
    console.warn('[FullTree] 主进程树缓存不可用，回退渲染进程递归构建:', e)
  }
  return buildFullTreeLegacy(clean)
}
