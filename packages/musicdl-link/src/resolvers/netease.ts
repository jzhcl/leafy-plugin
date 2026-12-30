
import { acceptCandidate, defineResolver } from '../accept.ts'
import { requestJson, requestSignal } from '../http.ts'
import { NETEASE_LEVEL, qualityOfNeteaseLevel } from '../quality.ts'
import type { Resolver } from '../types.ts'

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

const jfjt = defineResolver('ne:jfjt', async (ctx) => {
    const data = await requestJson('https://dm.jfjt.cc/Song_V1', {
        method: 'POST',
        headers: { Referer: 'https://dm.jfjt.cc/' },
        form: { url: ctx.mid, level: NETEASE_LEVEL[ctx.requested], type: 'json' },
        signal: requestSignal(ctx),
    })
    return acceptCandidate(data?.data?.url, ctx, {
        source: 'ne:jfjt',
        apiQuality: qualityOfNeteaseLevel(data?.data?.level),
    })
})

const qjqq = defineResolver('ne:qjqq', async (ctx) => {
    const data = await requestJson('https://metings.qjqq.cn/Song_V1', {
        method: 'POST',
        form: { url: ctx.mid, level: NETEASE_LEVEL[ctx.requested], type: 'json' },
        signal: requestSignal(ctx),
    })
    return acceptCandidate(data?.data?.url, ctx, {
        source: 'ne:qjqq',
        apiQuality: qualityOfNeteaseLevel(data?.data?.level),
    })
})

const XCVTS_KEYS = [
    'charlespikachuZTA5NDg3ZjVlYjNiZjJmYjIzODQyMDRlNjI3OTYyMWI=',
    'charlespikachuMTQ5NThjZGYxOTVlZDc2ODY1YWRhNDM4NzZjMzcxNGM=',
]
const decodeKey = (raw: string): string => Buffer.from(raw.slice(14), 'base64').toString('utf8')

const xcvts = defineResolver('ne:xcvts', async (ctx) => {
    const apiKey = decodeKey(pick(XCVTS_KEYS))
    const data = await requestJson(
        `https://api.xcvts.cn/api/music/163music?apiKey=${encodeURIComponent(apiKey)}&id=${encodeURIComponent(ctx.mid)}&br=999000`,
        { signal: requestSignal(ctx) },
    )
    return acceptCandidate(data?.data?.music, ctx, { source: 'ne:xcvts' })
})

/** 链顺序：jfjt 先（快、档位最全、带 level 声明）→ qjqq → xcvts（flac 兜底） */
export const NETEASE_RESOLVERS: Resolver[] = [jfjt, qjqq, xcvts]
