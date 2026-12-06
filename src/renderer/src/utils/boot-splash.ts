/**
 * 启动画面（index.html 里的 #boot-splash）的撤下逻辑。
 *
 * 画面本身是 index.html 里的静态标记 + 内联样式：进程启动后页面自己的脚本要等
 * preload 跑完才能开始，而首帧的绘制效果还要 GPU 现编 shader（合计数百毫秒），
 * 期间窗口里只有一片底色。启动画面只用纯色，几十毫秒就能上屏，盖住这一段。
 * 只在从首页启动的窗口存在（其它路由由 index.html 的内联脚本直接移除）。
 */

const SPLASH_ID = 'boot-splash'
/** 与 index.html 内联样式里的 --boot-splash-fade 一致 */
const FADE_MS = 240

/** 系统是否开了"减少动画 / 减少动态效果"（此时过渡一律直接换，不留动画） */
export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * 首页首屏就绪后撤下启动画面：淡出后移除节点。幂等；系统开了"减少动画"时直接移除。
 * 合成器在新一帧画好之前会一直显示已上屏的旧帧，所以调用时真实界面未必已经可见，
 * 这里不需要等"确实画出来了"——撤早了也只是继续显示启动画面那一帧（启动画面与
 * 加载骨架同布局，直接切过去也看不出接缝）。
 */
export function revealBootSplash(): void {
  const el = document.getElementById(SPLASH_ID)
  // 已经在淡出 / 已被移除
  if (!el || el.classList.contains('is-leaving')) return
  if (prefersReducedMotion()) {
    el.remove()
    return
  }
  el.classList.add('is-leaving')
  // transitionend 在标签页不可见等情况下可能不来，另设定时器兜底
  const remove = () => el.remove()
  el.addEventListener('transitionend', remove, { once: true })
  setTimeout(remove, FADE_MS + 400)
}
