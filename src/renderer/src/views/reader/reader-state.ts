import { computed, ref } from 'vue'
import pinia, { useSettingStore } from '@renderer/plugins/store'

const settingStore = useSettingStore(pinia)

// 图片缩放倍率（阅读器内 Ctrl+滚轮调整）：会话内状态不持久化，切换作品时由阅读器重置
export const imageZoom = ref(1)

// 阅读器进度条显示开关：由设置页「阅读设置」控制，持久化保存
export const showProgressBar = computed(() => settingStore.setting.showReaderProgress ?? true)

// 漫画双页模式（一屏两页）：由设置页「阅读设置」控制，持久化保存
export const doublePageMode = computed(() => settingStore.setting.doublePageMode ?? false)

// 阅读模式：'page' 左右翻页，'scroll' 上下滚动
export const readingMode = computed(() => settingStore.setting.readingMode ?? 'page')

// 翻页方向：'normal' 普通模式，'manga' 日漫模式（双页时当前页在右）
export const pageDirection = computed(() => settingStore.setting.pageDirection ?? 'normal')

// 控制栏显示方式：'hover' 鼠标移动到边缘显示（自动隐藏），'click' 点击作品区域切换显示（手动隐藏）
export const controlsDisplayMode = computed(() => settingStore.setting.controlsDisplayMode ?? 'hover')

// 自动播放间隔（毫秒）：设置页存储秒，转换为阅读器使用的毫秒
export const autoPlayInterval = computed(() => {
  const seconds = Number(settingStore.setting.autoPlayInterval)
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 3) * 1000
})

// ===== 沉浸式阅读（盖住式，设置项 immersiveMode：off/on/tile）=====
// off=关闭；on=始终开启；tile=宫格平铺（多窗分屏）时自动开启。
// 布局不动：阅读器 overlay Teleport 到 body 后 fixed 钉在视口，直接盖住
// 侧栏与顶部栏；飞行动画的层/舞台也以视口为目标矩形——黑色画面扩开时把
// 原界面逐渐吞掉、收拢时逐步露出。书架/视频 overlay、missav、路由模式
// 三个入口与 use-media-card 的几何取点共用这一开关
// 宫格态由主进程按屏维护（window-tiler），启动查一次初值、之后随
// 平铺/还原/跨屏重排推送更新（阅读中切换也会实时生效）
export const windowInGrid = ref(false)
if (typeof window !== 'undefined' && window.windowManager?.onGridStateChanged) {
  void window.windowManager.getGridState().then((tiled) => {
    windowInGrid.value = tiled
  })
  window.windowManager.onGridStateChanged((tiled) => {
    windowInGrid.value = tiled
  })
}
export const immersiveCover = computed(() => {
  const mode = settingStore.setting.immersiveMode
  if (mode === 'on') return true
  if (mode === 'tile') return windowInGrid.value
  return false
})

// 切换并持久化到设置（阅读器内的开关按钮与设置页共用同一份数据）
export function setShowReaderProgress(value: boolean) {
  settingStore.setSetting({ ...settingStore.setting, showReaderProgress: value })
}

export function setDoublePageMode(value: boolean) {
  settingStore.setSetting({ ...settingStore.setting, doublePageMode: value })
}

export function setReadingMode(value: 'page' | 'scroll') {
  settingStore.setSetting({ ...settingStore.setting, readingMode: value })
}

export function setPageDirection(value: 'normal' | 'manga') {
  settingStore.setSetting({ ...settingStore.setting, pageDirection: value })
}
