<template>
  <div class="media-card-shell">
    <!-- data-media-path：关闭阅读器的合书动画按此回查卡片。必须挂在 .media-card
         本体上——飞行舞台的铬件层级规则按它匹配，挂外壳会导致封面沉到阅读器下 -->
    <div
      class="media-card"
      ref="cardRef"
      :data-media-path="item.path || ''"
      :style="thicknessStyle"
      @click="handleCardClick"
      @mouseenter="handleTiltEnter"
      @mousemove="handle3DTilt"
      @mouseleave="reset3DTilt"
    >
      <!-- 封面区域（前封面，沿 Z 轴前推形成厚度） -->
      <div class="cover-container">
        <img
          v-if="coverImageSrc && !imageError"
          :src="coverImageSrc"
          :alt="item.title"
          class="cover-image"
          @load="onImageLoad"
          @error="onImageError"
        />
        <!-- 详情未到（state=loading）时也走"加载中"：封面逻辑对 loading 态直接跳过，
             只看 isLoadingCover 会落到"无封面"，网格里先闪一排"无封面"再被封面替掉 -->
        <div v-else-if="isLoadingCover || item.state === 'loading'" class="placeholder-cover">
          <n-icon :component="FolderIcon" size="32" />
          <div class="placeholder-text">加载中...</div>
        </div>
        <div v-else class="placeholder-cover">
          <n-icon :component="FolderIcon" size="48" />
          <div class="placeholder-text">无封面</div>
        </div>

        <!-- 标题横幅（常显，单行省略，悬浮显示全名） -->
        <div class="comic-title-banner">
          <div class="comic-title" :title="item.title">{{ item.title }}</div>
          <div class="comic-issue">
            <span v-if="showCount && item.fileCount">共 {{ item.fileCount }} 页</span>
          </div>
        </div>
      </div>

      <!-- 评分铭牌（拉丝金属材质随评分分级，浮于封面上方） -->
      <div v-if="rating > 0" class="stamp-badge" :class="ratingMetal" :title="`评分 ${rating} 星`">
        <span>{{ rating }}★</span>
      </div>

      <!-- 左侧书脊切面（主色取自封面） -->
      <div class="comic-spine"></div>
      <!-- 右侧书页厚度切面 -->
      <div class="comic-pages"></div>
      <!-- 顶部/底部书页切面 -->
      <div class="comic-top"></div>
      <div class="comic-bottom"></div>

      <!-- 鼠标跟随高光 -->
      <div class="card-glare"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { FolderOutline as FolderIcon } from '@vicons/ionicons5'
import type { MediaItem } from '@/typings/media'
import {
  flyBookOpen,
  useMediaCardCover,
  useMediaCardMeta,
  use3DTilt,
  extractDominantColor,
  boostColor,
  getCoverColors,
  setCoverColors
} from '@renderer/composables/use-media-card'

interface Props {
  /** 统一媒体条目（唯一必填参数） */
  item: MediaItem
  /** 评分/浏览历史的命名空间，默认取 item.source */
  namespace?: string
  /** 是否显示页数（标题横幅副行） */
  showCount?: boolean
}

interface Emits {
  (e: 'open', item: MediaItem): void
}

const props = withDefaults(defineProps<Props>(), {
  namespace: '',
  showCount: true
})

const emit = defineEmits<Emits>()

const ns = computed(() => props.namespace || String(props.item.source))
const itemRef = toRef(props, 'item')
const cardRef = ref<HTMLElement>()

const { coverImageSrc, isLoadingCover, imageError } = useMediaCardCover(itemRef, cardRef)

/** 点击打开：封面原地翻开 → 内容（真实阅读器 Teleport）从书位放大到全屏
 * （见 use-media-card 的 flyBookOpen）；加载中/空内容跳过动画直接打开（走提示） */
const flyOpen = (i: MediaItem) => {
  if (i.state) {
    emit('open', i)
    return
  }
  flyBookOpen(cardRef.value, () => emit('open', i))
}

const { rating, handleCardClick } = useMediaCardMeta(itemRef, ns, (i) => flyOpen(i))
const { handleTiltEnter, handle3DTilt, reset3DTilt } = use3DTilt(
  cardRef,
  15,
  () => bookThickness.value
)

/** 评分铭牌材质：5星金、4星银、其余铜 */
const ratingMetal = computed(() =>
  rating.value >= 5 ? 'metal-gold' : rating.value >= 4 ? 'metal-silver' : 'metal-bronze'
)

const onImageError = () => {
  imageError.value = true
}

// ===== 书脊自动取色（提取/提亮算法在 use-media-card 共享） =====
/** 封面加载完成后提取主色，驱动书脊配色 */
const onImageLoad = (e: Event) => {
  applySpineColor(e.target as HTMLImageElement)
}

const applySpineColor = (img: HTMLImageElement) => {
  const card = cardRef.value
  if (!card) return
  const key = props.item.path
  // 重挂载命中缓存时跳过 canvas 采样（缓存说明见 use-media-card）
  let colors = key ? getCoverColors(key) : undefined
  if (!colors) {
    const color = extractDominantColor(img)
    const boosted = color ? boostColor(color.r, color.g, color.b) : null
    colors = boosted ? { '--spine-color': `rgb(${boosted.r}, ${boosted.g}, ${boosted.b})` } : {}
    if (key) setCoverColors(key, colors)
  }
  for (const [prop, value] of Object.entries(colors)) card.style.setProperty(prop, value)
}

// ===== 书本厚度：基础 20px + 每 10 页 0.5px，上限 70px（无页数信息按最薄处理） =====
const bookThickness = computed(() => {
  const pages = props.item.fileCount || 0
  return Math.min(20 + Math.floor(pages / 10) * 0.5, 70)
})

const thicknessStyle = computed(() => ({ '--book-thickness': `${bookThickness.value}px` }))
</script>

<style lang="scss" scoped>
@use './media-card-common';

/* 评分角标悬浮：浮在封面上方 5px（厚度随页数 20~70px 变化，固定值会陷进厚书）；
   打开动画期间随真实卡淡出（封面克隆不带铭牌，见 use-media-card） */
.stamp-badge {
  transform: translateZ(calc(var(--book-thickness) + 5px));
  transition: opacity 0.3s ease;
}

/* ===== 卡片本体（3D 书体：自身是背板，封面沿 Z 轴前推） ===== */
.media-card {
  /* 书脊主色：封面加载后由 JS 提取注入 */
  --spine-color: #2a2a4a;
  /* 书本厚度：由页数计算注入 */
  --book-thickness: 20px;

  width: 100%;
  height: 100%;
  position: relative;
  transform-style: preserve-3d;
  transition: transform 0.2s ease-out;
  /* 初始姿态：整体后移一个厚度，让封面（前推同值）落在 z=0 平面，
     消除透视把厚书封面放大的问题，网格内各卡视觉尺寸一致 */
  transform: rotateX(0deg) rotateY(0deg) translateZ(calc(var(--book-thickness) * -1));
  cursor: pointer;
  box-shadow:
    0 30px 40px -12px rgba(35, 28, 18, 0.6),
    0 10px 15px -5px rgba(35, 28, 18, 0.42);
}

/* ===== 封面容器（前封面，沿 Z 轴前推形成书的厚度） ===== */
.cover-container {
  position: absolute;
  inset: 0;
  border-radius: 4px 10px 10px 4px;
  overflow: hidden;
  z-index: 2;
  background: #1a1a2e;
  transform: translateZ(var(--book-thickness));
  box-shadow:
    inset -2px 0 10px rgba(0, 0, 0, 0.5),
    inset 1px 0 0 rgba(255, 255, 255, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.06),
    inset 0 -1px 0 rgba(0, 0, 0, 0.3);
}

/* 封面印刷纹理（细横竖线交织） */
.cover-container::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  opacity: 0.3;
  mix-blend-mode: overlay;
  background-image: repeating-linear-gradient(
      to right,
      rgba(255, 255, 255, 0.05) 0px,
      rgba(255, 255, 255, 0.05) 1px,
      transparent 1px,
      transparent 3px
    ),
    repeating-linear-gradient(
      to bottom,
      rgba(0, 0, 0, 0.04) 0px,
      rgba(0, 0, 0, 0.04) 1px,
      transparent 1px,
      transparent 4px
    );
}

.cover-container .cover-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  position: relative;
  z-index: 2;
  filter: brightness(0.94) contrast(1.06) saturate(1.05);
  transition: filter 0.4s ease;
}

.media-card:hover .cover-container .cover-image {
  filter: brightness(1) contrast(1.1) saturate(1.08);
}

/* 封面暗角 + 上下边缘压暗 */
.cover-container::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  background: radial-gradient(
      ellipse at 28% 35%,
      transparent 30%,
      rgba(0, 0, 0, 0.18) 78%,
      rgba(0, 0, 0, 0.35) 100%
    ),
    linear-gradient(
      to bottom,
      rgba(0, 0, 0, 0.22) 0%,
      transparent 8%,
      transparent 88%,
      rgba(0, 0, 0, 0.28) 100%
    );
  mix-blend-mode: multiply;
}

/* ===== 3D 书体切面 ===== */

/* 左侧书脊切面：主色底 + 竖向金色烫线 */
.comic-spine {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: var(--book-thickness);
  background: linear-gradient(to right, rgba(0, 0, 0, 0.7), var(--spine-color));
  transform-origin: left center;
  transform: rotateY(-90deg);
  box-shadow: inset 0 0 10px rgba(0, 0, 0, 0.8);
}

.comic-spine::before {
  content: '';
  position: absolute;
  top: 10%;
  bottom: 10%;
  left: 50%;
  width: 1px;
  background: rgba(212, 175, 55, 0.7);
  box-shadow: 0 0 3px rgba(212, 175, 55, 0.7);
}

/* 右侧书页厚度切面：米黄纸页纹理 */
.comic-pages {
  position: absolute;
  top: 2px;
  bottom: 2px;
  right: 0;
  width: var(--book-thickness);
  background: repeating-linear-gradient(
    to right,
    #f5ecd8 0px,
    #f5ecd8 1px,
    #dcd0b8 1px,
    #dcd0b8 2px
  );
  transform-origin: right center;
  transform: rotateY(90deg);
}

/* 顶部/底部书页切面 */
.comic-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: var(--book-thickness);
  background: repeating-linear-gradient(
    to bottom,
    #f5ecd8 0px,
    #f5ecd8 1px,
    #dcd0b8 1px,
    #dcd0b8 2px
  );
  transform-origin: top center;
  transform: rotateX(90deg);
}

.comic-bottom {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: var(--book-thickness);
  background: repeating-linear-gradient(
    to bottom,
    #f5ecd8 0px,
    #f5ecd8 1px,
    #dcd0b8 1px,
    #dcd0b8 2px
  );
  transform-origin: bottom center;
  transform: rotateX(-90deg);
  box-shadow: 0 -5px 15px rgba(0, 0, 0, 0.5) inset;
}

/* ===== 鼠标跟随高光（浮在封面上方，随厚度抬升） ===== */
.card-glare {
  position: absolute;
  inset: 0;
  z-index: 11;
  pointer-events: none;
  background: radial-gradient(
    circle at var(--gx, 50%) var(--gy, 50%),
    rgba(255, 255, 255, 0.15) 0%,
    transparent 60%
  );
  opacity: 0;
  transition: opacity 0.2s;
  transform: translateZ(calc(var(--book-thickness) + 4px));
}

.media-card:hover .card-glare {
  opacity: 1;
}
</style>
