// 设置类型
export type setting = {
    // 主题（仅 naive-ui 根主题与 EPUB 配色在用）
    theme: 'auto' | 'light' | 'dark'
    // 界面主题：'dark' 黑橙玻璃（默认）/ 'light' 浅色
    uiTheme?: 'dark' | 'light'
    // 书籍/文件排序
    bookSort: 'id ASC' | 'id DESC' | 'updated_at ASC' | 'updated_at DESC'
    // 资源路径（旧字段，保留用于迁移）
    resourcePath?: string
    // 电影资源路径（旧字段，保留用于迁移）
    videoResourcePath?: string
    // 多个漫画书资源路径
    resourcePaths: string[]
    // 多个电影资源路径
    videoResourcePaths: string[]
    // 默认下载路径（可选）
    defaultDownloadPath?: string
    // 隐藏的站点列表（站点悬浮菜单中不显示，键为站点标识）
    hiddenSites?: string[]
    // 站点专属下载路径（可选）
    downloadPathJmtt?: string
    downloadPathPixiv?: string
    downloadPathTwitter?: string
    downloadPathWeibo?: string
    downloadPathPicaman?: string
    downloadPathHuangguo?: string
    downloadPath4khd?: string
    downloadPathPornhub?: string
    downloadPathKanav?: string
    downloadPathXiuren?: string
    downloadPathNudecosplay?: string
    downloadPathCosplaytele?: string
    downloadPathRule34video?: string
    // 是否启用更新检测
    enableAuthorUpdateCheck?: boolean
    // 启动时检测应用更新
    enableUpdateCheck?: boolean
    // 是否启用剪切板监听
    enableClipboardMonitor?: boolean
    // 剪切板弹窗位置: 'cursor' 跟随鼠标, 'bottom-right' 固定右下角
    clipboardPopupPosition?: 'cursor' | 'bottom-right'
    // 是否自动填入剪切板内容
    autoFillClipboard?: boolean
    // 默认展示标签页
    defaultViewMode?: 'folders' | 'favorites' | 'history' | 'highlights'
    // 数据库备份设置
    // 是否启用定时备份
    enableScheduledBackup?: boolean
    // 备份周期（周）
    backupInterval?: 1 | 2 | 3 | 4
    // 备份文件保存路径
    backupPath?: string
    // 是否启用局域网中转服务
    enableLanService?: boolean
    // 局域网服务端口
    lanServicePort?: number
    // 浏览历史最大条数
    historyMaxCount?: number
    // 最近下载最大条数
    downloadMaxCount?: number
    // 漫画双页模式（一屏两页）
    doublePageMode?: boolean
    // 阅读器底部进度条显示
    showReaderProgress?: boolean
    // 阅读器控制栏显示方式：'hover' 鼠标移动到边缘显示，'click' 点击作品区域切换显示
    controlsDisplayMode?: 'hover' | 'click'
    // 阅读器自动播放间隔（秒）
    autoPlayInterval?: number
    // 沉浸式阅读：'off' 关闭 / 'on' 始终开启 / 'tile' 宫格平铺时自动开启
    // （进入阅读界面时铺满整个应用，盖住侧边栏与顶部栏）
    immersiveMode?: 'off' | 'on' | 'tile'
    // 关闭时最小化到托盘（原 close-config.json，已合并入库）
    closeToTray?: boolean
    // 关闭时不再提醒（原 close-config.json，已合并入库）
    dontRemind?: boolean
    // 多开窗口自动宫格平铺（新开/关闭窗口后自动重新平分屏幕）
    autoTileWindows?: boolean
    // 阅读器视频自动连播：播完当前视频自动播放下一个（关闭时单个视频循环播放）
    videoAutoNext?: boolean
}