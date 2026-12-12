<template>
  <div class="layout-container">
    <!-- 左侧导航栏 -->
    <div class="sidebar">
      <!-- Logo区域 -->
      <div class="logo-section">
        <div class="logo-icon" @click="showAboutDialog">
          <img src="@renderer/assets/icon.png" />
        </div>
      </div>

      <!-- 导航菜单 -->
      <div class="nav-menu">
        <div
          v-for="(item, index) in menuItems"
          :key="index"
          class="menu-item"
          :class="{ active: isMenuActive(item) }"
          @click="handleMenuClick(index, item)"
          @mouseenter="onSitesHover(item, true)"
          @mouseleave="onSitesHover(item, false)"
        >
          <n-icon
            v-if="item.icon"
            size="25"
            :color="isMenuActive(item) ? 'var(--ui-rail-icon-active)' : 'var(--ui-rail-icon)'"
          >
            <component :is="item.icon" />
          </n-icon>
          <img v-if="item.image" :src="item.image" width="30" height="30" />
          <!-- 新作品提示徽章 -->
          <div
            v-if="item.name === 'special-attention' && newArtworkCount > 0"
            class="new-artwork-badge"
          >
            {{ newArtworkCount > 99 ? '99+' : newArtworkCount }}
          </div>
        </div>
      </div>

      <!-- 站点二级菜单（悬浮） -->
      <transition name="sites-flyout">
        <div
          v-if="sitesMenuVisible && (routeMenuConfig.length > 0 || sitesConfig.length > 0)"
          class="sites-submenu"
          @mouseenter="onSitesSubmenuHover(true)"
          @mouseleave="onSitesSubmenuHover(false)"
        >
          <!-- 两组各自两列排，中间用分割线区分 -->
          <div class="sites-submenu__group">
            <div
              v-for="item in routeMenuConfig"
              :key="item.name"
              class="sites-submenu__item"
              :class="{ active: isMenuActive(item) }"
              @click="onSelectRouteItem(item)"
            >
              <n-icon v-if="item.icon" :component="item.icon" size="20" />
              <img v-if="item.image" :src="item.image" width="24" height="24" />
              <span>{{ item.label }}</span>
            </div>
          </div>
          <div
            v-if="routeMenuConfig.length > 0 && sitesConfig.length > 0"
            class="sites-submenu__divider"
          ></div>
          <div class="sites-submenu__group">
            <div
              v-for="(site, idx) in sitesConfig"
              :key="site.site"
              class="sites-submenu__item"
              :class="{ active: isSiteActive(site.site) }"
              @click="onSelectSite(site)"
            >
              <img :src="site.image" width="24" height="24" />
              <span>{{ site.label }}</span>
            </div>
          </div>
        </div>
      </transition>

      <!-- 底部菜单 -->
      <div class="bottom-menu">
        <!-- 主题切换（设置按钮上方）：深色显示太阳（点了切浅色），浅色显示月亮；
             点击后新主题以本按钮圆心为圆心圆形扩散开 -->
        <div class="menu-item theme-toggle" @click="onToggleTheme">
          <n-icon size="20">
            <component :is="isLight ? WeatherMoon20Regular : WeatherSunny20Regular" />
          </n-icon>
        </div>
        <div
          v-for="(item, index) in bottomMenuItems"
          :key="index"
          class="menu-item"
          :class="{ active: isMenuActive(item) }"
          @click="handleMenuClick(index, item)"
        >
          <n-icon
            size="20"
            :color="
              currentRoute === item.name ? 'var(--ui-rail-icon-active)' : 'var(--ui-rail-icon)'
            "
          >
            <component :is="item.icon" />
          </n-icon>
        </div>
      </div>
    </div>

    <!-- 右侧内容区域 -->
    <div class="main-content-wrapper">
      <div class="main-content-header">
        <div class="main-content-header__left">
          <template v-if="route.path.includes('site')">
            <div class="wb-site" @click="onBack">
              <n-icon :component="CaretLeft16Filled" size="16" />
            </div>
            <div class="wb-site" @click="onForward">
              <n-icon :component="CaretRight16Filled" size="16" />
            </div>
            <div class="wb-site" @click="onRefresh">
              <n-icon :component="ArrowClockwise16Filled" size="12" />
            </div>
            <div style="width: 20px"></div>
            <div class="wb-max" v-if="canDownload" @click="onDownload">
              <n-icon :component="ArrowDownload16Filled" size="12" />
            </div>
            <div
              class="wb-site"
              :class="{ 'wb-attention--active': isAttentioned }"
              v-if="canAttention"
              @click="onToggleSpecialAttention"
              :title="isAttentioned ? '取消特别关注' : '特别关注'"
            >
              <n-icon :component="isAttentioned ? Star16Filled : Star16Regular" size="14" />
            </div>
            <div class="wb-site" v-if="isDev" @click="onDebug">
              <n-icon :component="WindowConsole20Regular" size="12" />
            </div>
          </template>
          <!-- 队列入口 -->
          <div
            @click="onOpenQueue"
            class="queue-entry-wrapper"
            :class="{ 'queue-entry-wrapper--active': totalCount > 0 }"
          >
            <div class="wb-site queue-entry" :class="{ breathing: hasActiveDownloads }">
              <n-icon :component="Cart16Filled" size="12" />
            </div>
            <span v-if="totalCount > 0" class="queue-count"
              ><span class="queue-count-simple">{{ completedCount }} / {{ totalCount }}</span
              ><span class="queue-count-full"
                >队列中：{{ pendingCount }}，已完成：{{ completedCount }}，总任务：{{
                  totalCount
                }}</span
              ></span
            >
          </div>
        </div>
        <div class="main-content-header__right">
          <div class="wb-site" style="margin-right: 20px" @click="onCreateWindow" title="新建窗口">
            <n-icon :component="Add16Regular" size="12" />
          </div>
          <div class="wb-min" @click="onMin">
            <n-icon :component="MinusOutlined" size="12" />
          </div>
          <div v-if="isScreenFull" class="wb-unmax" @click="onUnMax">
            <n-icon :component="ArrowMinimize16Filled" size="12" />
          </div>
          <div v-else class="wb-max" @click="onMax">
            <n-icon :component="ArrowMaximize16Filled" size="12" />
          </div>
          <div class="wb-close" @click="onClose">
            <n-icon :component="CloseOutlined" size="12" />
          </div>
        </div>
      </div>
      <div class="main-content">
        <!-- 下载队列面板 -->
        <DownloadQueuePanel v-model:show="queueVisible" />
        <!-- 关于弹窗 -->
        <AboutDialog v-model:show="aboutDialogVisible" />
        <!-- 关闭确认对话框 -->
        <n-modal
          v-model:show="closeDialogVisible"
          preset="card"
          title="关闭确认"
          :closable="false"
          :close-on-esc="false"
          :mask-closable="false"
          style="width: 400px"
          :segmented="{ content: true, footer: true }"
        >
          <div class="close-dialog-content">
            <p class="close-dialog-message">您希望如何处理窗口？</p>
            <p class="close-dialog-detail">选择"最小化到托盘"将保持应用在后台运行。</p>
            <n-checkbox v-model:checked="closeDontRemind" class="close-dialog-checkbox">
              不再提醒
            </n-checkbox>
          </div>
          <template #footer>
            <div class="close-dialog-actions">
              <n-button @click="onCloseDialogCancel">取消</n-button>
              <n-button type="error" @click="onCloseDialogExit">退出程序</n-button>
              <n-button type="primary" @click="onCloseDialogTray">最小化到托盘</n-button>
            </div>
          </template>
        </n-modal>
        <!-- 有后台任务（下载/移动）时的关闭二次确认对话框 -->
        <n-modal
          v-model:show="downloadCloseDialogVisible"
          preset="card"
          title="后台任务进行中"
          :closable="false"
          :close-on-esc="false"
          :mask-closable="false"
          style="width: 400px"
          :segmented="{ content: true, footer: true }"
        >
          <div class="close-dialog-content">
            <p class="close-dialog-message">
              当前有 {{ activeDownloadCount }} 个后台任务正在进行，退出程序将中断任务。
            </p>
            <p class="close-dialog-detail">选择"最小化到托盘"可在后台继续执行。</p>
          </div>
          <template #footer>
            <div class="close-dialog-actions">
              <n-button @click="onDownloadCloseCancel">取消</n-button>
              <n-button type="primary" @click="onDownloadCloseTray">最小化到托盘</n-button>
              <n-button type="error" @click="onDownloadCloseExit">仍然退出</n-button>
            </div>
          </template>
        </n-modal>
        <!-- 非 site 路由使用 router-view + keep-alive -->
        <router-view v-slot="{ Component }">
          <keep-alive
            include="library,reader,search,stats,specialAttention,actorVideo,yfantasy,fourkhd,fanqie,wpGallery,rule34video"
            :max="10"
          >
            <component
              v-if="!isSiteRoute"
              ref="nonSiteComponentRef"
              :is="Component"
              :key="route.fullPath"
            />
          </keep-alive>
        </router-view>
        <!-- site 路由使用动态组件 + v-show，保持各站点独立缓存 -->
        <div v-show="isSiteRoute" class="site-container">
          <div
            v-for="(_, siteName) in siteInstances"
            :key="siteName"
            v-show="activeSite === siteName"
            class="site-wrapper"
          >
            <SiteView :ref="(el) => setSiteRef(siteName, el)" :site="siteName" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NIcon, NModal, NCheckbox, NButton } from 'naive-ui'
import { SettingsSharp } from '@vicons/ionicons5'
import {
  VideoClipMultiple24Regular,
  Book24Regular,
  AirplaneTakeOff16Regular,
  PersonTag24Regular,
  ArrowMaximize16Filled,
  ArrowMinimize16Filled,
  CaretLeft16Filled,
  CaretRight16Filled,
  ArrowClockwise16Filled,
  ArrowDownload16Filled,
  WindowConsole20Regular,
  Cart16Filled,
  Star16Regular,
  Star16Filled,
  PeopleTeam24Regular,
  Search24Regular,
  Globe24Regular,
  ChartMultiple24Regular,
  MoviesAndTv24Regular,
  Add16Regular,
  WeatherMoon20Regular,
  WeatherSunny20Regular
} from '@vicons/fluent'
import { CloseOutlined, MinusOutlined } from '@vicons/antd'
import { useSettingStore } from '@renderer/plugins/store'
import jmttImg from '@renderer/assets/jmtt.jpg'
import pixivImg from '@renderer/assets/pixiv.jpg'
import twitterImg from '@renderer/assets/twitter.jpg'
import weiboImg from '@renderer/assets/weibo.ico'
import picamanImg from '@renderer/assets/picaman.ico'
import huangguoImg from '@renderer/assets/huangguo.png'
import yfantasyImg from '@renderer/assets/yfantasy.png'
// 4khd 站点图标
import fourkhdImg from '@renderer/assets/4khd.png'
import missavImg from '@renderer/assets/missav.png'
// 番茄短剧站点图标
import fanqieImg from '@renderer/assets/fanqie.png'
import pornhubImg from '@renderer/assets/pornhub.ico'
import kanavImg from '@renderer/assets/kanav.ico'
import xiurenImg from '@renderer/assets/xiuren.png'
import nudecosplayImg from '@renderer/assets/nudecosplay.png'
import cosplayteleImg from '@renderer/assets/cosplaytele.png'
import rule34videoImg from '@renderer/assets/rule34video.png'
import DownloadQueuePanel from '@renderer/components/download-queue-panel.vue'
import AboutDialog from '@renderer/components/about-dialog.vue'
import { queue } from '@renderer/plugins/store/downloadQueue'
import { isSiteAllowed, loadSiteWhitelist } from '@renderer/plugins/store/siteWhitelist'
import { useNewArtworkDetectorStore } from '@renderer/plugins/store/newArtworkDetector'
import SiteView from '@renderer/views/site/index.vue'
import twitter from '../views/special-attention/twitter'
import { useTheme } from '@renderer/composables/use-theme'
const settingStore = useSettingStore()
const route = useRoute()
const router = useRouter()
const currentRoute = computed(() => route.name)

// 界面主题（侧栏底部的切换按钮；App.vue 负责把值写到 <html data-theme>）
const { isLight, toggleTheme } = useTheme()

// 主题切换：以切换按钮的圆心为圆心做圆形扩散过渡（视口坐标）
function onToggleTheme(e: MouseEvent) {
  const { left, top, width, height } = (e.currentTarget as HTMLElement).getBoundingClientRect()
  toggleTheme({ x: left + width / 2, y: top + height / 2 })
}

// 关闭偏好镜像：数据库 setting 中的 closeToTray/dontRemind 推送给主进程，
// 供窗口关闭时同步判断（挂载时立即推一次，之后随设置变化推送）
watch(
  () => [settingStore.setting.closeToTray, settingStore.setting.dontRemind],
  () => {
    window.electron.ipcRenderer.send('close-setting:sync', {
      closeToTray: settingStore.setting.closeToTray,
      dontRemind: settingStore.setting.dontRemind
    })
  },
  { immediate: true }
)

// 自动宫格镜像：数据库 setting 的 autoTileWindows 推送给主进程
// （开启后新开/关闭/隐藏窗口时自动重新平分屏幕）
watch(
  () => settingStore.setting.autoTileWindows,
  (v) => {
    window.electron.ipcRenderer.send('window-grid:setting-sync', { autoTile: !!v })
  },
  { immediate: true }
)

// ===== 站点动态组件管理 =====
const siteInstances = reactive<Record<string, boolean>>({})
const activeSite = ref<string>('')
const siteRefs = ref<Record<string, any>>({})
const nonSiteComponentRef = ref()
const isSiteRoute = computed(() => route.name === 'site-view')

// 设置站点组件 ref
function setSiteRef(siteName: string, el: any) {
  if (el) {
    siteRefs.value[siteName] = el
  }
}

// 获取当前活跃的子组件（站点或非站点）
const activeChildComponent = computed(() => {
  if (isSiteRoute.value && activeSite.value) {
    return siteRefs.value[activeSite.value]
  }
  return nonSiteComponentRef.value
})

const canDownload = computed(
  () => !!(activeChildComponent.value && (activeChildComponent.value as any).canDownload)
)
const canAttention = computed(
  () => !!(activeChildComponent.value && (activeChildComponent.value as any).canAttention)
)
// 当前站点页面作者已在特别关注中（星标高亮）
const isAttentioned = computed(
  () => !!(activeChildComponent.value && (activeChildComponent.value as any).isAttentioned)
)
const isDev = import.meta.env.DEV
const hasActiveDownloads = computed(() => {
  return queue.tasks.some((t: any) => t.status === 'running' || t.status === 'pending')
})
const totalCount = computed(() => queue.tasks.length || 0)
const completedCount = computed(
  () => queue.tasks.filter((t: any) => ['success', 'existed'].includes(t.status)).length || 0
)
const pendingCount = computed(
  () => queue.tasks.filter((t: any) => t.status === 'pending').length || 0
)

// 使用新作品检测store
const newArtworkDetector = useNewArtworkDetectorStore()

// 新作品数量
const newArtworkCount = computed(() => {
  return newArtworkDetector.newArtworkCount
})
// 菜单项配置
const menuItems = [
  { icon: Book24Regular, name: 'book' },
  { icon: VideoClipMultiple24Regular, name: 'video' },
  { icon: PeopleTeam24Regular, name: 'special-attention' },
  { icon: Search24Regular, name: 'search' },
  { icon: Globe24Regular, name: 'sites' }
]

// 隐藏的站点（站点设置中关闭显示的站点键）
const hiddenSites = computed<string[]>(() => settingStore.setting.hiddenSites || [])

// 站点白名单（部署配置）：白名单外的站点视为强制隐藏，菜单与设置均不可见
void loadSiteWhitelist()

// 二级菜单中的路由项（与站点列表用分割线区分），按站点显示设置+白名单过滤
const routeMenuConfig = computed(() =>
  [
    { image: missavImg, name: 'missav', label: 'MISSAV' },
    // { image: yfantasyImg, name: 'yfantasy', label: 'yfantasy' },
    { image: fanqieImg, name: 'fanqie', label: '番茄短剧' },
    { image: fourkhdImg, name: '4khd', label: '4KHD' },
    { image: xiurenImg, name: 'xiuren', label: '秀人网' },
    { image: nudecosplayImg, name: 'nudecosplay', label: 'NudeCosplay' },
    { image: cosplayteleImg, name: 'cosplaytele', label: 'CosplayTele' },
    { image: rule34videoImg, name: 'rule34video', label: 'Rule34Video' }
  ].filter((item) => !hiddenSites.value.includes(item.name) && isSiteAllowed(item.name))
)

// 站点列表配置（二级菜单），按站点显示设置+白名单过滤
const sitesConfig = computed(() =>
  [
    { image: jmttImg, site: 'jmtt', label: 'JMTT' },
    { image: pixivImg, site: 'pixiv', label: 'Pixiv' },
    { image: twitterImg, site: 'twitter', label: 'Twitter' },
    { image: weiboImg, site: 'weibo', label: '微博' },
    { image: picamanImg, site: 'picaman', label: 'Picaman' },
    { image: huangguoImg, site: 'huangguo', label: '黄果剧场' },
    { image: pornhubImg, site: 'pornhub', label: 'Pornhub' },
    { image: kanavImg, site: 'kanav', label: 'KanAV' }
  ].filter((site) => !hiddenSites.value.includes(site.site) && isSiteAllowed(site.site))
)

const sitesMenuVisible = ref(false)
const sitesHovering = ref({ trigger: false, submenu: false })

let sitesHoverTimer: ReturnType<typeof setTimeout> | null = null

function updateSitesVisible() {
  const show = sitesHovering.value.trigger || sitesHovering.value.submenu
  if (sitesHoverTimer) {
    clearTimeout(sitesHoverTimer)
    sitesHoverTimer = null
  }
  if (show) {
    sitesMenuVisible.value = true
  } else {
    // 延迟关闭，避免在 trigger 与 submenu 间隙时误关
    sitesHoverTimer = setTimeout(() => {
      if (!sitesHovering.value.trigger && !sitesHovering.value.submenu) {
        sitesMenuVisible.value = false
      }
    }, 120)
  }
}

function onSitesHover(item: any, entering: boolean) {
  if (item.name !== 'sites') return
  sitesHovering.value.trigger = entering
  updateSitesVisible()
}

function onSitesSubmenuHover(entering: boolean) {
  sitesHovering.value.submenu = entering
  updateSitesVisible()
}

// 事件处理
function handleMenuClick(index: number, item: any) {
  // 'sites' 仅悬浮展开，无路由
  if (item.name === 'sites') return
  // 选择其他菜单时关闭站点二级菜单
  sitesMenuVisible.value = false
  router.push({ name: item.name })
}

const bottomMenuItems = [
  { icon: ChartMultiple24Regular, name: 'stats' },
  { icon: SettingsSharp, name: 'setting' }
]

function onSelectSite(site: any) {
  if (!siteInstances[site.site]) {
    siteInstances[site.site] = true
  }
  activeSite.value = site.site
  router.push({ name: 'site-view', params: { site: site.site } })
  sitesMenuVisible.value = false
}

// 原生列表页的「在原站打开」直接路由到 site-view（不经上面的菜单点击）：
// 该站点的内嵌网页实例还没建过时在这里补建，并切到它
watch(
  () => route.fullPath,
  () => {
    if (!isSiteRoute.value || typeof route.params.site !== 'string') return
    const site = route.params.site
    if (!siteInstances[site]) siteInstances[site] = true
    activeSite.value = site
  },
  { immediate: true }
)

function onSelectRouteItem(item: any) {
  sitesMenuVisible.value = false
  router.push({ name: item.name })
}

function isSiteActive(siteName: string) {
  return route.name === 'site-view' && route.params.site === siteName
}
function isMenuActive(item: any) {
  if (item.name === 'sites') {
    return isSiteRoute.value
  }
  return route.name === item.name
}
function onDownload() {
  activeChildComponent.value?.download()
}
function onToggleSpecialAttention() {
  ;(activeChildComponent.value as any)?.toggleSpecialAttention?.()
}
// 切回站点页时刷新收藏高亮（在特别关注视图中的增删不会触发站点内导航事件）
watch(isSiteRoute, (active) => {
  if (active) {
    ;(activeChildComponent.value as any)?.checkAttention?.()
  }
})
// 获取当前活跃站点的 webview
function getActiveWebview(): any {
  if (activeSite.value && siteRefs.value[activeSite.value]) {
    return (siteRefs.value[activeSite.value] as any)?.webviewRef
  }
  return null
}
function onBack() {
  getActiveWebview()?.goBack()
}
function onForward() {
  getActiveWebview()?.goForward()
}
function onRefresh() {
  getActiveWebview()?.reload()
}
function onDebug() {
  getActiveWebview()?.openDevTools()
}
const queueVisible = ref(false)
const aboutDialogVisible = ref(false)
function onOpenQueue() {
  queueVisible.value = !queueVisible.value
}
function showAboutDialog() {
  aboutDialogVisible.value = true
}
function onMin() {
  window.electron.ipcRenderer.invoke('window-min')
}
function onMax() {
  window.electron.ipcRenderer.invoke('window-max')
  isScreenFull.value = true
}
function onUnMax() {
  window.electron.ipcRenderer.invoke('window-unmax')
  isScreenFull.value = false
}
function onClose() {
  window.electron.ipcRenderer.invoke('window-close')
}
function onCreateWindow() {
  window.windowManager.create()
}

// 关闭确认对话框状态
const closeDialogVisible = ref(false)
const closeDontRemind = ref(false)

function showCloseDialog() {
  closeDontRemind.value = false
  closeDialogVisible.value = true
}

function onCloseDialogCancel() {
  closeDialogVisible.value = false
}

function onCloseDialogTray() {
  closeDialogVisible.value = false
  // 勾选「不再提醒」时将选择持久化到设置（主进程镜像随上面的 watch 同步更新）
  if (closeDontRemind.value) {
    settingStore.setSetting({ ...settingStore.setting, closeToTray: true, dontRemind: true })
  }
  window.closeConfig.respond({ closeToTray: true, dontRemind: closeDontRemind.value })
}

function onCloseDialogExit() {
  closeDialogVisible.value = false
  if (closeDontRemind.value) {
    settingStore.setSetting({ ...settingStore.setting, closeToTray: false, dontRemind: true })
  }
  window.closeConfig.respond({ closeToTray: false, dontRemind: closeDontRemind.value })
}

// 有下载任务时的关闭二次确认
const downloadCloseDialogVisible = ref(false)
const activeDownloadCount = ref(0)

function onDownloadCloseCancel() {
  downloadCloseDialogVisible.value = false
}

function onDownloadCloseTray() {
  downloadCloseDialogVisible.value = false
  window.closeConfig.respondDownloadClose({ action: 'tray' })
}

function onDownloadCloseExit() {
  downloadCloseDialogVisible.value = false
  window.closeConfig.respondDownloadClose({ action: 'exit' })
}

let removeCloseDialogListener: (() => void) | null = null
let removeDownloadCloseDialogListener: (() => void) | null = null
let removeClipboardListener: (() => void) | null = null

const isScreenFull = ref(false)
// 阻断鼠标侧键（后退 3 / 前进 4）的默认历史导航：
// Chromium 会把未被 preventDefault 的侧键 mouseup 当作浏览器后退/前进执行，
// 导致 SPA 路由被意外切走。这里在捕获阶段拦截；阅读模式下侧键的动作
// （关闭阅读器）由 reader 内的 mousedown 处理器负责
const blockSideButtonNav = (e: MouseEvent) => {
  if (e.button === 3 || e.button === 4) e.preventDefault()
}
onMounted(async () => {
  window.addEventListener('mouseup', blockSideButtonNav, true)
  window.addEventListener('auxclick', blockSideButtonNav, true)
  // 渲染进程加载完成后，主动发起请求获取窗口大小
  isScreenFull.value = window.electron.ipcRenderer.send('get-window-size')
  // 应用启动时检测应用更新（可在通用设置关闭）
  if (settingStore.setting.enableUpdateCheck !== false) {
    window.electron.ipcRenderer.invoke('update:check')
  }
  // 启动剪切板监听（on 返回注销函数，随组件卸载解绑）
  removeClipboardListener = window.electron.ipcRenderer.on(
    'clipboard-content-changed',
    (event, data) => {
      // console.log('剪切板内容已改变', data)
      if (!settingStore.setting.enableClipboardMonitor) return
      window.electron.ipcRenderer.send(
        'show-clipboard-popup',
        settingStore.setting.clipboardPopupPosition || 'cursor'
      )
    }
  )
  // 监听关闭确认对话框事件
  removeCloseDialogListener = window.closeConfig.onShowDialog(() => {
    showCloseDialog()
  })
  // 监听有下载任务时的关闭二次确认事件
  removeDownloadCloseDialogListener = window.closeConfig.onShowDownloadDialog((count) => {
    activeDownloadCount.value = count
    downloadCloseDialogVisible.value = true
  })
  setTimeout(async () => {
    try {
      if (!settingStore.setting.enableAuthorUpdateCheck) return
      // 启动定时检测，每24小时检测一次
      const result = newArtworkDetector.startPeriodicCheck(24 * 60 * 60 * 1000, (newArtwork) => {
        console.log(`${newArtwork.authorName}(${newArtwork.source}) 有新作品发布！`)
      })
      // 如果有新作品，显示汇总通知
      if (result.newWorks > 0) {
        console.log(`检测完成，发现 ${result.newWorks} 位作者有新作品`)
      }
    } catch (error) {
      console.error('初始化新作品检测失败:', error)
    }
  }, 5000)
  setTimeout(async () => {
    try {
      // 检查并执行自动备份
      const backupResult = await window.databaseBackup.checkAndPerformAutoBackup()

      if (backupResult) {
        console.log('自动备份执行成功')
      } else {
        console.log('暂不需要执行自动备份')
      }
    } catch (error) {
      console.error('自动备份检查失败:', error)
    }
  }, 10000)
})

onUnmounted(() => {
  window.removeEventListener('mouseup', blockSideButtonNav, true)
  window.removeEventListener('auxclick', blockSideButtonNav, true)
  if (sitesHoverTimer) {
    clearTimeout(sitesHoverTimer)
    sitesHoverTimer = null
  }
  if (removeDownloadCloseDialogListener) {
    removeDownloadCloseDialogListener()
    removeDownloadCloseDialogListener = null
  }
  if (removeCloseDialogListener) {
    removeCloseDialogListener()
    removeCloseDialogListener = null
  }
  if (removeClipboardListener) {
    removeClipboardListener()
    removeClipboardListener = null
  }
})
</script>

<style lang="scss" scoped>
.layout-container {
  display: flex;
  height: 100vh;
  width: 100vw;
  background: #f5f5f5;
  // border-radius: 24px;
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
}

// 侧栏配色走界面主题令牌（styles/theme.css）：深色=黑橙玻璃现状，浅色=淡紫灰
.sidebar {
  min-width: 80px;
  max-width: 80px;
  background: var(--ui-rail);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 13px 0;
  // border-radius: 24px 0 0 24px;
  position: relative;

  .logo-section {
    margin-bottom: 40px;

    .logo-icon {
      width: 48px;
      height: 48px;
      background: rgba(var(--ui-overlay-rgb), 0.1);
      border-radius: 48px;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);

      &:hover {
        background: rgba(var(--ui-overlay-rgb), 0.2);
        transform: translateY(-2px);
        box-shadow: 0 8px 25px rgba(0, 0, 0, 0.15);
      }

      &:active {
        transform: translateY(0);
      }
    }
  }

  .nav-menu {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .bottom-menu {
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin-top: auto;
  }

  // 主题切换钮：图标不写内联 color，由这里给色，悬浮时提亮到强调色
  .theme-toggle {
    color: var(--ui-rail-icon);

    &:hover {
      color: var(--ui-rail-icon-active);
    }
  }

  .sites-submenu {
    position: absolute;
    left: 85px;
    top: 50%;
    transform: translateY(-50%);
    background: var(--ui-popover);
    backdrop-filter: blur(10px);
    border-radius: 12px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 1000;
    box-shadow: var(--ui-popover-shadow);
    min-width: 130px;

    // 站点多，两组各自排成两列
    &__group {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 4px;
    }

    &__item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
      border-radius: 8px;
      cursor: pointer;
      color: var(--ui-rail-text);
      font-size: 13px;
      white-space: nowrap;
      transition: all 0.2s ease;
      min-width: 140px;
      img {
        border-radius: 4px;
        object-fit: cover;
      }

      &:hover {
        background: rgba(var(--ui-overlay-rgb), 0.12);
        color: var(--ui-text-strong);
      }

      &.active {
        background: rgba(96, 165, 250, 0.25);
        color: var(--ui-text-strong);
      }
    }

    &__divider {
      height: 1px;
      margin: 4px 6px;
      background: rgba(var(--ui-overlay-rgb), 0.15);
    }
  }

  .menu-item {
    width: 48px;
    height: 48px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    position: relative;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    background: transparent;

    &::before {
      content: '';
      position: absolute;
      left: -10px;
      top: 50%;
      transform: translateY(-50%);
      width: 4px;
      height: 0;
      background: var(--ui-rail-icon-active);
      border-radius: 0 2px 2px 0;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    }

    &:hover {
      background: rgba(var(--ui-overlay-rgb), 0.1);
      transform: translateX(4px);

      &::before {
        height: 20px;
      }
    }

    &.active {
      background: rgba(var(--ui-overlay-rgb), 0.15);
      transform: translateX(4px);
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.1);

      &::before {
        height: 32px;
        background: #60a5fa;
      }
    }

    &:active {
      transform: translateX(2px) scale(0.95);
    }

    // 添加涟漪效果
    &::after {
      content: '';
      position: absolute;
      top: 50%;
      left: 50%;
      width: 0;
      height: 0;
      border-radius: 50%;
      background: rgba(var(--ui-overlay-rgb), 0.3);
      transform: translate(-50%, -50%);
      transition: all 0.3s ease;
    }

    &:active::after {
      width: 48px;
      height: 48px;
    }

    // 新作品提示徽章
    .new-artwork-badge {
      position: absolute;
      top: 0px;
      right: 0px;
      min-width: 18px;
      height: 18px;
      background: #ef4444;
      color: white;
      border-radius: 9px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: bold;
      padding: 0 4px;
      z-index: 10;
      animation: pulse 2s infinite;
    }
  }
}

.main-content-wrapper {
  flex: 1;
  background: var(--ui-rail);
  // border-radius: 0 24px 24px 0;
  // overflow: hidden;
  position: relative;
  padding: 0px 6px 35px 0px;
  overflow: hidden;
  .main-content-header {
    width: 100%;
    height: 30px;
    padding-left: 20px;
    padding-right: 10px;
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    -webkit-app-region: drag;
    [class*='wb-'] {
      width: 16px;
      height: 16px;
      cursor: pointer;
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 1500;
      border-radius: 10px;
      -webkit-app-region: no-drag !important;
      transition-duration: 0.3s;
      i {
        opacity: 0;
        color: #1f1f1f;
        transition-duration: 0.3s;
      }
      &:hover {
        scale: 1.1;
        transition-duration: 0.3s;
      }
    }
    .wb-site {
      background: var(--ui-chip);
    }
    /* 当前页面已加入特别关注：星标金色高亮 */
    .wb-attention--active {
      background: #f5a623;
      i {
        color: #fff;
      }
    }
    .queue-entry-wrapper {
      display: flex;
      justify-content: flex-start;
      align-items: center;
      -webkit-app-region: no-drag !important;
      cursor: pointer;
      &--active {
        background: #fff;
        border-radius: 10px;
        padding: 2px;
      }
      /* 悬浮：显示详细，隐藏简略 */
      &:hover {
        .queue-count-simple {
          opacity: 0;
          max-width: 0; /* 收起 */
        }
        .queue-count-full {
          opacity: 1;
          max-width: 400px; /* 依据你的文案长度调大/调小 */
        }
      }
    }
    .queue-count {
      font-size: 10px;
      color: #1f1f1f;
      user-select: none;
      line-height: 1;
      padding: 0 5px;
      white-space: nowrap; /* 防止换行抖动 */
    }
    .queue-count-simple,
    .queue-count-full {
      display: inline-block;
      transition:
        opacity 200ms ease,
        max-width 200ms ease;
      will-change: opacity, transform, max-width;
      white-space: nowrap;
    }

    /* 默认：仅显示简略 */
    .queue-count-simple {
      opacity: 1;
      max-width: 100px; /* 收起 */
    }
    .queue-count-full {
      opacity: 0;
      max-width: 0; /* 收起 */
    }
    .wb-site.breathing {
      background: #57dc04;
      animation: breatheGlow 1s ease-in-out infinite;
      box-shadow: 0 0 8px rgba(96, 165, 250, 0.6);
    }
    .wb-min {
      background: #ff9205;
    }
    .wb-unmax,
    .wb-max {
      background: #57dc04;
    }
    .wb-close {
      background: #f20808;
    }
    &__left {
      i {
        opacity: 1 !important;
      }
    }
    &__left,
    &__right {
      display: flex;
      align-items: center;
      gap: 12px;
      &:hover {
        i {
          opacity: 1;
          transition-duration: 0.3s;
        }
      }
    }
  }
  .main-content {
    width: 100%;
    height: 100%;
    border-radius: 20px;
    // overflow: hidden;
    background: #fff;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100'  fill='white'/%3E%3C/svg%3E");
    mask-size: 100%;
    position: relative;

    .site-container {
      width: 100%;
      height: 100%;
      position: absolute;
      top: 0;
      left: 0;

      .site-wrapper {
        width: 100%;
        height: 100%;
      }
    }
  }
}

// 响应式设计
@media (max-width: 768px) {
  .layout-container {
    margin: 8px;
    border-radius: 16px;
  }

  .sidebar {
    width: 64px;
    padding: 16px 0;
    border-radius: 16px 0 0 16px;

    .logo-section {
      margin-bottom: 24px;

      .logo-icon {
        width: 40px;
        height: 40px;
        border-radius: 10px;
      }
    }

    .menu-item {
      width: 40px;
      height: 40px;
      border-radius: 10px;
    }
  }

  .main-content-wrapper {
    border-radius: 0 16px 16px 0;
  }
}

// 深色模式支持
// @media (prefers-color-scheme: dark) {
//   .layout-container {
//     background: #1a1a1a;
//   }

//   .sidebar {
//     background: #111827;
//   }

//   .main-content-wrapper {
//     background: #1f2937;
//   }
// }

@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateY(20px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

// 菜单项的延迟动画
.menu-item {
  animation: fadeInUp 0.6s cubic-bezier(0.4, 0, 0.2, 1);
  animation-fill-mode: both;

  @for $i from 1 through 10 {
    &:nth-child(#{$i}) {
      animation-delay: #{$i * 0.1}s;
    }
  }
}

@keyframes fadeInUp {
  from {
    opacity: 0;
    transform: translateY(20px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes breatheGlow {
  0% {
    box-shadow: 0 0 0 rgba(96, 165, 250, 0);
    transform: scale(0.8);
  }
  50% {
    box-shadow: 0 0 12px #57dc04;
    transform: scale(1.1);
  }
  100% {
    box-shadow: 0 0 0 rgba(96, 165, 250, 0);
    transform: scale(0.8);
  }
}

@keyframes pulse {
  0% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.1);
    opacity: 0.8;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

// 关闭确认对话框样式
.close-dialog-content {
  padding: 8px 0;
}

.close-dialog-message {
  font-size: 15px;
  font-weight: 500;
  margin: 0 0 8px 0;
  color: #333;
}

.close-dialog-detail {
  font-size: 13px;
  color: #666;
  margin: 0 0 16px 0;
}

.close-dialog-checkbox {
  margin-top: 4px;
}

.close-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.sites-flyout-enter-active,
.sites-flyout-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.sites-flyout-enter-from,
.sites-flyout-leave-to {
  opacity: 0;
  transform: translate(-10px, -50%);
}
</style>
<style lang="scss">
/* 适用于WebKit内核的浏览器 (Chrome, Safari, Edge) */
::-webkit-scrollbar {
  width: 8px; /* 垂直滚动条的宽度 */
  height: 8px; /* 水平滚动条的高度 */
}

::-webkit-scrollbar-track {
  background: #f1f1f1; /* 轨道颜色 */
}

::-webkit-scrollbar-thumb {
  background: #c1c1c1; /* 滑块颜色 */
  border-radius: 4px;
}

::-webkit-scrollbar-thumb:hover {
  background: #a8a8a8; /* 滑块悬停颜色 */
}
</style>
