<template>
  <n-drawer v-bind="$attrs" placement="right" :width="360">
    <n-drawer-content>
      <template #header>
        <div class="drawer-header">
          <div class="drawer-header__left">
            <span>任务队列</span>
            <span v-if="selectedCount" class="sel-count">已选 {{ selectedCount }}</span>
          </div>
          <div class="drawer-header__right">
            <n-button
              size="tiny"
              quaternary
              :disabled="!tabTasks.length"
              @click="toggleSelectAll"
            >
              {{ allSelected ? '取消全选' : '全选' }}
            </n-button>
            <n-dropdown trigger="click" :options="batchMenuOptions" @select="onBatchSelect">
              <n-button size="tiny" quaternary title="批量操作">
                <n-icon size="16"><EllipsisVerticalOutline /></n-icon>
              </n-button>
            </n-dropdown>
          </div>
        </div>
      </template>
      <div class="task-list">
        <!-- 分页：进行中 / 已完成 / 失败（已取消归入失败，与重试可用状态对齐） -->
        <div class="tab-bar">
          <div
            v-for="d in TAB_DEFS"
            :key="d.key"
            class="tab-pill"
            :class="{ active: activeTab === d.key }"
            @click="activeTab = d.key"
          >
            <span>{{ d.label }}</span>
            <span class="cnt">{{ tabCount(d.key) }}</span>
          </div>
        </div>
        <div v-if="!tabTasks.length" class="empty">
          {{ activeTab === 'active' ? '没有进行中的任务' : activeTab === 'done' ? '没有已完成的任务' : '没有失败的任务' }}
        </div>
        <div v-else class="download-virtual-grid-host">
          <VirtualGrid
            :items="tabTasks"
            :item-width="322"
            :item-height="84"
            :gap="10"
            key-field="id"
            :overscan="2"
            class="download-virtual-grid"
          >
            <template #default="{ item: t, index }">
              <div
                class="ticket"
                :class="{ selected: isSelected(t) }"
                :data-task-id="t.id"
                @click="onTicketClick(t, index, $event)"
              >
                <!-- 右下角站点水印（非站点任务回退移动图标） -->
                <div class="watermark">
                  <img v-if="siteIcon(t.site)" :src="siteIcon(t.site)" alt="" />
                  <n-icon v-else :component="FolderArrowRight24Regular" :size="56" />
                </div>

                <div class="ticket-rail">
                  <div class="tk-ring">
                    <svg width="48" height="48" viewBox="0 0 48 48">
                      <circle class="bg" cx="24" cy="24" r="19" />
                      <circle
                        class="fg"
                        :class="statusCls(t)"
                        cx="24"
                        cy="24"
                        r="19"
                        :stroke-dasharray="RING_C"
                        :stroke-dashoffset="ringOffset(t)"
                      />
                    </svg>
                    <div class="pct">{{ calcPercent(t) }}%</div>
                  </div>

                  <!-- 状态胶囊：失败悬浮错误原因（含部分成功路径），完成态悬浮保存位置，均可点击打开 -->
                  <n-tooltip
                    v-if="t.status === 'error' && t.errorMessage"
                    trigger="hover"
                    placement="top"
                  >
                    <template #trigger>
                      <span class="rail-status error">{{ statusLabel(t.status, t) }}</span>
                    </template>
                    <div class="tt-body">
                      <div class="tt-text">{{ t.errorMessage }}</div>
                      <span
                        v-if="t.localFilePath"
                        class="tt-path"
                        @click="onOpenLocalFile(t.localFilePath)"
                      >
                        {{ t.localFilePath }}
                      </span>
                    </div>
                  </n-tooltip>
                  <n-tooltip
                    v-else-if="['success', 'existed'].includes(t.status) && t.localFilePath"
                    trigger="hover"
                    placement="top-start"
                  >
                    <template #trigger>
                      <span
                        class="rail-status openable"
                        :class="t.status"
                        @click.stop="onOpenLocalFile(t.localFilePath)"
                      >
                        {{ statusLabel(t.status, t) }}
                      </span>
                    </template>
                    <div class="tt-body">
                      <span class="tt-label">下载位置</span>
                      <span class="tt-path" @click="onOpenLocalFile(t.localFilePath)">
                        {{ t.localFilePath }}
                      </span>
                    </div>
                  </n-tooltip>
                  <span v-else class="rail-status" :class="t.status">
                    {{ statusLabel(t.status, t) }}
                  </span>
                </div>

                <div class="divider"></div>

                <div class="ticket-main">
                  <div class="t-head">
                    <n-ellipsis class="t-title">{{ t.title }}</n-ellipsis>
                    <span class="t-no">{{ ticketNo(t) }}</span>
                  </div>
                  <div class="t-bar-row">
                    <div class="t-track">
                      <div
                        class="t-fill"
                        :class="statusCls(t)"
                        :style="{ width: calcPercent(t) + '%' }"
                      ></div>
                    </div>
                    <div class="t-acts-slot" @click.stop>
                      <n-button
                        v-if="t.status === 'running'"
                        quaternary
                        circle
                        size="tiny"
                        title="暂停"
                        @click="onPause(t)"
                      >
                        <n-icon size="15"><PauseOutline /></n-icon>
                      </n-button>
                      <n-button
                        v-if="t.status === 'paused'"
                        quaternary
                        circle
                        size="tiny"
                        title="继续"
                        @click="onResume(t)"
                      >
                        <n-icon size="15"><PlayOutline /></n-icon>
                      </n-button>
                      <n-button
                        v-if="['error', 'canceled'].includes(t.status)"
                        quaternary
                        circle
                        size="tiny"
                        title="重试"
                        @click="onRetry(t)"
                      >
                        <n-icon size="15"><RefreshOutline /></n-icon>
                      </n-button>
                      <n-button
                        quaternary
                        circle
                        size="tiny"
                        type="error"
                        title="删除"
                        @click="onDelete(t)"
                      >
                        <n-icon size="15"><TrashOutline /></n-icon>
                      </n-button>
                    </div>
                  </div>
                  <div v-if="t.progress && (t.progress.total || t.progress.value)" class="t-meta">
                    <span class="stat ok">{{ t.progress.success || 0 }}</span>
                    <span class="sep">/</span>
                    <span class="stat fail">{{ t.progress.fail || 0 }}</span>
                    <span class="sep">/</span>
                    <span class="stat total">{{ t.progress.total || 0 }}</span>
                    <span
                      v-if="
                        t.site === 'local-move' &&
                        ['running', 'paused'].includes(t.status) &&
                        t.progress.sizeTotal > 0
                      "
                      class="sz"
                    >
                      {{ formatFileSize(t.progress.sizeDone || 0) }} /
                      {{ formatFileSize(t.progress.sizeTotal) }}
                    </span>
                  </div>
                </div>
              </div>
            </template>
          </VirtualGrid>
        </div>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import VirtualGrid from './virtual-grid.vue'
import { queue } from '@renderer/plugins/store/downloadQueue'
import { useMessage } from 'naive-ui'
import {
  PauseOutline,
  PlayOutline,
  TrashOutline,
  RefreshOutline,
  EllipsisVerticalOutline
} from '@vicons/ionicons5'

const message = useMessage()

function statusLabel(s: string, t?: any) {
  // 本地移动任务运行中显示"移动中"
  if (t?.site === 'local-move' && s === 'running') return '移动中'
  const map: Record<string, string> = {
    pending: '队列中',
    running: '下载中',
    paused: '已暂停',
    success: '已完成',
    error: '失败',
    canceled: '已取消',
    existed: '已存在'
  }
  return map[s] || s
}

// 站点图标（任务卡片右下角水印用）
import jmttImg from '@renderer/assets/jmtt.jpg'
import pixivImg from '@renderer/assets/pixiv.jpg'
import twitterImg from '@renderer/assets/twitter.jpg'
import weiboImg from '@renderer/assets/weibo.ico'
import picamanImg from '@renderer/assets/picaman.ico'
import huangguoImg from '@renderer/assets/huangguo.png'
import yfantasyImg from '@renderer/assets/yfantasy.png'
import pornhubImg from '@renderer/assets/pornhub.ico'
import kanavImg from '@renderer/assets/kanav.ico'
import fourkhdImg from '@renderer/assets/4khd.png'
import xiurenImg from '@renderer/assets/xiuren.png'
import nudecosplayImg from '@renderer/assets/nudecosplay.png'
import cosplayteleImg from '@renderer/assets/cosplaytele.png'
import rule34videoImg from '@renderer/assets/rule34video.png'
import { FolderArrowRight24Regular } from '@vicons/fluent'
import { formatFileSize } from '@renderer/utils/format'

const SITE_ICONS: Record<string, string> = {
  jmtt: jmttImg,
  pixiv: pixivImg,
  twitter: twitterImg,
  weibo: weiboImg,
  picaman: picamanImg,
  huangguo: huangguoImg,
  yfantasy: yfantasyImg,
  '4khd': fourkhdImg,
  pornhub: pornhubImg,
  kanav: kanavImg,
  xiuren: xiurenImg,
  nudecosplay: nudecosplayImg,
  cosplaytele: cosplayteleImg,
  rule34video: rule34videoImg
}
function siteIcon(site: string): string | undefined {
  // 本地移动等非站点任务无图标，模板回退为通用移动图标
  return SITE_ICONS[site]
}

// ===== 车票卡片进度 =====
const DONE_STATUS = ['success', 'error', 'existed']
const RING_R = 19
const RING_C = (2 * Math.PI * RING_R).toFixed(2)

function calcPercent(t: any) {
  const p = t?.progress || {}
  if (p.value) return Math.min(100, Math.round(p.value))
  if (!p.total) return 0
  const completed = (p.success || 0) + (p.fail || 0)
  return Math.min(100, Math.floor((completed / p.total) * 100))
}
function ringOffset(t: any) {
  const pc = DONE_STATUS.includes(t.status) ? 100 : calcPercent(t)
  return (Number(RING_C) * (1 - pc / 100)).toFixed(2)
}
/** 状态类：圆环/进度条与状态胶囊共用同一套配色（existed 归入 success 色） */
function statusCls(t: any) {
  if (['success', 'existed'].includes(t.status)) return 'success'
  return t.status
}
function ticketNo(t: any) {
  return 'NO.' + String(t.serial || 0).padStart(4, '0')
}

function onPause(t: any) {
  queue.pauseTask(t.id)
}
function onResume(t: any) {
  queue.resumeTask(t.id)
}
function onRetry(t: any) {
  queue.retryTask(t.id)
}
function onDelete(t: any) {
  queue.deleteTask(t.id)
}
function onOpenLocalFile(path) {
  window.systemInterface.openExplorer(path)
}

// ===== 多选（点击卡片切换选中，Shift 点击范围选择）=====
const selectedIds = ref(new Set<string>())
// Shift 范围选择的锚点（最近一次单选的任务下标，基于当前分页列表）
const anchorIndex = ref(-1)

// ===== 分页：进行中 / 已完成 / 失败 =====
type QueueTab = 'active' | 'done' | 'fail'
const TAB_DEFS: { key: QueueTab; label: string; match: (t: any) => boolean }[] = [
  { key: 'active', label: '进行中', match: (t) => ['pending', 'running', 'paused'].includes(t.status) },
  { key: 'done', label: '已完成', match: (t) => ['success', 'existed'].includes(t.status) },
  { key: 'fail', label: '失败', match: (t) => ['error', 'canceled'].includes(t.status) }
]
const activeTab = ref<QueueTab>('active')
const tabTasks = computed(() =>
  queue.tasks.filter(TAB_DEFS.find((d) => d.key === activeTab.value)!.match)
)
const tabCount = (key: QueueTab) =>
  queue.tasks.filter(TAB_DEFS.find((d) => d.key === key)!.match).length

const allSelected = computed(
  () => tabTasks.value.length > 0 && tabTasks.value.every((t: any) => selectedIds.value.has(t.id))
)
const selectedCount = computed(() => selectedIds.value.size)
const isSelected = (t: any) => selectedIds.value.has(t.id)

// 选择只针对当前分页：监听当前分页列表的 id 序列（批量删除/任务完成迁入
// 其他分页/切换 tab 都会变化），把选择集修剪为该列表的子集——任务跑完
// 迁进"已完成"即取消选中；切 tab 时旧选中不在新列表，等效清空
watch(
  () => tabTasks.value.map((t: any) => t.id).join('\u0000'),
  () => {
    const current = new Set(tabTasks.value.map((t: any) => t.id))
    const pruned = new Set([...selectedIds.value].filter((id) => current.has(id)))
    if (pruned.size !== selectedIds.value.size) {
      selectedIds.value = pruned
      // 有选中被修剪（切 tab / 任务迁出）：Shift 锚点随之失效，重置
      anchorIndex.value = -1
    } else if (anchorIndex.value >= tabTasks.value.length) {
      anchorIndex.value = -1
    }
  }
)

function onTicketClick(t: any, index: number, e: MouseEvent) {
  const next = new Set(selectedIds.value)
  if (e.shiftKey && anchorIndex.value >= 0 && index >= 0) {
    // Shift：从锚点到当前任务的范围全选（锚点保持，可继续扩展/换向；范围在当前分页内）
    const [from, to] = index >= anchorIndex.value ? [anchorIndex.value, index] : [index, anchorIndex.value]
    for (let i = from; i <= to; i++) next.add(tabTasks.value[i].id)
  } else {
    next.has(t.id) ? next.delete(t.id) : next.add(t.id)
    anchorIndex.value = index
  }
  selectedIds.value = next
}

// 全选作用于当前分页（选择集只保留当前分页内的任务，切页/迁出即清）
function toggleSelectAll() {
  const ids = tabTasks.value.map((t: any) => t.id)
  const next = new Set(selectedIds.value)
  if (ids.length && ids.every((id) => next.has(id))) ids.forEach((id) => next.delete(id))
  else ids.forEach((id) => next.add(id))
  selectedIds.value = next
}

// ===== 批量操作（⋮ 下拉）：只作用于选中集中状态匹配的任务 =====
const eligibleCount = (pred: (t: any) => boolean) =>
  queue.tasks.filter((t: any) => selectedIds.value.has(t.id) && pred(t)).length

const batchMenuOptions = computed(() => {
  const suffix = (n: number) => (n > 0 ? `（${n}）` : '')
  const startN = eligibleCount((t) => t.status === 'paused')
  const pauseN = eligibleCount((t) => ['pending', 'running'].includes(t.status))
  const retryN = eligibleCount((t) => ['error', 'canceled'].includes(t.status))
  const deleteN = selectedCount.value
  return [
    { label: `开始${suffix(startN)}`, key: 'start', disabled: startN === 0 },
    { label: `暂停${suffix(pauseN)}`, key: 'pause', disabled: pauseN === 0 },
    { label: `重试${suffix(retryN)}`, key: 'retry', disabled: retryN === 0 },
    { label: `删除${suffix(deleteN)}`, key: 'delete', disabled: deleteN === 0 }
  ]
})

function onBatchSelect(key: string) {
  const apply = (label: string, pred: (t: any) => boolean, run: (id: string) => void) => {
    const targets = queue.tasks.filter((t: any) => selectedIds.value.has(t.id) && pred(t))
    if (!targets.length) {
      message.warning(`选中的任务里没有可${label}的`)
      return
    }
    targets.forEach((t: any) => run(t.id))
    message.success(`已${label} ${targets.length} 个任务`)
  }
  if (key === 'start') apply('开始', (t) => t.status === 'paused', (id) => queue.resumeTask(id))
  else if (key === 'pause')
    apply('暂停', (t) => ['pending', 'running'].includes(t.status), (id) => queue.pauseTask(id))
  else if (key === 'retry')
    apply('重试', (t) => ['error', 'canceled'].includes(t.status), (id) => queue.retryTask(id))
  else if (key === 'delete') apply('删除', () => true, (id) => queue.deleteTask(id))
}
</script>

<style lang="scss">
// 任务队列抽屉：悬浮右侧的白色毛玻璃面板，与全局弹窗/右键菜单琉璃白同族
// （斜向白反光 + 0.78 白底 + 强模糊高饱和，暗调发丝边 + 内嵌白高光）
.n-drawer.n-drawer--right-placement {
  top: 30px !important;
  bottom: 5px !important;
  right: 6px !important;
  border-radius: 16px !important;
  background: linear-gradient(
      115deg,
      transparent 0%,
      rgba(255, 255, 255, 0.35) 100%,
      transparent 50%
    ),
    rgba(255, 255, 255, 0.78) !important;
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid rgba(31, 28, 40, 0.1) !important;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 12px 32px -8px rgba(31, 28, 40, 0.45) !important;
  color: #3d3949;

  // 白色玻璃上的 naive 组件适配（交互色以内联 CSS 变量下发，需 !important；
  // 白底上的悬停叠层用暗紫灰，文字 hover 用深琥珀与菜单/弹窗同语言）
  .n-button {
    --n-color: transparent !important;
    --n-color-hover: rgba(74, 70, 86, 0.08) !important;
    --n-color-pressed: rgba(74, 70, 86, 0.14) !important;
    --n-color-focus: rgba(74, 70, 86, 0.08) !important;
    --n-text-color: #3d3949 !important;
    --n-text-color-hover: #8a5300 !important;
    --n-text-color-pressed: #7a4800 !important;
    --n-text-color-focus: #8a5300 !important;
    --n-border: 1px solid transparent !important;
    --n-border-hover: 1px solid rgba(255, 146, 5, 0.55) !important;
    --n-border-pressed: 1px solid rgba(255, 146, 5, 0.75) !important;
    --n-border-focus: 1px solid rgba(255, 146, 5, 0.55) !important;
    --n-icon-color: #7d7789 !important;
    --n-icon-color-hover: #8a5300 !important;
    --n-icon-color-pressed: #7a4800 !important;
    --n-icon-color-focus: #8a5300 !important;
  }

  .n-drawer-header {
    border-bottom: 1px solid rgba(74, 70, 86, 0.12) !important;
  }

  // 灰黑色滚动条：胶囊滑块，槽完全透明
  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
    background: transparent;
  }

  ::-webkit-scrollbar-thumb {
    background: rgba(31, 28, 40, 0.35);
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18);

    &:hover {
      background: rgba(31, 28, 40, 0.55);
    }
  }

  ::-webkit-scrollbar-track,
  ::-webkit-scrollbar-track-piece,
  ::-webkit-scrollbar-corner {
    background: transparent;
    border: none;
    box-shadow: none;
  }
}

// 抽屉 body 留出左右/底部内边距（任务卡片不贴边；列宽 322 已为 8px
// 滚动条让位：360 - 2 边框 - 24 内边距 - 8 滚动条 = 326 ≥ 322）
.n-drawer-body-content-wrapper {
  padding: 4px 8px !important;
}
.task-list {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

// 分页条：玻璃底上的胶囊分页，激活琥珀（与选中态同语言）
.tab-bar {
  display: flex;
  gap: 6px;
  padding: 6px 2px 8px;
}
.tab-pill {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 3px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: #5c5668;
  background: rgba(74, 70, 86, 0.08);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background 0.18s,
    color 0.18s,
    box-shadow 0.18s;

  .cnt {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: #7d7789;
  }

  &:hover {
    background: rgba(74, 70, 86, 0.14);
  }

  &.active {
    color: #8a5300;
    background: rgba(255, 146, 5, 0.16);
    box-shadow: inset 0 0 0 1px rgba(255, 146, 5, 0.45);

    .cnt {
      color: #8a5300;
    }
  }
}
.empty {
  color: #7d7789;
  text-align: center;
  padding: 24px 0;
}

/* 虚拟列表样式 */
.download-virtual-grid-host {
  flex: 1;
  min-height: 0;
}

.download-virtual-grid {
  height: 100%;
  width: 100%;
}

/* 确保虚拟网格中的项目样式正确 */
.download-virtual-grid .virtual-grid-item {
  padding: 0;
  margin: 0;
}

// ============================================================
// 车票任务卡片
// ============================================================
.ticket {
  --hole: #e1dddb; // 打孔色 ≈ 抽屉玻璃底合成色
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  border-radius: 12px;
  background: #fffdf8;
  // 透明基底描边（border-box）：悬浮/选中换色不引起内容回流
  border: 1.5px solid transparent;
  box-shadow: 0 2px 6px -2px rgba(31, 28, 40, 0.12);
  transition:
    transform 0.18s ease,
    box-shadow 0.2s ease,
    border-color 0.2s;
  overflow: hidden;
  // 卡片整体禁止框选（标题/统计数字等纯展示，拖动选择无意义且误触率高）
  user-select: none;
  -webkit-user-select: none;

  &:hover {
    transform: translateY(-1px);
    border-color: rgba(255, 146, 5, 0.55);
    box-shadow:
      0 8px 20px -8px rgba(31, 28, 40, 0.45),
      0 2px 6px -2px rgba(31, 28, 40, 0.18);
  }

  // 多选选中态：琥珀描边 + 暖底 + 光晕（border-box，不改变 84px 卡高）
  &.selected {
    border: 1.5px solid #ff9205;
    background: #fff8ec;
    box-shadow:
      0 0 0 3px rgba(255, 146, 5, 0.18),
      0 8px 20px -8px rgba(255, 146, 5, 0.35);

    &:hover {
      border-color: #ff9205;
    }
  }
}

// 左侧分隔线上的上下打孔（半圆咬口）
.ticket::before,
.ticket::after {
  content: '';
  position: absolute;
  left: 58px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--hole);
  transform: translateX(-50%);
  z-index: 4;
  pointer-events: none;
}
.ticket::before {
  top: -8px;
}
.ticket::after {
  bottom: -8px;
}

.ticket .divider {
  position: absolute;
  left: 58px;
  top: 8px;
  bottom: 8px;
  width: 0;
  border-left: 1.5px dashed rgba(74, 70, 86, 0.28);
  transform: translateX(-50%);
  z-index: 2;
  pointer-events: none;
}

// 右下角站点图标水印：保留站点原色，低透明度压暗，悬浮微亮
.ticket .watermark {
  position: absolute;
  right: -6px;
  bottom: -8px;
  width: 64px;
  height: 64px;
  z-index: 0;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #3d3949;
  opacity: 0.15;
  transform: rotate(-12deg);
  transition:
    opacity 0.2s,
    transform 0.5s ease;

  img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
}
// 悬浮时角度回正一点（-12° → -6°，右侧上抬的微「掀起」感）
.ticket:hover .watermark {
  opacity: 0.22;
  transform: rotate(-6deg);
}

// ===== 左侧票根：圆环进度 + 状态胶囊 =====
// 圆环类名必须用 tk-ring：项目带 Tailwind，模板里写 class="ring" 会被 JIT
// 识别为 ring 工具类，生成 --tw-ring-shadow 的方形描边套在圆环外
.ticket-rail {
  position: relative;
  z-index: 2;
  flex: 0 0 58px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 4px;
  background: repeating-linear-gradient(0deg, rgba(255, 146, 5, 0.04) 0 1px, transparent 1px 4px),
    rgba(255, 250, 240, 0.55);
  border-radius: 12px 0 0 12px;
}
.tk-ring {
  position: relative;
  width: 48px;
  height: 48px;
  flex-shrink: 0;
}
.tk-ring svg {
  transform: rotate(-90deg);
  display: block;
}
.tk-ring .bg {
  fill: none;
  stroke: rgba(74, 70, 86, 0.14);
  stroke-width: 4;
}
.tk-ring .fg {
  fill: none;
  stroke: #ff9205;
  stroke-width: 4;
  stroke-linecap: round;
  transition:
    stroke-dashoffset 0.4s ease,
    stroke 0.2s;
}
// 状态配色与 rail-status 胶囊同源：运行蓝、暂停/取消琥珀、等待灰紫、完成绿、失败红
.tk-ring .fg.running {
  stroke: #0b6b9c;
}
.tk-ring .fg.paused,
.tk-ring .fg.canceled {
  stroke: #9a6b00;
}
.tk-ring .fg.pending {
  stroke: #6b6577;
}
.tk-ring .fg.success {
  stroke: #2e9e5b;
}
.tk-ring .fg.error {
  stroke: #b03a3a;
}
.tk-ring .pct {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 800;
  color: #3d3949;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.4px;
}

.rail-status {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.3px;
  padding: 1px 6px;
  border-radius: 7px;
  white-space: nowrap;
  color: #6b6577;
  background: rgba(74, 70, 86, 0.1);
  line-height: 1.5;
}
.rail-status.running {
  color: #0b6b9c;
  background: rgba(32, 128, 192, 0.15);
}
.rail-status.success,
.rail-status.existed {
  color: #2e9e5b;
  background: rgba(46, 158, 91, 0.15);
}
.rail-status.error {
  color: #b03a3a;
  background: rgba(214, 69, 69, 0.15);
  cursor: help;
}
.rail-status.paused,
.rail-status.canceled {
  color: #9a6b00;
  background: rgba(240, 160, 32, 0.18);
}
.rail-status.openable {
  cursor: pointer;
}

// ===== 右侧主区 =====
.ticket-main {
  position: relative;
  z-index: 2;
  flex: 1 1 auto;
  min-width: 0;
  padding: 9px 10px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.t-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 22px;
}
.t-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  font-size: 14px;
  line-height: 22px;
  color: #26232f;
}
.t-no {
  flex-shrink: 0;
  font-size: 11px;
  color: #a29cae;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.4px;
}

// 第二行：进度条 + 操作按钮（同一行，按钮槽固定宽度）
.t-bar-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
}
.t-track {
  flex: 1 1 auto;
  min-width: 0;
  height: 4px;
  border-radius: 2px;
  background: rgba(74, 70, 86, 0.12);
  overflow: hidden;
}
.t-fill {
  height: 100%;
  border-radius: 2px;
  background: repeating-linear-gradient(-45deg, #ff9205 0 5px, #ffb04d 5px 10px);
  transition: width 0.3s ease;
}
// 状态配色与 rail-status 胶囊同源（运行中保留条纹示「进行」，亮纹取胶囊底色）
.t-fill.running {
  background: repeating-linear-gradient(-45deg, #0b6b9c 0 5px, #2080c0 5px 10px);
}
.t-fill.paused,
.t-fill.canceled {
  background: #9a6b00;
}
.t-fill.pending {
  background: #6b6577;
}
.t-fill.success {
  background: #2e9e5b;
}
.t-fill.error {
  background: #b03a3a;
}

.t-acts-slot {
  flex: 0 0 48px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  opacity: 0.8;
  transition: opacity 0.18s;

  .n-button {
    width: 22px;
    height: 22px;
    min-width: 22px;
    // 图标加深一档：抽屉级默认 #7d7789 在卡片上偏浅
    --n-icon-color: #5c5668 !important;
    --n-icon-color-hover: #8a5300 !important;
    --n-icon-color-pressed: #7a4800 !important;
    --n-icon-color-focus: #8a5300 !important;
  }
  // 删除按钮保持红色系（抽屉级覆盖会把 error 按钮也染灰）
  .n-button.n-button--error-type {
    --n-icon-color: #c05050 !important;
    --n-icon-color-hover: #d64545 !important;
    --n-icon-color-pressed: #b03a3a !important;
    --n-icon-color-focus: #d64545 !important;
  }
}
.ticket:hover .t-acts-slot {
  opacity: 1;
}

.t-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #7d7789;
  height: 18px;

  .stat {
    font-variant-numeric: tabular-nums;
  }
  .sep {
    color: #a29cae;
  }
  .ok {
    color: #2e9e5b;
  }
  .fail {
    color: #d64545;
  }
  .total {
    color: #5c5668;
  }
  .sz {
    margin-left: auto;
    font-size: 11px;
    color: #5c5668;
    white-space: nowrap;
  }
}

// ===== n-tooltip 内容（tooltip 传送至 body，样式须全局） =====
.tt-body {
  max-width: 240px;
  font-size: 11px;
  line-height: 1.45;
  word-break: break-all;
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
}
.tt-text {
  color: rgba(255, 255, 255, 0.92);
  white-space: pre-wrap;
}
.tt-label {
  font-size: 10px;
  color: #b9b4c2;
}
.tt-path {
  color: #ffd08a;
  text-decoration: underline;
  cursor: pointer;

  &:hover {
    color: #ffb04d;
  }
}

.n-drawer-header__main {
  width: 100%;
}
.drawer-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;

  &__left {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;

    > span:first-child {
      color: #26232f;
      font-weight: 600;
    }
  }

  .sel-count {
    color: #8a5300;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  &__right {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
}
</style>
