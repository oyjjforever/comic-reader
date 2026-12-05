/**
 * 阅读统计的可见时长计时器（纯逻辑，不依赖定时器与 DOM）。
 *
 * 口径是"文档可见的真实时长"。此前是"每 30s 心跳那一刻可见就记 30s"：不足 30s 的
 * 会话一律记 0（实测八成会话如此，总时长少记约四分之一），跨心跳边界的零头也全丢。
 *
 * 单次结算封顶 maxGapMs：系统休眠 / 进程被挂起后 now() 会跳变，不能把睡眠时间算成阅读。
 * 调用方需定期调 seconds()（跟着心跳即可），否则长时间连续可见也会被封顶截断。
 *
 * @param now 单调时钟（毫秒），默认 performance.now
 * @param maxGapMs 单次结算计入的可见时长上限
 */
export const createVisibleClock = (now: () => number = () => performance.now(), maxGapMs = 60_000) => {
    let settledMs = 0 // 已结算的可见时长
    let visibleSince: number | null = null // 当前这段可见区间的起点；不可见时为 null

    /** 把正在进行的可见区间结算掉，仍在可见时从当前时刻重新起算 */
    const settle = () => {
        if (visibleSince == null) return
        settledMs += Math.max(0, Math.min(now() - visibleSince, maxGapMs))
        visibleSince = now()
    }

    return {
        /** 文档可见性变化时调用 */
        setVisible(visible: boolean) {
            settle()
            visibleSince = visible ? now() : null
        },
        /** 当前累计可见秒数（含正在进行的可见区间） */
        seconds() {
            settle()
            return settledMs / 1000
        },
        /** 停止计时并返回累计秒数 */
        stop() {
            settle()
            visibleSince = null
            return settledMs / 1000
        }
    }
}
