import {
  app,
  net,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  globalShortcut,
  clipboard,
  screen,
  Tray,
  Menu,
  nativeImage,
  protocol
} from 'electron'
import path from 'path'
import fs from 'fs'
import { Readable } from 'stream'
import { spawn, execSync } from 'child_process'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '/resources/icon.png?asset'
import log from '../utils/log'
import { setupClipboardWatcher, showClipboardPopup } from '../utils/clipboardWatcher'
import {
  registerAutoUpdate,
  checkUpdate,
  downloadUpdate,
  ignoreVersion,
  installUpdate
} from '../utils/update'
import { getServerInstance } from '../server/index'
import { getDiscoveryInstance } from '../server/discovery'
import * as treeCache from './services/tree-cache'
import {
  getAllModels,
  downloadModel,
  deleteModel as deleteWhisperModel
} from './services/model-manager'
import {
  checkSubtitleCache,
  generateSubtitleProgressive,
  cancelGeneration,
  parseVttFile,
  getGenerationStatus,
  clearSubtitleCache
} from './services/whisper-service'
import {
  readSubtitleSettings,
  getSubtitleDataSize,
  getSubtitleDataDir
} from './services/subtitle-config'
import { getBinaryStatus, downloadWhisper, downloadFfmpeg } from './services/binary-manager'
import {
  toggleWindowGrid,
  setAutoTileWindows,
  ensureGridIfAuto,
  suspendWindowTiler,
  initWindowTiler,
  isWindowInGrid
} from './services/window-tiler'

// ========== 番茄短剧：缓存目录与 fqvideo:// 播放协议 ==========
// 短剧缓存 mp4 的播放地址（dev 模式渲染页为 http 源，file:// 会被拦截，
// 统一走特权协议；handler 校验路径必须位于缓存目录内）
const FANQIE_CACHE_DIR = () => path.join(app.getPath('userData'), 'fanqie-cache')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'fqvideo',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

function registerFanqieProtocol(): void {
  protocol.handle('fqvideo', async (request) => {
    const encoded = request.url.replace(/^fqvideo:\/\/cache\//, '')
    const filePath = decodeURIComponent(encoded)
    const root = path.resolve(FANQIE_CACHE_DIR())
    if (!path.resolve(filePath).startsWith(root + path.sep)) {
      return new Response('forbidden', { status: 403 })
    }
    // 必须支持 Range 请求并带 Content-Type/Length：<video> 的进度条拖动
    // （seek）依赖 206 分片响应，整文件 200 会被媒体栈判定为不可 seek
    let size: number
    try {
      size = (await fs.promises.stat(filePath)).size
    } catch {
      return new Response('not found', { status: 404 })
    }
    const baseHeaders: Record<string, string> = {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes'
    }
    const rangeMatch = request.headers.get('range')?.match(/bytes=(\d*)-(\d*)/)
    if (rangeMatch) {
      const start = rangeMatch[1] ? parseInt(rangeMatch[1], 10) : 0
      const end = Math.min(rangeMatch[2] ? parseInt(rangeMatch[2], 10) : size - 1, size - 1)
      if (start >= size || start > end) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${size}` }
        })
      }
      const nodeStream = fs.createReadStream(filePath, { start, end })
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${size}`
        }
      })
    }
    const nodeStream = fs.createReadStream(filePath)
    return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(size) }
    })
  })
}

import { translateText, translateSegments, clearTranslateCache } from './services/translate-service'
import {
  getAllTranslateModels,
  downloadTranslateModel,
  deleteTranslateModel,
  getTranslateModelPath
} from './services/translate-model-manager'
import {
  isLlmModuleInstalled,
  getLlmModuleInfo,
  autoInstallLlmModule,
  downloadLlmModuleFromRemote,
  loadLlmModule,
  uninstallLlmModule,
  getLlmModuleSize
} from './services/llm-module-manager'
import {
  getCoverPathIfExists,
  saveCoverFromDataUrl,
  saveCoverFromBuffer,
  generateCover,
  deleteCover,
  clearAllCovers,
  getCoverDir,
  getCoverDirSize,
  existsCoverBatch,
  renameCoverByPaths
} from './services/video-cover'
import {
  getCoverPathIfExists as getImageCoverPathIfExists,
  saveCoverFromDataUrl as saveImageCoverFromDataUrl,
  deleteCover as deleteImageCover,
  clearAllCovers as clearAllImageCovers,
  getCoverDir as getImageCoverDir,
  getCoverDirSize as getImageCoverDirSize,
  renameCoverByPaths as renameImageCoverByPaths
} from './services/image-cover'
import {
  transcodeVideo,
  cancelTranscode,
  replaceWithFixed,
  getTranscodeState
} from './services/video-transcoder'
import type {
  WhisperModelName,
  SubtitleLanguage,
  SubtitleSettings,
  TranslateTarget
} from '../typings/subtitle'
import { DEFAULT_SUBTITLE_SETTINGS } from '../typings/subtitle'
/**
 * 目录存在性缓存，避免重复 IO 检查
 */
const ensuredDirs = new Set<string>()
function ensureDir(dirPath: string) {
  if (ensuredDirs.has(dirPath)) return
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
  ensuredDirs.add(dirPath)
}

/** 格式化字节数为可读字符串 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`
}

let mainWindow: BrowserWindow
let tray: Tray | null = null
let isQuitting = false
// 各渲染窗口上报的活跃下载任务数（pending/running/paused），按窗口分别记录
const activeDownloadCounts = new Map<number, number>()
// 已注册 destroyed 清理钩子的 WebContents id（避免重复挂载监听导致 MaxListenersExceededWarning）
const downloadCountCleanupHooks = new Set<number>()

function getActiveDownloadCount(): number {
  let total = 0
  for (const c of activeDownloadCounts.values()) total += c
  return total
}

/**
 * 关闭行为偏好（已合并到数据库 setting）：
 * 主进程仅缓存渲染层同步的最新值，供窗口关闭时同步判断
 */
let closeSettingCache: { closeToTray: boolean; dontRemind: boolean } = {
  closeToTray: true,
  dontRemind: false
}

function createTray(): void {
  const trayIconPath = path.join(__dirname, '../resources/icon.png')
  let trayIcon: Electron.NativeImage
  if (fs.existsSync(trayIconPath)) {
    trayIcon = nativeImage.createFromPath(trayIconPath)
  } else {
    trayIcon = nativeImage.createFromPath(icon)
  }
  // Resize for tray (16x16 on Windows)
  trayIcon = trayIcon.resize({ width: 16, height: 16 })
  tray = new Tray(trayIcon)
  tray.setToolTip('Comic Reader')

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => {
        mainWindow?.show()
        mainWindow?.focus()
      }
    },
    {
      label: '窗口宫格排列 / 还原',
      click: () => {
        toggleWindowGrid()
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])

  tray.setContextMenu(contextMenu)

  // 点击托盘图标显示窗口
  tray.on('click', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })
}

/**
 * 阻断鼠标侧键（浏览器后退/前进）的默认历史导航（app-command 兜底，
 * 渲染层另有 mouseup/auxclick 捕获拦截）：
 * 未拦截时 Chromium 会执行一次历史回退/前进，导致 SPA 路由被意外切走。
 * 侧键在阅读器内的动作（关闭阅读器）由渲染层自行处理。
 * webview（第三方站点）有独立的 webContents，不受影响，站点内侧键照常后退。
 */
function blockSideButtonNavigation(win: BrowserWindow): void {
  // win.webContents.on('app-command', (event, command) => {
  //   if (command === 'browser-backward' || command === 'browser-forward') {
  //     event.preventDefault()
  //   }
  // })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    // 首帧上屏前的窗口底色：取深色主题的侧栏色（= styles/theme.css 的 --ui-rail），
    // 默认的白底会在页面画出来之前闪一下白
    backgroundColor: '#322f3b',
    autoHideMenuBar: true,
    frame: false,
    transparent: false,
    titleBarStyle: 'hidden',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      webSecurity: false,
      webviewTag: true,
      preload: path.join(__dirname, '../preload/index.cjs')
    }
  })
  // 拦截 window.open 及新窗口请求
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // 使用默认浏览器打开链接
    shell.openExternal(url) // 注意：需对url进行安全校验，特别是来自不可信源时
    // 阻止 Electron 创建新窗口
    return { action: 'deny' }
  })
  blockSideButtonNavigation(mainWindow)
  mainWindow.on('ready-to-show', () => {
    setTimeout(() => {
      mainWindow!.show()
    }, 100)
  })

  // 拦截窗口关闭事件，支持最小化到托盘
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      handleWindowClose()
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  globalShortcut.register('CommandOrControl+alt+shift+l', () => {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  })
}

// 站点白名单（构建期固化）：值由 electron.vite.config.ts 在打包时读取
// resources/config/site-whitelist.json 后经 define 注入（__SITE_WHITELIST__ 被
// 替换为数组字面量，直接使用勿再 JSON.parse——数组会被 toString 成非法 JSON
// 静默抛错回退空表）。安装包内不存在该文件、无法事后修改；空数组 = 不限制
declare const __SITE_WHITELIST__: string[]
const SITE_WHITELIST: string[] = Array.isArray(__SITE_WHITELIST__)
  ? __SITE_WHITELIST__.filter((s): s is string => typeof s === 'string')
  : []
if (SITE_WHITELIST.length) {
  log.info('[Main] 站点白名单生效:', SITE_WHITELIST)
}

function getSiteWhitelist(): string[] {
  return SITE_WHITELIST
}

/**
 * 启动时的 @electron/llm 初始化（本地 LLM 翻译，自动安装）。
 * 建窗之后作为后台任务跑：原先在 whenReady 里串行 await，把窗口创建整体推后 ~110ms，
 * 而翻译要等用户打开视频才会用到。改动模块的 IPC（手动安装 / 下载 / 卸载）会先等它结束，
 * 避免和这里并发写同一个模块目录
 */
let llmStartupInit: Promise<void> | null = null
function initLlmInBackground(): Promise<void> {
  llmStartupInit = (async () => {
    try {
      // 首次运行时尝试从内置 ZIP 解压安装（生产环境可能无内置 ZIP，需用户手动下载）
      const installResult = await autoInstallLlmModule()
      if (!installResult.success) {
        log.warn(
          '[Main] @electron/llm 自动安装失败:',
          installResult.error,
          '（用户可从设置页面手动下载）'
        )
      }

      // 加载模块
      if (isLlmModuleInstalled()) {
        const loaded = await loadLlmModule((modelAlias: string) => {
          return getTranslateModelPath(modelAlias)
        })
        if (loaded) {
          log.info('[Main] @electron/llm 加载成功')
        } else {
          log.warn('[Main] @electron/llm 加载失败')
        }
      }
    } catch (err: any) {
      log.warn('[Main] @electron/llm 初始化失败（翻译功能不可用）:', err?.message)
    }
  })()
  return llmStartupInit
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.electron')
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // ========== 站点白名单：渲染层经此获取可用站点（菜单/设置过滤） ==========
  ipcMain.handle('site:getWhitelist', () => getSiteWhitelist())

  // ========== 番茄短剧：播放协议与缓存目录 IPC ==========
  registerFanqieProtocol()
  ipcMain.handle('fanqie:get-cache-dir', () => FANQIE_CACHE_DIR())

  // 多开窗口宫格：窗口增删/跨屏监听（须在首个窗口创建前挂上，主窗口才能被监听到）
  initWindowTiler()
  createWindow()
  // @electron/llm 初始化：建窗之后在后台跑，不挡窗口出现（见 initLlmInBackground）
  void initLlmInBackground()
  createTray()
  // 全局快捷键 Ctrl+Alt+G（平铺 ↔ 还原，作用于焦点屏）
  globalShortcut.register('CommandOrControl+Alt+G', () => {
    toggleWindowGrid()
  })
  // 初始化自动更新
  registerAutoUpdate(mainWindow)

  // 等待主窗口完全加载后再初始化剪切板监听
  mainWindow.webContents.once('did-finish-load', () => {
    setupClipboardWatcher(mainWindow)
  })

  // ========== 远程访问 HTTP 服务器 ==========
  const server = getServerInstance()
  const discovery = getDiscoveryInstance()

  // 从设置中读取是否启用局域网中转服务（默认不启用）
  // 设置由 renderer 通过 IPC 传递，此处先不自动启动
  // renderer 中的 LanServiceSettings.vue 会在设置变更时调用 server:start / server:stop
  log.info('[Main] LAN service will be controlled by user setting (enableLanService)')

  // IPC: 获取服务器状态
  ipcMain.handle('server:status', () => {
    return {
      running: server.isRunning(),
      port: server.getPort()
    }
  })

  // IPC: 启动服务器
  ipcMain.handle('server:start', async () => {
    try {
      const actualPort = await server.start()
      await discovery.start(actualPort)
      return { success: true, port: actualPort }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 停止服务器
  ipcMain.handle('server:stop', async () => {
    try {
      discovery.stop()
      await server.stop()
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 设置资源路径
  ipcMain.handle('server:setResourcePath', (_event, resourcePath: string) => {
    server.setResourcePath(resourcePath)
    return { success: true }
  })

  // IPC: 设置视频资源路径
  ipcMain.handle('server:setVideoResourcePath', (_event, videoResourcePath: string) => {
    server.setVideoResourcePath(videoResourcePath)
    return { success: true }
  })

  // IPC: 设置多个资源根路径（移动端目录树显示全部数据源）
  ipcMain.handle('server:setResourcePaths', (_event, resourcePaths: string[]) => {
    server.setResourcePaths(resourcePaths)
    return { success: true }
  })

  // IPC: 设置多个视频资源根路径
  ipcMain.handle('server:setVideoResourcePaths', (_event, videoResourcePaths: string[]) => {
    server.setVideoResourcePaths(videoResourcePaths)
    return { success: true }
  })

  // ========== 目录树缓存：主进程扫描 + 文件缓存 + watcher 实时增量 ==========
  treeCache.setNotifier((namespace) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tree-cache:updated', namespace)
    }
  })
  ipcMain.handle('tree-cache:load', (_event, namespace: string, roots: string[]) =>
    treeCache.load(namespace, roots)
  )
  ipcMain.handle('tree-cache:refresh', (_event, namespace: string, roots: string[]) =>
    treeCache.refresh(namespace, roots)
  )
  ipcMain.handle('tree-cache:get', (_event, namespace: string) => treeCache.get(namespace))
  ipcMain.handle('tree-cache:work-counts', (_event, namespace: string, roots: string[]) =>
    treeCache.workCounts(namespace, roots)
  )
  ipcMain.handle(
    'tree-cache:rescan-dir',
    (_event, namespace: string, dirPath: string, noLeaf?: boolean) =>
      treeCache.rescanDir(namespace, dirPath, noLeaf === true)
  )
  ipcMain.handle(
    'tree-cache:children',
    (_event, namespace: string, dirPath: string, noLeaf?: boolean) =>
      treeCache.getChildren(namespace, dirPath, noLeaf === true)
  )
  // 提供手动检查的 IPC
  ipcMain.handle('update:check', async () => {
    return checkUpdate(mainWindow)
  })

  // 下载更新的 IPC
  ipcMain.handle('update:download', async () => {
    return downloadUpdate(mainWindow)
  })

  // 忽略版本的 IPC
  ipcMain.handle('update:ignore', async (_, version) => {
    return ignoreVersion(version)
  })

  // 安装更新的 IPC
  ipcMain.handle('update:install', async () => {
    return installUpdate()
  })

  // 获取应用版本信息的 IPC
  ipcMain.handle('app:getVersion', async () => {
    return app.getVersion()
  })
  // 文件夹选择对话框（支持 defaultPath）
  ipcMain.handle('dialog:openDirectory', async (_event, options?: { defaultPath?: string }) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: '选择文件夹',
      defaultPath: options?.defaultPath
    })
    return result
  })
  ipcMain.on('get-window-size', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win ? win.isFullScreen() : false
  })
  ipcMain.handle('window-min', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) win.minimize()
  })
  ipcMain.handle('window-unmax', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) {
      win.setFullScreen(false)
      win.setSize(1280, 720)
      win.center()
    }
  })
  ipcMain.handle('window-max', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) win.setFullScreen(true)
  })
  ipcMain.handle('window-close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win === mainWindow) {
      handleWindowClose()
    } else {
      win.close()
    }
  })

  ipcMain.handle('window-show', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) {
      win.show()
      win.focus()
    }
  })

  // 创建新窗口
  ipcMain.handle(
    'window-create',
    (_event, options?: { route?: string; title?: string; width?: number; height?: number }) => {
      const route = options?.route || '/'
      const title = options?.title || '新窗口'
      const width = options?.width || 1280
      const height = options?.height || 720

      // 新窗口落在焦点屏：取焦点窗口（退而求其次取鼠标）所在显示器的工作区，
      // 居中 + 按窗口数级联偏移（避免连续新开的窗口完全重叠）
      const focused = BrowserWindow.getFocusedWindow()
      const area = (
        focused ? screen.getDisplayMatching(focused.getBounds()) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      ).workArea
      const cascade = (BrowserWindow.getAllWindows().length % 6) * 28
      const x = Math.min(
        Math.max(area.x + Math.floor((area.width - width) / 2) + cascade, area.x),
        area.x + Math.max(0, area.width - width)
      )
      const y = Math.min(
        Math.max(area.y + Math.floor((area.height - height) / 2) + cascade, area.y),
        area.y + Math.max(0, area.height - height)
      )

      const newWin = new BrowserWindow({
        x,
        y,
        width,
        height,
        minWidth: 1024,
        minHeight: 720,
        show: false,
        // 同 createWindow：首帧前不闪白
        backgroundColor: '#322f3b',
        autoHideMenuBar: true,
        frame: false,
        transparent: false,
        titleBarStyle: 'hidden',
        title: title,
        webPreferences: {
          contextIsolation: true,
          sandbox: false,
          webSecurity: false,
          webviewTag: true,
          preload: path.join(__dirname, '../preload/index.cjs')
        }
      })

      newWin.webContents.setWindowOpenHandler(({ url }) => {
        shell.openExternal(url)
        return { action: 'deny' }
      })
      blockSideButtonNavigation(newWin)

      newWin.on('ready-to-show', () => {
        setTimeout(() => {
          newWin.show()
          // 自动宫格：设置开启时，保持所有有窗口的屏处于宫格态
          ensureGridIfAuto()
        }, 100)
      })

      if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
        newWin.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#${route}`)
      } else {
        newWin.loadFile(path.join(__dirname, '../renderer/index.html'), {
          hash: route
        })
      }

      return { success: true }
    }
  )

  // 关闭偏好 IPC：渲染层推送数据库 setting 中的最新值（镜像）
  ipcMain.on(
    'close-setting:sync',
    (_e, setting: { closeToTray?: boolean; dontRemind?: boolean }) => {
      closeSettingCache = {
        closeToTray: !!setting?.closeToTray,
        dontRemind: !!setting?.dontRemind
      }
    }
  )

  // ========== 多开窗口宫格平铺 ==========
  // 触发键语义：宫格中且布局未被拖动/增删 → 还原原位，否则平铺/重排
  ipcMain.handle('window-grid:toggle', () => toggleWindowGrid())
  // 本窗口所在屏当前是否处于宫格态（渲染层启动时查初值；变化经
  // 'window-grid:state-changed' 推送，供沉浸式「宫格时自动」判断）
  ipcMain.handle('window-grid:state', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    return win ? isWindowInGrid(win) : false
  })
  // 自动宫格设置镜像（渲染层数据库 setting 的 autoTileWindows，新开/关闭窗口后自动重排）
  ipcMain.on('window-grid:setting-sync', (_e, setting: { autoTile?: boolean }) => {
    setAutoTileWindows(!!setting?.autoTile)
  })

  // ========== 字幕相关 IPC ==========

  // 字幕设置持久化路径
  function getSubtitleSettingsPath(): string {
    return path.join(app.getPath('userData'), 'subtitle-settings.json')
  }

  function writeSubtitleSettings(settings: SubtitleSettings): void {
    try {
      const settingsPath = getSubtitleSettingsPath()
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8')
    } catch (e) {
      log.warn('[Main] Failed to write subtitle settings:', e)
    }
  }

  // IPC: 检查字幕缓存
  ipcMain.handle('subtitle:check-cache', (_event, videoPath: string) => {
    return checkSubtitleCache(videoPath)
  })

  // IPC: 渐进式生成字幕
  ipcMain.handle(
    'subtitle:generate',
    async (
      _event,
      videoPath: string,
      options?: {
        language: SubtitleLanguage
        model: WhisperModelName
        force?: boolean
      }
    ) => {
      const settings = readSubtitleSettings()
      return generateSubtitleProgressive(videoPath, mainWindow, {
        language: options?.language || settings.defaultLanguage,
        model: options?.model || settings.defaultModel,
        useGpu: settings.useGpu,
        force: options?.force || false
      })
    }
  )

  // IPC: 取消生成
  ipcMain.handle('subtitle:cancel-generate', async () => {
    cancelGeneration()
  })

  // IPC: 解析 VTT 文件
  ipcMain.handle('subtitle:parse-vtt', (_event, vttPath: string) => {
    return parseVttFile(vttPath)
  })

  // IPC: 获取所有模型
  ipcMain.handle('subtitle:get-models', () => {
    return getAllModels()
  })

  // IPC: 下载模型
  ipcMain.handle('subtitle:download-model', async (_event, modelName: WhisperModelName) => {
    return downloadModel(modelName, mainWindow)
  })

  // IPC: 删除模型
  ipcMain.handle('subtitle:delete-model', (_event, modelName: WhisperModelName) => {
    deleteWhisperModel(modelName)
  })

  // IPC: 获取字幕设置
  ipcMain.handle('subtitle:get-settings', () => {
    return readSubtitleSettings()
  })

  // IPC: 更新字幕设置
  ipcMain.handle('subtitle:update-settings', (_event, settings: Partial<SubtitleSettings>) => {
    const current = readSubtitleSettings()
    const updated = { ...current, ...settings }
    writeSubtitleSettings(updated)
  })

  // IPC: 获取字幕数据目录和占用空间
  ipcMain.handle('subtitle:get-data-info', () => {
    const dataDir = getSubtitleDataDir()
    const dataSize = getSubtitleDataSize()
    return {
      dataDir,
      dataSize,
      dataSizeFormatted: formatBytes(dataSize)
    }
  })

  // IPC: 选择字幕数据存储目录
  ipcMain.handle('subtitle:select-data-dir', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: '选择字幕数据存储位置'
    })
    if (result.canceled || !result.filePaths[0]) {
      return null
    }
    return result.filePaths[0]
  })

  // IPC: 迁移字幕数据到新目录
  ipcMain.handle('subtitle:migrate-data', async (_event, newPath: string) => {
    const currentSettings = readSubtitleSettings()
    const oldPath = currentSettings.subtitleDataPath || app.getPath('userData')

    if (oldPath === newPath) return { success: true }

    // 迁移子目录
    const subDirs = ['whisper-models', 'subtitle-cache', 'subtitle-temp']
    for (const subDir of subDirs) {
      const srcDir = path.join(oldPath, subDir)
      const destDir = path.join(newPath, subDir)
      if (fs.existsSync(srcDir)) {
        // 确保目标目录存在
        ensureDir(destDir)
        // 复制所有文件
        const entries = fs.readdirSync(srcDir)
        for (const entry of entries) {
          const src = path.join(srcDir, entry)
          const dest = path.join(destDir, entry)
          if (!fs.existsSync(dest)) {
            fs.copyFileSync(src, dest)
          }
        }
      }
    }

    // 更新设置
    currentSettings.subtitleDataPath = newPath
    writeSubtitleSettings(currentSettings)

    log.info(`[Main] 字幕数据已迁移到: ${newPath}`)
    return { success: true }
  })

  // IPC: 清理字幕缓存
  ipcMain.handle('subtitle:clear-cache', () => {
    clearSubtitleCache()
  })

  // IPC: 获取生成状态
  ipcMain.handle('subtitle:get-status', () => {
    return getGenerationStatus()
  })

  // IPC: 获取二进制文件状态
  ipcMain.handle('subtitle:get-binary-status', () => {
    return getBinaryStatus()
  })

  // IPC: 下载 whisper.cpp
  ipcMain.handle('subtitle:download-whisper', async () => {
    try {
      await downloadWhisper(mainWindow)
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 下载 FFmpeg
  ipcMain.handle('subtitle:download-ffmpeg', async () => {
    try {
      await downloadFfmpeg(mainWindow)
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 翻译字幕段落（批量）
  ipcMain.handle(
    'subtitle:translate',
    async (
      _event,
      segments: Array<{
        id: number
        startTime: number
        endTime: number
        text: string
      }>,
      from: string,
      to: string
    ) => {
      try {
        const translated = await translateSegments(segments, from, to, mainWindow)
        return { success: true, segments: translated }
      } catch (err: any) {
        return { success: false, error: err.message }
      }
    }
  )

  // IPC: 翻译单条文本（按需翻译）
  ipcMain.handle(
    'subtitle:translate-single',
    async (_event, text: string, from: string, to: string) => {
      try {
        const translated = await translateText(text, from, to)
        return { success: true, translated }
      } catch (err: any) {
        return { success: false, error: err.message }
      }
    }
  )

  // IPC: 清理翻译缓存
  ipcMain.handle('subtitle:clear-translate-cache', async () => {
    clearTranslateCache()
    return { success: true }
  })

  // ========== 翻译模型管理 IPC ==========

  // IPC: 获取所有翻译模型
  ipcMain.handle('subtitle:get-translate-models', () => {
    return getAllTranslateModels()
  })

  // IPC: 下载翻译模型
  ipcMain.handle('subtitle:download-translate-model', async (_event, modelAlias: string) => {
    try {
      await downloadTranslateModel(modelAlias, mainWindow)
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 删除翻译模型
  ipcMain.handle('subtitle:delete-translate-model', async (_event, modelAlias: string) => {
    try {
      deleteTranslateModel(modelAlias)
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // ========== LLM 模块管理 IPC ==========

  // IPC: 检查 LLM 模块状态
  ipcMain.handle('llm:check-status', () => {
    const info = getLlmModuleInfo()
    const moduleSize = info.installed ? getLlmModuleSize() : 0
    return {
      ...info,
      moduleSize,
      moduleSizeFormatted: formatBytes(moduleSize)
    }
  })

  // IPC: 从内置 ZIP 自动安装 LLM 模块
  ipcMain.handle('llm:auto-install', async () => {
    try {
      // 先等启动时的后台初始化结束，避免与它并发安装 / 加载
      await llmStartupInit
      const result = await autoInstallLlmModule()
      if (result.success) {
        // 安装成功后自动加载模块
        await loadLlmModule((modelAlias: string) => {
          return getTranslateModelPath(modelAlias)
        })
      }
      return result
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 从 GitHub Releases 远程下载并安装 LLM 模块
  ipcMain.handle('llm:download-from-remote', async () => {
    try {
      // 先等启动时的后台初始化结束，避免与它并发安装 / 加载
      await llmStartupInit
      const result = await downloadLlmModuleFromRemote(mainWindow)
      if (result.success) {
        // 安装成功后自动加载模块
        await loadLlmModule((modelAlias: string) => {
          return getTranslateModelPath(modelAlias)
        })
      }
      return result
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // IPC: 卸载 LLM 模块
  ipcMain.handle('llm:uninstall', async () => {
    // 先等启动时的后台初始化结束，避免模块正在安装 / 加载时被删
    await llmStartupInit
    return uninstallLlmModule()
  })

  // ========== 视频封面缓存 IPC ==========

  // IPC: 检查封面缓存是否存在
  ipcMain.handle('videoCover:get', (_event, videoPath: string) => {
    return getCoverPathIfExists(videoPath)
  })

  // IPC: 从 data URL 保存封面
  ipcMain.handle('videoCover:saveFromDataUrl', (_event, videoPath: string, dataUrl: string) => {
    try {
      return saveCoverFromDataUrl(videoPath, dataUrl)
    } catch (err: any) {
      log.error('[Main] 保存封面失败:', err?.message)
      return null
    }
  })

  // IPC: 从 base64 保存封面（无 data: 前缀）
  ipcMain.handle('videoCover:saveFromBase64', (_event, videoPath: string, base64: string) => {
    try {
      const buffer = Buffer.from(base64, 'base64')
      return saveCoverFromBuffer(videoPath, buffer)
    } catch (err: any) {
      log.error('[Main] 保存封面失败:', err?.message)
      return null
    }
  })

  // IPC: 使用 FFmpeg 生成封面
  ipcMain.handle('videoCover:generate', async (_event, videoPath: string, timeOffset?: number) => {
    try {
      return await generateCover(videoPath, timeOffset ?? 5)
    } catch (err: any) {
      log.error('[Main] 生成封面失败:', err?.message)
      return null
    }
  })

  // IPC: 删除单个封面
  ipcMain.handle('videoCover:delete', (_event, videoPath: string) => {
    return deleteCover(videoPath)
  })

  // IPC: 清空所有封面
  ipcMain.handle('videoCover:clearAll', () => {
    return clearAllCovers()
  })

  // IPC: 获取封面缓存目录信息
  ipcMain.handle('videoCover:getInfo', () => {
    return {
      coverDir: getCoverDir(),
      size: getCoverDirSize()
    }
  })

  // IPC: 批量检查封面缓存是否存在（作品移动前的路径迁移预统计）
  ipcMain.handle('videoCover:existsBatch', (_event, videoPaths: string[]) => {
    return existsCoverBatch(videoPaths)
  })

  // IPC: 批量按路径迁移封面缓存（作品移动后同步缓存文件名）
  ipcMain.handle('videoCover:renameByPaths', (_event, pairs: Array<[string, string]>) => {
    return renameCoverByPaths(pairs)
  })

  // ========== 图片封面缩略图缓存 IPC（存储层，生成在渲染层 canvas） ==========

  // IPC: 检查缩略图缓存是否存在（键含源文件 mtime，命中即新鲜）
  ipcMain.handle('imageCover:get', (_event, imagePath: string) => {
    return getImageCoverPathIfExists(imagePath)
  })

  // IPC: 渲染层生成的缩略图 data URL 写入缓存
  ipcMain.handle('imageCover:saveFromDataUrl', (_event, imagePath: string, dataUrl: string) => {
    try {
      return saveImageCoverFromDataUrl(imagePath, dataUrl)
    } catch (err: any) {
      log.error('[Main] 保存图片封面失败:', err?.message)
      return null
    }
  })

  // IPC: 删除单个图片的全部缩略图缓存（含历史 mtime 条目）
  ipcMain.handle('imageCover:delete', (_event, imagePath: string) => {
    return deleteImageCover(imagePath)
  })

  // IPC: 清空所有图片封面缓存
  ipcMain.handle('imageCover:clearAll', () => {
    return clearAllImageCovers()
  })

  // IPC: 获取缩略图缓存目录信息
  ipcMain.handle('imageCover:getInfo', () => {
    return {
      coverDir: getImageCoverDir(),
      size: getImageCoverDirSize()
    }
  })

  // IPC: 批量按路径迁移缩略图缓存（作品移动后同步缓存文件名）
  ipcMain.handle('imageCover:renameByPaths', (_event, pairs: Array<[string, string]>) => {
    return renameImageCoverByPaths(pairs)
  })

  // ========== 视频转码修复 IPC（修复异常 GOP 导致的播放掉帧抖动） ==========

  // IPC: 转码修复视频（后台非阻塞：立即返回，进度/完成通过事件上报）
  ipcMain.handle('video:transcode', async (_event, inputPath: string) => {
    // 防止重复启动
    if (getTranscodeState().isRunning) {
      return { success: false, error: '已有转码任务正在进行' }
    }

    // fire-and-forget：不 await，转码在后台运行
    transcodeVideo(inputPath, mainWindow).catch((err: any) => {
      log.warn('[Main] 后台转码任务异常:', err?.message)
    })

    return { success: true }
  })

  // IPC: 查询当前转码状态（供渲染层恢复 UI 状态，如刷新/导航后）
  ipcMain.handle('video:getTranscodeStatus', () => {
    return getTranscodeState()
  })

  // IPC: 取消当前转码
  ipcMain.handle('video:cancelTranscode', () => {
    return cancelTranscode()
  })

  // IPC: 删除原文件并将修复版重命名为原文件名
  ipcMain.handle(
    'video:replaceWithFixed',
    (_event, originalPath: string, fixedPath: string, renameToOriginal: boolean) => {
      return replaceWithFixed(originalPath, fixedPath, renameToOriginal)
    }
  )

  // 解压文件函数
  async function extractFile(filePath: string, extractDir: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ext = path.extname(filePath).toLowerCase()

      // 检查7zip是否可用
      let sevenZipCmd = ''
      try {
        // 尝试查找7zip安装路径
        if (process.platform === 'win32') {
          // Windows系统查找7zip
          const possiblePaths = [
            'W:\\Program Files\\7-Zip\\7z.exe',
            'C:\\Program Files\\7-Zip\\7z.exe',
            'C:\\Program Files (x86)\\7-Zip\\7z.exe',
            process.env['ProgramFiles'] + '\\7-Zip\\7z.exe',
            process.env['ProgramFiles(x86)'] + '\\7-Zip\\7z.exe'
          ]

          for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
              sevenZipCmd = p
              break
            }
          }

          if (!sevenZipCmd) {
            // 如果找不到7zip，尝试使用系统自带的tar或使用Node.js解压库
            throw new Error('未找到7zip安装路径')
          }
        }
      } catch (err) {
        console.warn('7zip未安装，使用Node.js解压:', err)
        sevenZipCmd = ''
      }

      if (sevenZipCmd) {
        // 使用7zip解压
        const args = ['x', filePath, `-o${extractDir}`, '-y']
        const child = spawn(sevenZipCmd, args)

        child.on('close', (code) => {
          if (code === 0) {
            resolve()
          } else {
            reject(new Error(`7zip解压失败，退出码: ${code}`))
          }
        })

        child.on('error', (err) => {
          reject(new Error(`7zip解压错误: ${err.message}`))
        })
      } else {
        // 使用Node.js内置解压（支持zip格式）
        if (ext === '.zip') {
          const { extract } = require('zip-lib')
          extract(filePath, extractDir)
            .then(() => resolve())
            .catch((err: any) => reject(new Error(`ZIP解压失败: ${err.message}`)))
        } else {
          reject(new Error(`不支持的解压格式: ${ext}，请安装7zip`))
        }
      }
    })
  }

  ipcMain.handle('download:start', async (_e, payload) => {
    // 生成本次下载的唯一ID，便于日志串联
    const downloadId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const maxRetries = 3
    const baseDelayMs = 1000
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

    const {
      url,
      fileName,
      savePath,
      autoExtract = true,
      headers = {},
      sessionFetch = false
    } = payload || {}
    if (!url || !fileName || !savePath) {
      log.warn('download:invalid-params', { downloadId, url, fileName, savePath })
      throw new Error('缺少必要参数')
    }
    log.info('download:start', {
      downloadId,
      url,
      fileName,
      savePath,
      autoExtract,
      headers: Object.keys(headers || {})
    })

    // 清理文件名，拼接保存路径
    const safeName = String(fileName).replace(/[\\/:*?"<>|]/g, '_')
    const fullPath = path.join(savePath, safeName)
    log.info('download:path-prepared', { downloadId, fullPath })
    ensureDir(savePath)

    // 单次尝试：返回 Promise
    // 下载完成后：按需解压并 resolve（两种下载方式共用）
    const finalize = async (): Promise<{
      savePath: string
      extractedPath?: string
      extracted: boolean
    }> => {
      const ext = path.extname(fullPath).toLowerCase()
      const supportedExts = ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2']
      if (autoExtract && supportedExts.includes(ext)) {
        log.info('download:extract:start', { downloadId, archive: fullPath, ext })
        const extractDir = path.join(savePath, path.basename(fullPath, ext))
        ensureDir(extractDir)
        await extractFile(fullPath, extractDir)
        log.info('download:extract:success', { downloadId, extractDir })
        log.info('download:archive-removed', { downloadId, archive: fullPath })
        return { savePath: extractDir, extractedPath: extractDir, extracted: true }
      }
      return { savePath: fullPath, extracted: false }
    }

    const attemptOnce = () => {
      return new Promise((resolve, reject) => {
        const fileStream = fs.createWriteStream(fullPath)
        let received = 0
        let total = 0
        const cleanup = () => {
          try {
            fileStream.destroy()
          } catch (_) {
            /* noop */
          }
        }

        fileStream.on('error', (err) => {
          log.error('download:file-error', { downloadId, error: err?.message })
          reject(new Error(`文件写入失败: ${err.message}`))
        })

        const onDone = () => {
          finalize()
            .then(resolve)
            .catch((extractErr: any) => {
              log.error('download:extract:error', {
                downloadId,
                error: extractErr?.message || String(extractErr)
              })
              reject(new Error(`下载完成但解压失败: ${extractErr?.message || String(extractErr)}`))
            })
        }

        try {
          if (sessionFetch) {
            // 走 chromium 网络栈（与页面 <video>/fetch 行为一致），自带浏览器 UA/Referer，规避 CDN 防盗链 403
            const fetchOpts: RequestInit = { redirect: 'follow' }
            if (headers && typeof headers === 'object') {
              const h: Record<string, string> = {}
              for (const [k, v] of Object.entries(headers)) {
                if (typeof v === 'string') h[k] = v
              }
              if (Object.keys(h).length) fetchOpts.headers = h
            }
            net
              .fetch(url, fetchOpts)
              .then(async (response: any) => {
                if (!response.ok) {
                  log.warn('download:fetch-bad-status', { downloadId, status: response.status })
                  cleanup()
                  reject(new Error(`HTTP ${response.status}`))
                  return
                }
                const cl = response.headers.get('content-length')
                total = cl ? parseInt(cl, 10) : 0
                const reader = response.body.getReader()
                while (true) {
                  const { done, value } = await reader.read()
                  if (done) break
                  received += value.length
                  fileStream.write(Buffer.from(value))
                }
                fileStream.on('finish', onDone)
                fileStream.end()
              })
              .catch((err: any) => {
                log.error('download:request-error', { downloadId, error: err?.message })
                cleanup()
                reject(new Error(`${url} 请求失败: ${err.message}`))
              })
            log.info('download:fetch-started', { downloadId })
          } else {
            const request = net.request(url)
            if (headers && typeof headers === 'object') {
              for (const [k, v] of Object.entries(headers)) {
                if (typeof v === 'string') request.setHeader(k, v)
              }
            }
            request.on('response', (response: any) => {
              const lenHeader = response.headers?.['content-length']
              total = Array.isArray(lenHeader)
                ? parseInt(lenHeader[0] || '0', 10)
                : parseInt(lenHeader || '0', 10)

              response.on('data', (chunk: Buffer) => {
                received += chunk.length
                fileStream.write(chunk)
              })

              response.on('end', () => {
                log.info('download:response-end', { downloadId, received, total })
                fileStream.on('finish', onDone)
                fileStream.end()
              })

              response.on('error', (err: any) => {
                log.error('download:response-error', { downloadId, error: err?.message })
                cleanup()
                reject(new Error(`响应错误: ${err.message}`))
              })
            })

            request.on('error', (err: any) => {
              log.error('download:request-error', { downloadId, error: err?.message })
              reject(new Error(`${url} 请求失败: ${err.message}`))
            })

            request.end()
            log.info('download:request-ended', { downloadId })
          }
        } catch (err: any) {
          log.error('download:unhandled-error', { downloadId, error: err?.message || String(err) })
          cleanup()
          reject(new Error(`未知错误: ${err?.message || String(err)}`))
        }
      })
    }

    // 重试循环
    let lastErr: any = null
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        log.info('download:attempt', { downloadId, attempt })
        const res: any = await attemptOnce()
        log.info('download:completed', {
          downloadId,
          path: res.extracted ? res.extractedPath : res.savePath,
          extracted: !!res.extracted
        })
        return res
      } catch (e: any) {
        lastErr = e
        log.warn('download:attempt-failed', { downloadId, attempt, error: e?.message || String(e) })
        if (attempt < maxRetries) {
          const wait = baseDelayMs * Math.pow(2, attempt - 1)
          log.info('download:retry-wait', { downloadId, waitMs: wait })
          await delay(wait)
        }
      }
    }
    // 用最后一次错误作为拒绝原因
    throw lastErr || new Error('下载失败')
  })
  // 在 persist:thirdparty 分区拦截下载
  const { session } = require('electron')
  const thirdPartySession = session.fromPartition('persist:thirdparty')
  thirdPartySession.on('will-download', (event, item, webContents) => {
    item.setSavePath('C:/')
    mainWindow.webContents.send('download:prepare', {
      url: item.getURL(),
      fileName: item.getFilename()
    })
    return
  })
})
ipcMain.handle('site:getCookies', async (_e, payload) => {
  try {
    const { session } = require('electron')
    const currentSession = session.fromPartition('persist:thirdparty')
    const cookies = await currentSession.cookies.get({})
    return cookies // 明确返回cookies
  } catch (error) {
    console.error('获取cookies失败:', error)
    return null // 或返回空数组 []，根据你的错误处理逻辑
  }
})

// ========== 站点 webview 管制：渲染层按站点配置登记（见 plugins/site-utils 的 siteView） ==========
// 弹新窗口一律拒绝；地址在站点域名内时改为当前 webview 就地跳转（站内 target=_blank 链接靠这个才点得动）；
// 离开站点域名的导航（页面脚本改地址、站外框架改顶层地址、服务端重定向）一律拦截
const guestNavGuards = new WeakMap<object, Array<() => void>>()
ipcMain.handle('site:restrict-guest', (e, guestId: number, allowedHosts: string[]) => {
  const { webContents } = require('electron')
  const guest = webContents.fromId(guestId)
  // 只允许宿主窗口管制自己页面里的 webview
  if (!guest || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) return false

  const hosts = Array.isArray(allowedHosts) ? allowedHosts.filter((h) => typeof h === 'string') : []
  const isAllowed = (url: string): boolean => {
    try {
      const { protocol, hostname } = new URL(url)
      if (protocol !== 'https:' && protocol !== 'http:') return false
      return hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))
    } catch {
      return false
    }
  }

  guest.setWindowOpenHandler(({ url }) => {
    if (isAllowed(url)) guest.loadURL(url)
    return { action: 'deny' }
  })
  // 重复登记时先撤掉旧监听，避免叠加
  guestNavGuards.get(guest)?.forEach((off) => off())
  const blockIfDisallowed = (event: { preventDefault: () => void }, url: string): void => {
    if (!isAllowed(url)) event.preventDefault()
  }
  const onWillNavigate = (event, url): void => blockIfDisallowed(event, url)
  const onWillRedirect = (event, url): void => blockIfDisallowed(event, url)
  guest.on('will-navigate', onWillNavigate)
  guest.on('will-redirect', onWillRedirect)
  guestNavGuards.set(guest, [
    () => guest.removeListener('will-navigate', onWillNavigate),
    () => guest.removeListener('will-redirect', onWillRedirect)
  ])
  return true
})

// ===== missav 在线播放：为媒体 CDN 注入 Referer/Origin 与 CORS 响应头 =====
// 渲染进程主窗口使用 default session，hls.js 的 XHR 会经过此处拦截
let streamMediaHosts: Set<string> = new Set()
let streamReferer = ''
let streamOrigin = ''
let streamSendListener: ((details: any, cb: (res?: any) => void) => void) | null = null
let streamRecvListener: ((details: any, cb: (res?: any) => void) => void) | null = null

function hostMatches(host: string): boolean {
  for (const h of streamMediaHosts) {
    if (host === h || host.endsWith('.' + h)) return true
  }
  return false
}

ipcMain.handle(
  'missav:stream-attach',
  async (_e, payload: { referer: string; origin: string; hosts: string[] }) => {
    const { session } = require('electron')
    const ses = session.defaultSession
    streamReferer = payload.referer
    streamOrigin = payload.origin
    streamMediaHosts = new Set((payload.hosts || []).filter(Boolean))
    // 已注册则先移除，避免叠加（webRequest 事件单监听，传 null 清除）
    if (streamSendListener) ses.webRequest.onBeforeSendHeaders(null)
    if (streamRecvListener) ses.webRequest.onHeadersReceived(null)

    streamSendListener = (details, callback) => {
      try {
        const host = new URL(details.url).hostname
        if (hostMatches(host)) {
          const headers = { ...details.requestHeaders }
          headers['Referer'] = streamReferer
          headers['Origin'] = streamOrigin
          return callback({ requestHeaders: headers })
        }
      } catch {
        /* ignore */
      }
      callback({ requestHeaders: details.requestHeaders })
    }
    streamRecvListener = (details, callback) => {
      try {
        const host = new URL(details.url).hostname
        if (hostMatches(host)) {
          const headers = { ...details.responseHeaders }
          headers['access-control-allow-origin'] = ['*']
          return callback({ responseHeaders: headers })
        }
      } catch {
        /* ignore */
      }
      callback({ responseHeaders: details.responseHeaders })
    }
    ses.webRequest.onBeforeSendHeaders(streamSendListener)
    ses.webRequest.onHeadersReceived(streamRecvListener)
    return true
  }
)

ipcMain.handle('missav:stream-detach', async () => {
  const { session } = require('electron')
  const ses = session.defaultSession
  if (streamSendListener) {
    ses.webRequest.onBeforeSendHeaders(null)
    streamSendListener = null
  }
  if (streamRecvListener) {
    ses.webRequest.onHeadersReceived(null)
    streamRecvListener = null
  }
  streamMediaHosts.clear()
  return true
})

// 关闭弹窗的 IPC 处理
ipcMain.handle('popup-close', () => {
  const windows = BrowserWindow.getAllWindows()
  const popupWindow = windows.find((w) => w !== mainWindow && w.getTitle().includes('剪切板弹窗'))
  if (popupWindow && !popupWindow.isDestroyed()) {
    popupWindow.hide()
  }
})

// 添加到下载队列的 IPC 处理
ipcMain.on('add-to-download-queue', (_, url: string) => {
  // 这里可以实现添加到下载队列的逻辑
  // 可以调用现有的下载功能
  console.log('添加到下载队列:', url)
  // 可以通过事件或直接调用下载模块来处理
})

// 读取当前剪切板文本内容
ipcMain.handle('clipboard:readText', () => {
  return clipboard.readText() || ''
})

// 显示剪切板弹窗的 IPC 处理
ipcMain.on('show-clipboard-popup', (_, position: 'cursor' | 'bottom-right' = 'cursor') => {
  showClipboardPopup(position)
})

app.on('before-quit', () => {
  isQuitting = true
  // 退出时逐窗关闭，挂起自动宫格重排避免剩余窗口被来回搬动
  suspendWindowTiler()
  // 目录树缓存：落盘脏数据 + 关 watcher
  treeCache.shutdown()
})

app.on('activate', function () {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('window-all-closed', () => {
  // 清理剪切板监听
  const { cleanupClipboardMonitor } = require('../utils/clipboardWatcher')
  cleanupClipboardMonitor()

  // 停止远程访问服务器和 mDNS 发现
  try {
    const discovery = getDiscoveryInstance()
    const server = getServerInstance()
    discovery.stop()
    server.stop()
  } catch (e) {
    // ignore cleanup errors
  }

  if (process.platform !== 'darwin') {
    app.quit()
  }
})

/**
 * 处理窗口关闭行为：根据关闭偏好决定是最小化到托盘还是退出
 * （偏好存于数据库 setting，由渲染层通过 close-setting:sync 镜像到主进程）
 */
function handleWindowClose(): void {
  const config = closeSettingCache

  // 用户已选择「最小化到托盘」且不再提醒：直接最小化到托盘即可，
  // 下载任务不受影响，无需再弹任何确认（包括有活跃下载任务时的退出确认）
  if (config.dontRemind && config.closeToTray) {
    mainWindow.hide()
    return
  }

  // 有活跃下载任务时，先让渲染进程弹出二次确认（退出会中断下载）
  if (getActiveDownloadCount() > 0) {
    mainWindow.webContents.send('show-download-close-dialog', getActiveDownloadCount())
    return
  }

  if (config.dontRemind) {
    // 用户选择了不再提醒且偏好为直接退出，按保存的偏好执行
    isQuitting = true
    app.quit()
    return
  }

  // 通知渲染进程显示关闭确认对话框
  mainWindow.webContents.send('show-close-dialog')
}

// 接收渲染进程的关闭对话框响应（偏好持久化由渲染层写入数据库 setting）
ipcMain.handle(
  'close-dialog-response',
  (_event, response: { closeToTray: boolean; dontRemind: boolean }) => {
    if (response.closeToTray) {
      mainWindow.hide()
    } else {
      isQuitting = true
      app.quit()
    }
  }
)

// 渲染进程上报活跃下载任务数（按窗口记录，避免多窗口互相覆盖）
ipcMain.on('download-queue:active-count', (event, count: number) => {
  activeDownloadCounts.set(event.sender.id, Number(count) || 0)
  // 页面销毁/刷新后清理对应记录（每个 WebContents 只挂一次监听）
  if (!downloadCountCleanupHooks.has(event.sender.id)) {
    downloadCountCleanupHooks.add(event.sender.id)
    event.sender.once('destroyed', () => {
      downloadCountCleanupHooks.delete(event.sender.id)
      activeDownloadCounts.delete(event.sender.id)
    })
  }
})

// 有下载任务时的关闭二次确认响应
ipcMain.handle('download-close-response', (_event, response: { action: 'exit' | 'tray' }) => {
  if (response?.action === 'exit') {
    isQuitting = true
    app.quit()
  } else if (response?.action === 'tray') {
    mainWindow.hide()
  }
  // action 为其他值（取消）时不做处理，窗口保持打开
})
