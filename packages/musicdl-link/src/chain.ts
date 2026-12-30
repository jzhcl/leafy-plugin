/**
 * 解析器链调度：并发跑整条链，选本轮最优链接。
 *
 * 每条链的输入只有任务 + 截止时间；解析器各自负责「请求接口 → 校验 → 定档」。
 *
 * 选优口径：
 *  - 有完整链接时完整 > 试听；完整之间档位越高越好，同档取链里序号小的（先到者优先）；
 *  - 任一解析器给出「完整 && 档位 >= 收工线」→ 立即收工，并中止其余在途请求；
 *    收工线 = min(请求档位, 各解析器 maxQuality 的最大值) —— 解析器上限都到不了请求档位时，
 *    拿到其上限即可，不必为等一个更慢的同级解析器耗满预算；
 *  - 否则等全部解析器结束（或总预算耗尽）再按上一条挑最优。
 */

import { rank } from './quality.ts'
import type { ResolvedLink, ResolveContext, ResolveJob, Resolver } from './types.ts'

export function resolveWithChain(resolvers: readonly Resolver[], job: ResolveJob): Promise<ResolvedLink | null> {
    if (resolvers.length === 0) return Promise.resolve(null)
    const controller = new AbortController()
    const ctx: ResolveContext = { ...job, signal: controller.signal }
    const budgetMs = Math.max(0, job.deadline - Date.now())
    const ceilingRank = Math.max(...resolvers.map((r) => rank(r.maxQuality ?? 'Hi-Res')))
    const cutLine = Math.min(rank(job.requested), ceilingRank)

    return new Promise((resolve) => {
        const found: ResolvedLink[] = []
        let pending = resolvers.length
        let done = false
        let timer: ReturnType<typeof setTimeout>

        const finish = (immediate: ResolvedLink | null): void => {
            if (done) return
            done = true
            clearTimeout(timer)
            controller.abort()
            resolve(immediate ?? pickBest(found))
        }

        // 总预算到点：收掉在途请求并按已有结果收尾（没结果 → null）。
        // 不 unref：最慢 6s 内必然 clearTimeout，保留它可以保证「只有挂起解析器」时也能按时返回。
        timer = setTimeout(() => finish(null), budgetMs)

        resolvers.forEach((resolver, index) => {
            Promise.resolve()
                .then(() => resolver.resolve(ctx))
                .catch(() => null)
                .then((link) => {
                    if (done) return
                    if (link) {
                        link.order = index
                        found.push(link)
                        if (!link.isTrial && rank(link.quality) >= cutLine) {
                            finish(link)
                            return
                        }
                    }
                    pending -= 1
                    if (pending === 0) finish(null)
                })
        })
    })
}

/** 完整优先 → 档位高优先 → 链序号小优先（同档先到） */
function pickBest(found: readonly ResolvedLink[]): ResolvedLink | null {
    if (found.length === 0) return null
    const full = found.filter((l) => !l.isTrial)
    const pool = (full.length > 0 ? full : found).slice()
    pool.sort((a, b) => rank(b.quality) - rank(a.quality) || a.order - b.order)
    return pool[0]
}
