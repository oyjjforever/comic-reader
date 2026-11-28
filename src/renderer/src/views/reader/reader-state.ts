import { computed, nextTick, ref, watch } from 'vue'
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

// ===== 沉浸式阅读（设置项 immersiveReading）=====
// 主布局据 readerActive 收起侧栏与顶部栏，让阅读界面铺满整个应用。
// readerActiveCount 统计挂载中的阅读器实例（书架/视频 overlay、站点、路由
// 模式共用同一个阅读器组件，在组件内配对上报）；immersiveArmed 供卡片打开
// 动画起手提前置位——飞行层要在量几何前先让布局收起（否则层矩形与铺满后
// 的内容区错位），阅读器挂载后由下方 watch 归零，异常未挂载由看门狗兜底
const readerActiveCount = ref(0)
const immersiveArmed = ref(false)
export const readerActive = computed(() => readerActiveCount.value > 0 || immersiveArmed.value)

watch(readerActiveCount, (count) => {
  if (count > 0) immersiveArmed.value = false
})

/** 阅读器实例登记激活：返回幂等的解除函数，供 mounted/activated 与 unmounted/deactivated 配对调用 */
export function engageReaderActive() {
  readerActiveCount.value++
  let disengaged = false
  return () => {
    if (disengaged) return
    disengaged = true
    readerActiveCount.value--
  }
}

/** 卡片打开动画起手：沉浸式开启时提前置位并等主布局收起后再继续量飞行几何 */
export async function armImmersiveLayout() {
  if (!settingStore.setting.immersiveReading || readerActive.value) return
  immersiveArmed.value = true
  // 看门狗：置位后阅读器始终未挂载的异常路径下归还界面，防侧栏/顶部栏被永久盖住
  window.setTimeout(() => {
    if (readerActiveCount.value === 0) immersiveArmed.value = false
  }, 2000)
  await nextTick()
}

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
