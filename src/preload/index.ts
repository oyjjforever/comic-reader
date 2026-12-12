import { contextBridge, ipcRenderer, shell } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import fs from 'fs'
import systemInterface from './plugins/systemInterface'
import media from './plugins/media'
import appData from './plugins/appData'
import favorite from './plugins/favorite'
import tag from './plugins/tag'
import videoBookmarks from './plugins/video-bookmarks'
import dlna from './plugins/dlna'
import file from './plugins/file'
import jmtt from './plugins/downloader/jmtt/index'
import pixiv from './plugins/downloader/pixiv'
import twitter from './plugins/downloader/twitter'
import weibo from './plugins/downloader/weibo'
import picaman from './plugins/downloader/picaman/index'
import yfantasy from './plugins/downloader/yfantasy'
import fourkhd from './plugins/downloader/4khd'
import specialAttention from './plugins/special-attention'
import browseHistory from './plugins/browseHistory'
import readingSession from './plugins/readingSession'
import treeCache from './plugins/treeCache'
import downloadHistory from './plugins/downloadHistory'
import databaseBackup from './plugins/databaseBackup'
import subtitle from './plugins/subtitle'
import videoCover from './plugins/video-cover'
import imageCover from './plugins/image-cover'
import videoTranscoder from './plugins/video-transcoder'
import missav from './plugins/missav'
import huangguo from './plugins/downloader/huangguo'
import fanqie from './plugins/fanqie'
import pornhub from './plugins/downloader/pornhub'
import kanav from './plugins/downloader/kanav'
import wpGallery from './plugins/downloader/wpGallery.js'
import rule34video from './plugins/downloader/rule34video.js'
import rating from './plugins/rating'
import pathMigration from './plugins/path-migration'

// 剪切板 IPC 桥接
const clipboard = {
  readText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText')
}

// 远程访问服务器 IPC 桥接
const server = {
  status: () => ipcRenderer.invoke('server:status'),
  start: () => ipcRenderer.invoke('server:start'),
  stop: () => ipcRenderer.invoke('server:stop'),
  setResourcePath: (resourcePath: string) => ipcRenderer.invoke('server:setResourcePath', resourcePath),
  setVideoResourcePath: (videoResourcePath: string) => ipcRenderer.invoke('server:setVideoResourcePath', videoResourcePath),
  setResourcePaths: (resourcePaths: string[]) => ipcRenderer.invoke('server:setResourcePaths', resourcePaths),
  setVideoResourcePaths: (videoResourcePaths: string[]) => ipcRenderer.invoke('server:setVideoResourcePaths', videoResourcePaths)
}

// 窗口管理 IPC 桥接
const windowManager = {
  create: (options?: { route?: string; title?: string; width?: number; height?: number }): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('window-create', options),
  // 多开窗口宫格平铺 / 还原（触发键同 Ctrl+Alt+G）
  toggleGrid: (): Promise<{
    tiled: boolean
    windowCount: number
    rows?: number
    cols?: number
  }> => ipcRenderer.invoke('window-grid:toggle'),
  // 本窗口所在屏当前是否处于宫格态（启动查初值，变化经 onGridStateChanged 推送）
  getGridState: (): Promise<boolean> => ipcRenderer.invoke('window-grid:state'),
  onGridStateChanged: (callback: (tiled: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, tiled: boolean): void => callback(tiled)
    ipcRenderer.on('window-grid:state-changed', listener)
    return () => ipcRenderer.removeListener('window-grid:state-changed', listener)
  }
}

// 关闭行为配置 IPC 桥接
const closeConfig = {
  respond: (response: { closeToTray: boolean; dontRemind: boolean }) => ipcRenderer.invoke('close-dialog-response', response),
  onShowDialog: (callback: () => void) => {
    ipcRenderer.on('show-close-dialog', callback)
    return () => ipcRenderer.removeListener('show-close-dialog', callback)
  },
  reportActiveDownloads: (count: number) => ipcRenderer.send('download-queue:active-count', count),
  onShowDownloadDialog: (callback: (count: number) => void) => {
    ipcRenderer.on('show-download-close-dialog', (_e, count) => callback(count))
    return () => ipcRenderer.removeAllListeners('show-download-close-dialog')
  },
  respondDownloadClose: (response: { action: 'exit' | 'tray' }) =>
    ipcRenderer.invoke('download-close-response', response)
}

// Custom APIs for renderer
const api = {}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('file', file)
    contextBridge.exposeInMainWorld('systemInterface', systemInterface)
    contextBridge.exposeInMainWorld('appData', appData)
    contextBridge.exposeInMainWorld('favorite', favorite)
    contextBridge.exposeInMainWorld('tag', tag)
    contextBridge.exposeInMainWorld('videoBookmarks', videoBookmarks)
    contextBridge.exposeInMainWorld('dlna', dlna)
    contextBridge.exposeInMainWorld('media', media)
    contextBridge.exposeInMainWorld('jmtt', jmtt)
    contextBridge.exposeInMainWorld('pixiv', pixiv)
    contextBridge.exposeInMainWorld('twitter', twitter)
    contextBridge.exposeInMainWorld('picaman', picaman)
    contextBridge.exposeInMainWorld('yfantasy', yfantasy)
    contextBridge.exposeInMainWorld('fourkhd', fourkhd)
    contextBridge.exposeInMainWorld('weibo', weibo)
    contextBridge.exposeInMainWorld('specialAttention', specialAttention)
    contextBridge.exposeInMainWorld('browseHistory', browseHistory)
    contextBridge.exposeInMainWorld('readingSession', readingSession)
    contextBridge.exposeInMainWorld('treeCache', treeCache)
    contextBridge.exposeInMainWorld('downloadHistory', downloadHistory)
    contextBridge.exposeInMainWorld('databaseBackup', databaseBackup)
    contextBridge.exposeInMainWorld('server', server)
    contextBridge.exposeInMainWorld('closeConfig', closeConfig)
    contextBridge.exposeInMainWorld('clipboard', clipboard)
    contextBridge.exposeInMainWorld('windowManager', windowManager)
    contextBridge.exposeInMainWorld('subtitle', subtitle)
    contextBridge.exposeInMainWorld('videoCover', videoCover)
    contextBridge.exposeInMainWorld('imageCover', imageCover)
    contextBridge.exposeInMainWorld('videoTranscoder', videoTranscoder)
    contextBridge.exposeInMainWorld('missav', missav)
    contextBridge.exposeInMainWorld('huangguo', huangguo)
    contextBridge.exposeInMainWorld('fanqie', fanqie)
    contextBridge.exposeInMainWorld('pornhub', pornhub)
    contextBridge.exposeInMainWorld('kanav', kanav)
    contextBridge.exposeInMainWorld('wpGallery', wpGallery)
    contextBridge.exposeInMainWorld('rule34video', rule34video)
    contextBridge.exposeInMainWorld('rating', rating)
    contextBridge.exposeInMainWorld('pathMigration', pathMigration)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.fs = fs
  // @ts-ignore (define in dts)
  window.electronAPI = clipboardAPI
}
