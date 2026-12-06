export type books = {
    id?: number, // ID
    name: string, // 书籍名字
    file_path: string, // 文件路径
    file_sha256: string, // 文件SHA256
    type: 'epub', // 文件类型
    cover?: string, // 封面
    author?: string, // 作者
    description?: string, // 描述
    progress: number, // 进度
    created_at?: number, // 创建时间
    updated_at?: number, // 更新时间
}

export type appData = {
    key: string, // 键
    value?: string, // 值
}

export type favorites = {
    id?: number, // ID
    fullPath: string, // 文件/文件夹完整路径
    module: string, // 模块类型，例如'book'或'video'
    tags?: string, // 关联的标签ID，多个用逗号分隔，如"1,2,3"
    created_at?: Date, // 创建时间
}

export type tags = {
    id?: number, // ID
    label: string, // 标签名称
    type?: 'normal' | 'folder', // 标签类型：普通标签或文件夹标签
    folderPath?: string, // 文件夹路径（仅对文件夹标签有效）
    namespace?: string, // 命名空间，用于区分不同模块的标签集合
    sort_order?: number, // 排序值
    created_at?: Date, // 创建时间
}

export type browseHistory = {
    id?: number, // ID
    fullPath: string, // 文件/文件夹完整路径
    module: string, // 模块类型，例如'book'或'video'
    created_at?: Date, // 创建时间
}

export type downloadHistory = {
    id?: number, // ID
    fullPath: string, // 文件/文件夹完整路径
    module: string, // 模块类型，例如'jmtt'、'pixiv'或'twitter'
    created_at?: Date, // 创建时间
    site?: string | null, // 下载来源站点（如 jmtt / 4khd / pornhub）；加这一列之前的老记录为 null
}

export type ratings = {
    id?: number, // ID
    fullPath: string, // 文件/文件夹完整路径
    module: string, // 模块类型，例如'book'或'video'
    rating: number, // 评分，0-5，支持半星（0.5步长）
    created_at?: Date, // 创建时间
    updated_at?: Date, // 更新时间
}

export type readingSession = {
    id?: number, // ID
    module: string, // 模块类型，例如'book'或'video'
    full_path: string, // 作品路径（文件夹或单文件）
    title: string, // 作品名（路径末段，冗余存以防作品被移动/改名后图表失效）
    started_at: string, // 会话开始时间（ISO）
    ended_at?: string | null, // 会话结束时间（ISO）；空表示未正常关闭（崩溃/杀进程）
    active_seconds: number, // 前台可见累计秒数（心跳累计，非墙钟时长）
    pages_read: number, // 本次会话翻页/切换次数
    local_date: string, // 开始时的本地日期 YYYY-MM-DD（聚合用本地口径）
    local_hour: number, // 开始时的本地小时 0-23
    ended_normally: number, // 是否正常关闭（1=是）
}