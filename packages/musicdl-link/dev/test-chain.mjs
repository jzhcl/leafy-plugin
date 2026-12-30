/**
 * 链调度单测（零网络）：用假解析器验证提前短路 / 选优口径 / 试听回落 / 预算收尾。
 */
import { resolveWithChain } from '../src/chain.ts'
import { assert } from './harness.mjs'

export const name = 'chain(unit)'

const link = (quality, extra = {}) => ({
    url: 'https://example.test/a.mp3',
    quality,
    isTrial: false,
    source: 'fake',
    order: 0,
    ...extra,
})
const job = (requested, budgetMs = 2000) => ({
    mid: 'x',
    durationSec: 200,
    requested,
    deadline: Date.now() + budgetMs,
})

export async function run() {
    {
        let aborted = false
        const slow = {
            id: 'slow',
            resolve: (ctx) => new Promise((resolve) => {
                ctx.signal.addEventListener('abort', () => { aborted = true; resolve(null) })
            }),
        }
        const fast = { id: 'fast', resolve: async () => link('SQ') }
        const t0 = Date.now()
        const got = await resolveWithChain([slow, fast], job('SQ', 3000))
        assert(got && got.quality === 'SQ', '应采纳 fast 的 SQ 完整链接')
        assert(got.order === 1, `order 应回填为链序号 1，实际 ${got.order}`)
        assert(aborted && Date.now() - t0 < 500, '提前命中应中止在途解析器并立即返回')
    }

    {
        const trial = { resolve: async () => link('Standard', { isTrial: true, trial: { startMs: 0, endMs: 60000 } }) }
        const hq = { resolve: async () => link('HQ') }
        const sq = { resolve: async () => link('SQ') }
        const got = await resolveWithChain([trial, hq, sq], job('Hi-Res'))
        assert(
            got && !got.isTrial && got.quality === 'SQ' && got.order === 2,
            `应选 SQ 完整链接（order 2），实际 ${got?.quality}/${got?.order}/isTrial=${got?.isTrial}`,
        )
    }

    {
        const first = {
            resolve: async () => {
                await new Promise((r) => setTimeout(r, 20))
                return link('HQ')
            },
        }
        const second = { resolve: async () => link('HQ') }
        const got = await resolveWithChain([first, second], job('Hi-Res'))
        assert(got && got.order === 0, `同档应取链序号小的（0），实际 ${got?.order}`)
    }

    {
        const none = { resolve: async () => null }
        const trial = { resolve: async () => link('Standard', { isTrial: true, trial: { startMs: 0, endMs: 60000 } }) }
        const got = await resolveWithChain([none, trial], job('SQ'))
        assert(got && got.isTrial === true && got.trial?.endMs === 60000, '只有试听时应返回试听链接')
    }

    {
        const bad = { resolve: async () => { throw new Error('boom') } }
        const none = { resolve: async () => null }
        const got = await resolveWithChain([bad, none], job('Standard'))
        assert(got === null, '全部失败应返回 null')
    }

    {
        const hang = { resolve: () => new Promise(() => {}) }
        const t0 = Date.now()
        const got = await resolveWithChain([hang], job('HQ', 120))
        const spent = Date.now() - t0
        assert(got === null, '预算耗尽且无结果应返回 null')
        assert(spent >= 100 && spent < 1200, `应在预算附近收尾，实际 ${spent}ms`)
    }

    assert((await resolveWithChain([], job('Standard'))) === null, '空链应返回 null')

    {
        const hq = { resolve: async () => link('HQ') }
        const slowHigh = {
            resolve: (ctx) => new Promise((resolve) => {
                const t = setTimeout(() => resolve(link('Hi-Res')), 30)
                ctx.signal.addEventListener('abort', () => { clearTimeout(t); resolve(null) })
            }),
        }
        const got = await resolveWithChain([hq, slowHigh], job('Hi-Res', 1500))
        assert(got && got.quality === 'Hi-Res' && got.order === 1, `低档先到后应等满预算取更高档，实际 ${got?.quality}/${got?.order}`)
    }

    {
        let aborted = false
        const slow = {
            maxQuality: 'HQ',
            resolve: (ctx) => new Promise((resolve) => {
                ctx.signal.addEventListener('abort', () => { aborted = true; resolve(null) })
            }),
        }
        const fast = { maxQuality: 'HQ', resolve: async () => link('HQ') }
        const t0 = Date.now()
        const got = await resolveWithChain([slow, fast], job('SQ', 3000))
        assert(got && got.quality === 'HQ', `应采纳 fast 的 HQ，实际 ${got?.quality}`)
        assert(aborted && Date.now() - t0 < 500, '收工线 = min(请求档位, 解析器上限) 命中后应立即收工并中止在途源')
    }

    {
        const fastLossy = { maxQuality: 'HQ', resolve: async () => link('HQ') }
        const slowLossless = { resolve: async (ctx) => new Promise((resolve) => { const t = setTimeout(() => resolve(link('SQ')), 30); ctx.signal.addEventListener('abort', () => { clearTimeout(t); resolve(null) }) }) }
        const got = await resolveWithChain([fastLossy, slowLossless], job('SQ', 1500))
        assert(got && got.quality === 'SQ' && got.order === 1, `有源可到 SQ 时不应在 HQ 提前收工，实际 ${got?.quality}`)
    }

    return '10 组场景：提前短路 / 完整优先 / 同档先到 / 试听回落 / 全败 / 预算 / 空链 / 低档保留 / 上限收工线'
}
