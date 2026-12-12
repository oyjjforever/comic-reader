import { ElectronAPI } from '@electron-toolkit/preload'
import sqlite3 from 'sqlite3'
import { Database } from 'sqlite'
import type { books } from '@/typings/database'
import type { FolderInfo, FileInfo } from '@/typings/file'
import type { VideoBookmark } from '@/typings/video-bookmarks'
import type {
  SubtitleCacheInfo,
  GenerateOptions,
  GenerateProgress,
  ModelInfo,
  SubtitleSettings,
  SubtitleSegment,
  WhisperModelName,
  TranslateTarget
} from '@/typings/subtitle'

declare global {
  /** WordPress 图集站的列表条目 */
  type WpGalleryItem = {
    id: string
    title: string
    cover: string
    pages: number
    uploaded: string
    url: string
    categories: Array<{ id: number; name: string }>
    tags: Array<{ id: number; name: string }>
    coverAspect?: number
  }
  /** WordPress 图集站的详情：条目字段 + 全部图片 */
  type WpGalleryDetail = WpGalleryItem & {
    images: Array<{ url: string; width?: number; height?: number }>
    description: string
  }
  /** rule34video 的列表条目（id 形如 `4720867/eve-x-raven-no-intro-4k-by-miwo3x`） */
  type Rule34VideoItem = {
    id: string
    title: string
    cover: string
    duration: string
    url: string
  }
  interface Window {
    electron: ElectronAPI
    api: unknown
    fs: any
    file: {
      simpleSanitize: (filename: string, replacement?: string) => string
      [key: string]: any
    }
    appData: {
      get: (key: string) => Promise<string | undefined>
      set: (key: string, value: string) => Promise<void>
    }
    systemInterface: {
      openExplorer: (path: string) => void
      /** 站点白名单（部署配置，resources/config/site-whitelist.json），空数组=不限制 */
      getSiteWhitelist: () => Promise<string[]>
      /** 站点 webview 管制：弹窗一律拒绝（站点域名内的改为当前页跳转），站外导航一律拦截；
       *  guestId 取自 <webview>.getWebContentsId()，须在其 did-attach 之后调用 */
      restrictSiteGuest: (guestId: number, allowedHosts: string[]) => Promise<boolean>
      unzip: (path: string) => void
      deleteFolder: (folderPath: string) => Promise<boolean>
      /** 仅删除空文件夹（目录非空时报错，不做递归删除） */
      deleteFolderIfEmpty: (folderPath: string) => Promise<{ success: boolean; error?: string }>
      createFolder: (
        parentPath: string,
        folderName: string
      ) => Promise<{ success: boolean; error?: string }>
      movePath: (
        srcPath: string,
        destFolderPath: string,
        /** 跨盘移动（复制）时的字节级进度回调，约 100ms 节流一次 */
        onProgress?: (p: { bytes: number; totalBytes: number }) => void
      ) => Promise<{ success: boolean; error?: string }>
      /** 重命名（同目录改名，文件与目录通用），成功时返回新路径 */
      renamePath: (
        srcPath: string,
        newName: string
      ) => Promise<{ success: boolean; newPath?: string; error?: string }>
      /** 递归统计路径列表的文件数与总大小（文件计 1，目录计其下所有文件） */
      countFiles: (paths: string[]) => Promise<{ count: number; size: number }>
      /** 批量版 countFiles：逐路径统计（限并发），结果与入参一一对应 */
      countFilesBatch: (paths: string[]) => Promise<Array<{ count: number; size: number }>>
      /** 目录的直接子文件夹名称（只看一层，不含文件） */
      listSubfolders: (
        folderPath: string
      ) => Promise<{ success: boolean; names?: string[]; error?: string }>
    }
    media: {
      getFolderTree: (dirPath: string, noLeaf: boolean) => Promise<FolderInfo[]>
      getFolderList: (dirPath: string) => Promise<FolderInfo[]>
      getFolderListPaginated: (
        dirPath: string,
        page: number,
        pageSize: number
      ) => Promise<{ folders: FolderInfo[]; hasMore: boolean }>
      getFolderListBasic: (dirPath: string) => Promise<any[]>
      loadFolderDetails: (folderPath: string) => Promise<FolderInfo>
      getFiles: (
        dirPath: string,
        sortOptions?: any,
        filterExtensions?: string[],
        mediaType?: 'image' | 'video' | 'all'
      ) => Promise<FileInfo[]>
      getFolderInfo: (filePath: string, sortOptions?: any) => Promise<FolderInfo>
      getFolderInfoCached: (folderPath: string) => Promise<FolderInfo>
      getFileInfo: (dirPath: string) => Promise<FileInfo>
      getFolderCoverInfo: (
        filePath: string
      ) => Promise<{ coverPath?: string; coverFileName?: string }>
      getVideoMetadata: (
        videoPath: string
      ) => Promise<{ duration: number | null; width: number | null; height: number | null }>
      clearExpiredCache: () => void
      // 工具函数
      isImageFile: (file: FileInfo) => boolean
      isVideoFile: (file: FileInfo) => boolean
      determineMediaType: (files: FileInfo[]) => 'image' | 'video' | 'mixed' | 'empty' | string
    }
    favorite: {
      getFavorites: (order: string, module: string) => Promise<any[]>
      getFavorite: (id: number, module: string) => Promise<any | null>
      isFavorited: (fullPath: string, module: string) => Promise<boolean>
      addFavorite: (fullPath: string, module: string, tagIds?: string) => Promise<number>
      deleteFavorite: (id: number) => Promise<void>
      deleteFavoriteByPath: (fullPath: string, module: string) => Promise<void>
      toggleFavorite: (fullPath: string, module: string) => Promise<boolean>
      getFavoriteCount: (module?: string) => Promise<number>
      updateFavoriteTags: (id: number, tagIds: string) => Promise<void>
      getFavoriteTags: (id: number) => Promise<any[]>
      getFavoritesByTags: (tagIdstr: string, order?: string, module?: string) => Promise<any[]>
      clearFavorites: (module?: string) => Promise<boolean>
    }
    rating: {
      getRating: (fullPath: string, module: string) => Promise<number>
      getAllRatings: (module: string) => Promise<Record<string, number>>
      setRating: (fullPath: string, module: string, rating: number) => Promise<void>
      deleteRating: (fullPath: string, module: string) => Promise<void>
    }
    /** 作品移动后按路径引用的关联记录迁移（收藏/评分/标签/历史/精彩片段/封面缓存/阅读统计） */
    pathMigration: {
      countAffected: (srcPath: string) => Promise<{
        favorites: number
        ratings: number
        folderTags: number
        browseHistory: number
        downloadHistory: number
        videoBookmarks: number
        videoCovers: number
        readingSessions: number
      }>
      /** 批量版 countAffected：各表只读一次，结果与入参一一对应 */
      countAffectedBatch: (srcPaths: string[]) => Promise<
        Array<{
          favorites: number
          ratings: number
          folderTags: number
          browseHistory: number
          downloadHistory: number
          videoBookmarks: number
          videoCovers: number
          readingSessions: number
        }>
      >
      migrateByMove: (srcPath: string, destFolderPath: string) => Promise<{
        favorites: number
        ratings: number
        folderTags: number
        browseHistory: number
        downloadHistory: number
        videoBookmarks: number
        videoCovers: number
        readingSessions: number
      }>
      /** 重命名后同步关联记录（同目录改 basename） */
      migrateByRename: (srcPath: string, newName: string) => Promise<{
        favorites: number
        ratings: number
        folderTags: number
        browseHistory: number
        downloadHistory: number
        videoBookmarks: number
        videoCovers: number
        readingSessions: number
      }>
    }
    tag: {
      getTags: (order?: string, namespace?: string) => Promise<any[]>
      getTag: (id: number) => Promise<any>
      getTagByLabel: (label: string, namespace?: string) => Promise<any | null>
      addTag: (label: string, namespace?: string) => Promise<number>
      addFolderTag: (label: string, folderPath: string, namespace?: string) => Promise<number>
      getTagByFolderPath: (folderPath: string, namespace?: string) => Promise<any | null>
      getFolderTags: (order?: string, namespace?: string) => Promise<any[]>
      getNormalTags: (order?: string, namespace?: string) => Promise<any[]>
      isFolderTagged: (folderPath: string, namespace?: string) => Promise<boolean>
      updateTag: (id: number, label: string) => Promise<void>
      deleteTag: (id: number) => Promise<void>
      getTagCount: () => Promise<number>
      getTagsByIds: (ids: string, namespace?: string) => Promise<any[]>
      updateTagSortOrder: (id: number, sortOrder: number) => Promise<void>
      updateTagsSortOrder: (tagSorts: { id: number; sortOrder: number }[]) => Promise<void>
    }
    videoBookmarks: {
      getVideoBookmarks: (videoPath: string, order?: string) => Promise<VideoBookmark[]>
      getAllVideoBookmarks: (order?: string) => Promise<VideoBookmark[]>
      addVideoBookmark: (
        videoPath: string,
        timePoint: number,
        title?: string,
        description?: string
      ) => Promise<number>
      deleteVideoBookmark: (id: number) => Promise<void>
      updateVideoBookmark: (id: number, title?: string, description?: string) => Promise<void>
      getVideoBookmarkCount: (videoPath: string) => Promise<number>
      isTimePointBookmarked: (videoPath: string, timePoint: number) => Promise<boolean>
    }
    specialAttention: {
      init: () => Promise<void>
      add: (entry: {
        source: 'pixiv' | 'jmtt' | 'twitter' | 'weibo' | 'huangguo' | 'pornhub'
        authorId: string
        authorName?: string
        extra?: any
        latestWorkTime?: number
        latestWorkId?: string
        ignoredWorkIds?: string[]
      }) => Promise<{ id: number | undefined }>
      remove: (id: number) => Promise<boolean>
      update: (
        id: number,
        patch: Partial<{
          authorName: string
          extra: any
          latestWorkTime: number
          latestWorkId: string
          ignoredWorkIds: string[]
          sort: number
        }>
      ) => Promise<boolean>
      list: () => Promise<
        Array<{
          id?: number
          source: 'pixiv' | 'jmtt' | 'twitter' | 'weibo' | 'huangguo' | 'pornhub'
          authorId: string
          authorName?: string | null
          extra?: any | null
          createdAt?: number
          latestWorkTime?: number | null
          latestWorkId?: string | null
          ignoredWorkIds?: string[]
        }>
      >
      increasePriority: (id: number, delta?: number) => Promise<boolean>
      decreasePriority: (id: number, delta?: number) => Promise<boolean>
      swapPriority: (id1: number, id2: number) => Promise<boolean>
    }
    browseHistory: {
      addBrowseHistory: (fullPath: string, module: string) => Promise<boolean>
      getBrowseHistory: (limit?: number, module?: string) => Promise<any[]>
      deleteBrowseHistory: (id: number) => Promise<boolean>
      clearBrowseHistory: (module?: string) => Promise<boolean>
      cleanupOldHistory: (maxCount?: number) => Promise<void>
    }
    readingSession: {
      startSession: (params: { module: string; fullPath: string; title: string }) => Promise<number | null>
      heartbeat: (id: number, activeSeconds: number, pagesRead: number) => Promise<void>
      endSession: (id: number, activeSeconds: number, pagesRead: number) => Promise<void>
      getStatsOverview: () => Promise<{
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
      }>
      getStatsDaily: (days: number) => Promise<Array<{ date: string; seconds: number; works: number }>>
      getStatsHourly: () => Promise<Array<{ hour: number; seconds: number }>>
      getStatsTopWorks: (
        limit?: number,
        metric?: 'seconds' | 'sessions' | 'pages'
      ) => Promise<
        Array<{ title: string; full_path: string; module: string; seconds: number; sessions: number; pages: number; lastDate: string }>
      >
      getStatsModules: () => Promise<Array<{ module: string; seconds: number; sessions: number; works: number }>>
    }
    downloadHistory: {
      /** site 为来源站点（如 jmtt / 4khd / pornhub），统计页按站点区分下载量时用 */
      addDownloadHistory: (fullPath: string, module: string, site?: string) => Promise<boolean>
      getDownloadHistory: (limit?: number, module?: string) => Promise<any[]>
      /** 按月份、站点聚合；site 为空串表示站点未知 */
      getDownloadMonthlyStats: () => Promise<Array<{ month: string; site: string; count: number }>>
      deleteDownloadHistory: (id: number) => Promise<boolean>
      clearDownloadHistory: (module?: string) => Promise<boolean>
      cleanupOldDownloadHistory: (maxCount?: number) => Promise<void>
    }
    treeCache: {
      load: (namespace: string, roots: string[]) => Promise<{
        version: number
        namespace: string
        roots: string[]
        builtAt: string
        nodes: Array<{ p: string; n: string; l: number; m: number; f: number; i: number; v: number; c: string | null; ct: string }>
      } | null>
      refresh: (namespace: string, roots: string[]) => Promise<{
        version: number
        namespace: string
        roots: string[]
        builtAt: string
        nodes: Array<{ p: string; n: string; l: number; m: number; f: number; i: number; v: number; c: string | null; ct: string }>
      } | null>
      get: (namespace: string) => Promise<{
        version: number
        namespace: string
        roots: string[]
        builtAt: string
        nodes: Array<{ p: string; n: string; l: number; m: number; f: number; i: number; v: number; c: string | null; ct: string }>
      } | null>
      /**
       * 作品库计数。leafFolders 为叶子文件夹数（没有子目录的文件夹，分章存放的每章各算一个），
       * videoFiles 为视频文件数；算不算作品由调用方按模块定（漫画按叶文件夹、电影按视频文件）
       */
      workCounts: (
        namespace: string,
        roots: string[]
      ) => Promise<{
        leafFolders: number
        videoFiles: number
      } | null>
      rescanDir: (
        namespace: string,
        dirPath: string,
        noLeaf?: boolean
      ) => Promise<
        Array<{ name: string; fullPath: string; isLeaf: boolean; fileCount: number; coverPath?: string; contentType: string }> | null
      >
      children: (
        namespace: string,
        dirPath: string,
        noLeaf?: boolean
      ) => Promise<
        Array<{ name: string; fullPath: string; isLeaf: boolean; fileCount: number; coverPath?: string; contentType: string }> | null
      >
      onUpdated: (callback: (namespace: string) => void) => () => void
    }
    server: {
      status: () => Promise<{ running: boolean; port: number }>
      start: () => Promise<{ success: boolean; port?: number; error?: string }>
      stop: () => Promise<{ success: boolean; error?: string }>
      setResourcePath: (resourcePath: string) => Promise<{ success: boolean }>
      setVideoResourcePath: (videoResourcePath: string) => Promise<{ success: boolean }>
      setResourcePaths: (resourcePaths: string[]) => Promise<{ success: boolean }>
      setVideoResourcePaths: (videoResourcePaths: string[]) => Promise<{ success: boolean }>
    }
    closeConfig: {
      get: () => Promise<{ closeToTray: boolean; dontRemind: boolean }>
      set: (config: { closeToTray: boolean; dontRemind: boolean }) => Promise<void>
      reset: () => Promise<void>
      respond: (response: { closeToTray: boolean; dontRemind: boolean }) => Promise<void>
      onShowDialog: (callback: () => void) => () => void
      reportActiveDownloads: (count: number) => void
      onShowDownloadDialog: (callback: (count: number) => void) => () => void
      respondDownloadClose: (response: { action: 'exit' | 'tray' }) => Promise<void>
    }
    databaseBackup: {
      createBackup: (backupPath?: string) => Promise<string>
      restoreBackup: (backupFilePath: string) => Promise<void>
      getBackupList: (
        backupPath?: string
      ) => Promise<Array<{ fileName: string; filePath: string; size: number; createdAt: Date }>>
      deleteBackup: (backupFilePath: string) => Promise<void>
      setupScheduledBackup: (intervalInWeeks: number, backupPath?: string) => NodeJS.Timeout
      cancelScheduledBackup: (timerId: NodeJS.Timeout) => void
      getDatabasePath: () => string
      getBackupDirectory: (customPath?: string) => string
    }
    clipboard: {
      readText: () => Promise<string>
    }
    windowManager: {
      create: (options?: {
        route?: string
        title?: string
        width?: number
        height?: number
      }) => Promise<{ success: boolean }>
      toggleGrid: () => Promise<{
        tiled: boolean
        windowCount: number
        rows?: number
        cols?: number
      }>
      /** 本窗口所在屏当前是否处于宫格态 */
      getGridState: () => Promise<boolean>
      /** 订阅宫格态变化（返回注销函数） */
      onGridStateChanged: (callback: (tiled: boolean) => void) => () => void
    }
    subtitle: {
      checkCache: (videoPath: string) => Promise<SubtitleCacheInfo>
      generate: (videoPath: string, options?: GenerateOptions) => Promise<string>
      cancelGenerate: () => Promise<void>
      parseVtt: (vttPath: string) => Promise<SubtitleSegment[]>
      getModels: () => Promise<ModelInfo[]>
      downloadModel: (modelName: WhisperModelName) => Promise<void>
      deleteModel: (modelName: WhisperModelName) => Promise<void>
      getSettings: () => Promise<SubtitleSettings>
      updateSettings: (settings: Partial<SubtitleSettings>) => Promise<void>
      clearCache: () => Promise<void>
      getStatus: () => Promise<{ isGenerating: boolean }>
      getDataInfo: () => Promise<{ dataDir: string; dataSize: number; dataSizeFormatted: string }>
      selectDataDir: () => Promise<string | null>
      migrateData: (newPath: string) => Promise<{ success: boolean }>
      onGenerateProgress: (callback: (progress: GenerateProgress) => void) => () => void
      onDownloadProgress: (
        callback: (progress: {
          model: string
          percent: number
          receivedBytes: number
          totalBytes: number
        }) => void
      ) => () => void
      onRealtimeText: (callback: (text: string, isFinal: boolean) => void) => () => void
      getBinaryStatus: () => Promise<{
        whisperInstalled: boolean
        ffmpegInstalled: boolean
        whisperPath: string
        ffmpegPath: string
      }>
      downloadWhisper: () => Promise<{ success: boolean; error?: string }>
      downloadFfmpeg: () => Promise<{ success: boolean; error?: string }>
      onBinaryDownloadProgress: (
        callback: (progress: {
          binary: 'whisper' | 'ffmpeg'
          percent: number
          status: 'downloading' | 'extracting' | 'done'
        }) => void
      ) => () => void
      translate: (
        segments: SubtitleSegment[],
        from: string,
        to: string
      ) => Promise<{
        success: boolean
        segments?: SubtitleSegment[]
        error?: string
      }>
      translateSingle: (
        text: string,
        from: string,
        to: string
      ) => Promise<{
        success: boolean
        translated?: string
        error?: string
      }>
      clearTranslateCache: () => Promise<{ success: boolean }>
      onTranslateProgress: (
        callback: (progress: { current: number; total: number; percent: number }) => void
      ) => () => void
      onTranslateSegment: (
        callback: (data: { segment: SubtitleSegment; index: number }) => void
      ) => () => void
      getTranslateModels: () => Promise<
        Array<{
          alias: string
          displayName: string
          size: string
          sizeBytes: number
          downloadUrl: string
          downloaded: boolean
          path?: string
        }>
      >
      downloadTranslateModel: (modelAlias: string) => Promise<{ success: boolean; error?: string }>
      deleteTranslateModel: (modelAlias: string) => Promise<{ success: boolean; error?: string }>
      onTranslateModelDownloadProgress: (
        callback: (progress: {
          modelAlias: string
          percent: number
          receivedBytes: number
          totalBytes: number
          status: 'downloading' | 'done'
        }) => void
      ) => () => void
      // LLM 模块管理
      getLlmModuleStatus: () => Promise<{
        installed: boolean
        version: string | null
        installedAt: string | null
        moduleDir: string
        moduleSize: number
        moduleSizeFormatted: string
        bundledZipAvailable: boolean
      }>
      autoInstallLlmModule: () => Promise<{ success: boolean; error?: string }>
      downloadLlmModuleFromRemote: () => Promise<{ success: boolean; error?: string }>
      onLlmDownloadProgress: (
        callback: (progress: {
          status: 'downloading' | 'extracting' | 'done' | 'error'
          percent: number
          error?: string
        }) => void
      ) => () => void
      uninstallLlmModule: () => Promise<{ success: boolean; error?: string }>
    }
    videoCover: {
      get: (videoPath: string) => Promise<string | null>
      saveFromDataUrl: (videoPath: string, dataUrl: string) => Promise<string | null>
      saveFromBase64: (videoPath: string, base64: string) => Promise<string | null>
      generate: (videoPath: string, timeOffset?: number) => Promise<string | null>
      delete: (videoPath: string) => Promise<boolean>
      clearAll: () => Promise<number>
      getInfo: () => Promise<{ coverDir: string; size: number }>
    }
    imageCover: {
      get: (imagePath: string) => Promise<string | null>
      saveFromDataUrl: (imagePath: string, dataUrl: string) => Promise<string | null>
      delete: (imagePath: string) => Promise<boolean>
      clearAll: () => Promise<number>
      getInfo: () => Promise<{ coverDir: string; size: number }>
      renameByPaths: (pairs: Array<[string, string]>) => Promise<number>
    }
    videoTranscoder: {
      transcode: (
        inputPath: string
      ) => Promise<{ success: boolean; outputPath?: string; error?: string }>
      getStatus: () => Promise<{
        isRunning: boolean
        percent: number
        fps: number
        stage: 'idle' | 'probe' | 'encode' | 'done' | 'error' | 'cancelled'
        originalPath: string
        outputPath: string
        error?: string
      }>
      cancel: () => Promise<boolean>
      replaceWithFixed: (
        originalPath: string,
        fixedPath: string,
        renameToOriginal: boolean
      ) => Promise<{ success: boolean; finalPath?: string; error?: string }>
      onProgress: (
        callback: (progress: {
          currentTime: number
          totalTime: number
          percent: number
          fps: number
          stage: 'probe' | 'encode' | 'done'
        }) => void
      ) => () => void
      onComplete: (
        callback: (result: {
          success: boolean
          outputPath?: string
          originalPath?: string
          error?: string
        }) => void
      ) => () => void
    }
    missav: {
      getActresses: () => Promise<Array<{ name: string; slug: string; cover: string }>>
      getVideos: (
        slug: string,
        page?: number,
        sort?: string
      ) => Promise<{
        list: Array<{ title: string; href: string; url: string; cover: string }>
        page: number
        hasMore: boolean
      }>
      getVideoBTLinks: (dvdId: string) => Promise<
        Array<{
          magnet: string
          name: string
          size: string
          date: string
          isHd: boolean
        }>
      >
      getVideoInfo: (url: string) => Promise<{
        title: string
        coverUrl: string
        sources: Array<{ key: string; url: string; label: string }>
        m3u8Url: string
        referer: string
        origin: string
        host: string
      }>
      attachStreamHeaders: (payload: {
        referer: string
        origin: string
        hosts: string[]
      }) => Promise<boolean>
      detachStreamHeaders: () => Promise<boolean>
      checkAccess: () => Promise<boolean>
      ping: () => Promise<boolean>
    }
    huangguo: {
      getVideoInfo: (pageUrl: string) => Promise<{
        success: boolean
        error?: string
        title?: string
        contentId?: string
        m3u8Url?: string
        /** 各集 m3u8 地址（含 auth_key），键为集数 */
        episodes?: Array<{ ep: string; url: string }>
      }>
      getPageInfo: (pageUrl: string) => Promise<{
        success: boolean
        title?: string
        episodes?: number[]
        cover?: string
        error?: string
      }>
      getPlayUrl: (
        videoId: string | number,
        ep?: string | number
      ) => Promise<{
        success: boolean
        videoUrl?: string
        /** CDN 鉴权请求头（x-cdn-auth / x-cdn-app），下载 m3u8 时需附带 */
        cdnHeaders?: Record<string, string>
        duration?: number
        title?: string
        error?: string
      }>
      /** 下载并解密加密图片（封面等），返回 blob URL；失败返回空串 */
      decryptImage: (url: string) => Promise<string>
      startDownload: (payload: {
        m3u8Url: string
        quality?: string
        savePath: string
        siteUrl?: string
        /** CDN 鉴权请求头（来自 getPlayUrl 回包），m3u8 请求需要 */
        cdnHeaders?: Record<string, string>
      }) => Promise<{
        success: boolean
        error?: string
        outputPath?: string
        quality?: string
        segments?: number
        duration?: number
      }>
      cancelDownload: () => Promise<{ success: boolean; message?: string }>
      onProgress: (
        callback: (progress: { type: string; [key: string]: unknown }) => void
      ) => () => void
    }
    fanqie: {
        /** 书架（fanqie_shelf 表 CRUD） */
        shelf: {
        getShelf: () => Promise<
          Array<{
            bookId: string
            title: string
            subtitle?: string
            abstract?: string
            coverUrl?: string
            episodeCount?: number
            tagText?: string
            /** JSON 字符串 [from, to] */
            tagColors?: string
            lastEpisodeIndex?: number
            lastTime?: number
            /** 系列各季 JSON：[{bookId,title,lastEpisodeIndex?,lastTime?}] */
            seasons?: string
            /** 最后观看的季 bookId */
            lastSeasonId?: string
            createdAt: number
            updatedAt: number
          }>
        >
        addBook: (book: {
          bookId: string
          title: string
          subtitle?: string
          abstract?: string
          coverUrl?: string
          episodeCount?: number
          tagText?: string
          tagColors?: string
          lastEpisodeIndex?: number
          lastTime?: number
          seasons?: string
          lastSeasonId?: string
        }) => Promise<void>
        removeBook: (bookId: string) => Promise<void>
        updateSeasons: (bookId: string, seasonsJson: string) => Promise<void>
        updateProgress: (
        bookId: string,
        lastEpisodeIndex: number,
        lastTime: number,
        lastSeasonId?: string
      ) => Promise<void>
        updateBookInfo: (
          bookId: string,
          patch: {
            title?: string
            subtitle?: string
            abstract?: string
            coverUrl?: string
            episodeCount?: number
            tagText?: string
            tagColors?: string
          }
        ) => Promise<void>
      }

      /** 搜索（综合 tab，过滤出短剧+漫剧视频内容；offset 翻页，空数组即到底） */
      search: (
        query: string,
        offset?: number
      ) => Promise<
        Array<{
          bookId: string
          title: string
          subtitle?: string
          abstract?: string
          category?: string
          coverUrl?: string
          episodeCount?: number
          tagText?: string
          tagColors?: [string, string]
        }>
      >
      /** 漫剧首页 feed（"值得一看的漫剧"）：内部游标分页，首次调用拉第一页、
       *  后续调用自动翻页，到底返回空数组；重新开始前先 resetLatest */
      latest: () => Promise<
        Array<{
          bookId: string
          title: string
          subtitle?: string
          abstract?: string
          category?: string
          coverUrl?: string
          episodeCount?: number
          tagText?: string
          tagColors?: [string, string]
        }>
      >
      /** 重置漫剧 feed 会话（重新进入"最新"tab 时调用） */
      resetLatest: () => void
      /** 系列详情：标题 + 剧集表（videoId 即 all_items 的 item_id） */
      getSeries: (
        seriesId: string,
        titleHint?: string
      ) => Promise<{
        seriesId: string
        title: string
        episodes: Array<{ videoId: string; title: string; index: number }>
      }>
      /** 准备某集播放：缓存命中直接返回，否则下载+解密+缓存 */
      ensureEpisode: (
        seriesId: string,
        videoId: string,
        episodeIndex?: number,
        onProgress?: (p: {
          stage: 'resolve' | 'download' | 'decrypt' | 'done'
          got?: number
          total?: number
        }) => void
      ) => Promise<{ url: string; path: string; codec: string }>
      /** 相关系列（同作品的其它季，如第一季/第二季；单季返回空数组） */
      relatedSeasons: (seriesId: string) => Promise<
        Array<{ bookId: string; title: string; alias?: string; episodeCount?: number }>
      >
      /** 预取下一集（后台静默，失败忽略） */
      prefetchEpisode: (seriesId: string, videoId: string, episodeIndex?: number) => void
      /** 设备状态（registered=false 或 cooldown=true 时 UI 提示重试） */
      getDeviceStatus: () => Promise<{
        registered: boolean
        cooldown: boolean
        deviceId?: string
      }>
      /** 重置设备并重新注册 */
      resetDevice: () => Promise<void>
      /** 某集是否已缓存 */
      hasEpisode: (seriesId: string, videoId: string) => Promise<boolean>
      /** 删除单集缓存（播放失败自愈用，重试时重新下载） */
      deleteEpisode: (seriesId: string, videoId: string) => void
      /** 缓存统计与清理 */
      getCacheSize: () => Promise<number>
      clearCache: () => Promise<void>
      /** 本地路径 → fqvideo:// 播放地址 */
      toPlayUrl: (filePath: string) => string
      getCacheDir: () => Promise<string>
    }
    pornhub: {
      getVideoInfo: (pageUrl: string) => Promise<{
        success: boolean
        error?: string
        pageUrl?: string
        title?: string
        uploader?: string
        duration?: number
        cover?: string
        videoId?: string
        /** 按「mp4 优先、清晰度降序」排序的下载源 */
        sources?: Array<{ label: string; url: string; format: 'mp4' | 'm3u8'; quality: number }>
      }>
      getModelVideos: (pageUrl: string, page?: number) => Promise<{
        success: boolean
        error?: string
        page?: number
        hasMore?: boolean
        list?: Array<{ vkey: string; url: string; title: string; duration: string; cover: string }>
      }>
      startDownload: (payload: {
        videoUrl: string
        format: 'mp4' | 'm3u8'
        quality?: number | string
        savePath: string
        pageUrl?: string
      }) => Promise<{
        success: boolean
        error?: string
        outputPath?: string
        quality?: string
        segments?: number
        duration?: number
      }>
      cancelDownload: () => Promise<{ success: boolean; message?: string }>
      onProgress: (
        callback: (progress: { type: string; [key: string]: unknown }) => void
      ) => () => void
    }
    kanav: {
      getVideoInfo: (pageUrl: string) => Promise<{
        success: boolean
        error?: string
        pageUrl?: string
        title?: string
        videoId?: string
        nid?: number
        sources?: Array<{ label: string; url: string; format: 'mp4' | 'm3u8'; quality: number }>
      }>
      startDownload: (payload: {
        videoUrl: string
        format: 'mp4' | 'm3u8'
        quality?: number | string
        savePath: string
      }) => Promise<{
        success: boolean
        error?: string
        outputPath?: string
        quality?: string
        segments?: number
        duration?: number
      }>
      cancelDownload: () => Promise<{ success: boolean; message?: string }>
      onProgress: (
        callback: (progress: { type: string; [key: string]: unknown }) => void
      ) => () => void
    }
    /** WordPress 图集站（xiuren / nudecosplay / cosplaytele：同一模板换配置） */
    wpGallery: {
      siteInfo: (site: string) => {
        key: string
        home: string
        feeds: Array<{ key: string; label: string }>
        hasRating: boolean
        imageProxy: boolean
      }
      list: (
        site: string,
        query: {
          feed?: string
          page?: number
          keyword?: string
          rating?: string
          category?: string
          tag?: string
          blockAI?: boolean
        }
      ) => Promise<{
        items: Array<WpGalleryItem>
        page: number
        totalPages?: number
        total?: number
        hasNext: boolean
      }>
      categories: (site: string, rating?: string) => Promise<Array<{ id: string; name: string }>>
      detail: (site: string, idOrSlug: string) => Promise<WpGalleryDetail>
      getImage: (site: string, url: string) => Promise<ArrayBuffer>
      downloadImage: (site: string, url: string, savePath: string) => Promise<void>
    }
    rule34video: {
      list: (payload: {
        page?: number
        cursor?: string
        keyword?: string
        sort?: string
      }) => Promise<{
        items: Array<Rule34VideoItem>
        page: number
        hasNext: boolean
        cursor: string
      }>
      categoryList: (payload: {
        category: string
        page?: number
      }) => Promise<{
        items: Array<Rule34VideoItem>
        page: number
        hasNext: boolean
        cursor: string
      }>
      catalog: (
        group: string,
        offset?: number
      ) => Promise<{
        groups: Array<{ slug: string; name: string }>
        items: Array<{ n: string; url: string }>
        total: number
      }>
      videos: (id: string) => Promise<{
        id: string
        title: string
        cover: string
        url: string
        referer: string
        hosts: string[]
        sources: Array<{ quality: number; label: string; url: string; referer: string }>
      }>
      startDownload: (payload: {
        url: string
        referer: string
        savePath: string
      }) => Promise<{ success: boolean; error?: string; outputPath?: string }>
      cancelDownload: () => Promise<{ success: boolean; message?: string }>
      onProgress: (
        callback: (progress: { type: string; [key: string]: unknown }) => void
      ) => () => void
    }
    /** @electron/llm 提供的本地 LLM API */
    electronAi: {
      create: (options: {
        modelAlias: string
        systemPrompt?: string
        initialPrompts?: Array<{
          role: 'system' | 'user' | 'assistant'
          type: 'text' | 'image' | 'audio'
          content: string | ArrayBuffer
        }>
        topK?: number
        temperature?: number
      }) => Promise<void>
      destroy: () => Promise<void>
      prompt: (
        input: string,
        options?: {
          responseJSONSchema?: object
          requestUUID?: string
          timeout?: number
        }
      ) => Promise<string>
      promptStreaming: (
        input: string,
        options?: {
          responseJSONSchema?: object
          requestUUID?: string
          timeout?: number
        }
      ) => Promise<AsyncIterableIterator<string>>
      abortRequest: (requestUUID: string) => void
    }
  }
}
