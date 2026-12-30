/**
 * 解析链内部契约（不暴露给宿主）。
 *
 * 数据流：index.ts 的 provider → chain.resolveWithChain（并发跑解析器 + 选最优）
 *        → resolvers/{qq,netease}.ts 请求第三方接口 → accept.acceptCandidate
 *        → probe.probeAudio 取头校验 → quality.inferQuality 定档 → ResolvedLink。
 */

/** 一个已通过校验（真实音频、https）的候选直链。 */
export interface ResolvedLink {
    url: string
    quality: Quality
    isTrial: boolean
    /** 仅 isTrial 时存在：试听片段在原曲时间轴上的区间（毫秒） */
    trial?: { startMs: number; endMs: number }
    source: string
    /** 解析器在链里的序号：同档位时序号小的优先；由 resolveWithChain 回填 */
    order: number
}

export interface ResolveJob {
    mid: string
    /** 歌曲时长（秒）；用于把文件体积换算成码率，0 = 未知（定档退化为 128k 口径） */
    durationSec: number
    requested: Quality
    deadline: number
}

/** 交给解析器的上下文：任务 + 中止信号（到期 / 提前命中 / 全部失败时触发）。 */
export interface ResolveContext extends ResolveJob {
    signal: AbortSignal
}

export interface Resolver {
    id: string
    maxQuality?: Quality
    resolve(ctx: ResolveContext): Promise<ResolvedLink | null>
}
