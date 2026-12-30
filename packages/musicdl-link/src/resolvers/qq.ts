
import { acceptCandidate, defineResolver } from '../accept.ts'
import { requestJson, requestSignal } from '../http.ts'
import type { Resolver } from '../types.ts'

const CYAPI_KEYS = [
    '1ffdf5733f5d538760e63d7e46ba17438d9f7b9dfc18c51be1109386fd74c3a1',
    '2baf39266d8ef0580aba937245d5bb569fe376f230ff508f1faa0922dc320fe4',
]

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

const xunhuisi = defineResolver(
    'qq:xunhuisi',
    async (ctx) => {
        const data = await requestJson(
            `https://api.xunhuisi.store/API/QQMusic/Song.php?mid=${encodeURIComponent(ctx.mid)}&type=json`,
            { signal: requestSignal(ctx) },
        )
        return acceptCandidate(data?.music_url, ctx, { source: 'qq:xunhuisi' })
    },
    'HQ',
)

const cyapi = defineResolver(
    'qq:cyapi',
    async (ctx) => {
        const url =
            `https://cyapi.top/API/qq_music.php?apikey=${pick(CYAPI_KEYS)}` +
            `&type=json&mid=${encodeURIComponent(ctx.mid)}&quality=lossless`
        const data = await requestJson(url, { signal: requestSignal(ctx) })
        return acceptCandidate(data?.url, ctx, { source: 'qq:cyapi' })
    },
    'HQ',
)

export const QQ_RESOLVERS: Resolver[] = [xunhuisi, cyapi]
