import { bootstrap, call } from './ncm.mjs'
import { QUALITY_TO_LEVEL, toSong, toLyric } from './mapper.mjs'

const ok = (res) => res?.status === 200 && res?.body?.code === 200

/** 宿主加载入口：setup 只调一次，5 个命令按清单声明注册。 */
export async function setup(ctx) {
    await bootstrap(ctx)

    ctx.registerCommand('search', async ({ keyword = '', page = 1, pageSize = 20 } = {}) => {
        const size = Math.max(1, Number(pageSize) || 20)
        const offset = (Math.max(1, Number(page) || 1) - 1) * size
        const res = await call('cloudsearch', {
            keywords: String(keyword).trim(),
            offset,
            limit: size,
        })
        const result = ok(res) ? (res.body.result ?? {}) : {}
        const songs = (result.songs ?? []).map(toSong)
        return {
            songs,
            total: Number(result.songCount ?? songs.length),
            isEnd: songs.length < size,
        }
    })

    ctx.registerCommand('searchSuggest', async ({ keyword = '' } = {}) => {
        const res = await call('search_suggest', { keywords: String(keyword).trim() })
        const result = ok(res) ? (res.body.result ?? {}) : {}
        const names = ['songs', 'artists', 'albums'].flatMap((key) =>
            (result[key] ?? []).map((item) => String(item?.name ?? '')).filter(Boolean),
        )
        return { items: [...new Set(names)].slice(0, 10) }
    })

    ctx.registerCommand('hotSearch', async () => {
        const res = await call('search_hot', {})
        const hots = ok(res) ? (res.body.result?.hots ?? []) : []
        return { items: hots.map((item) => String(item?.first ?? '')).filter(Boolean) }
    })

    ctx.registerCommand('getSongLink', async ({ meta = {}, quality = 'Standard' } = {}) => {
        const id = meta.id ?? meta.songId
        if (!id) return null
        const res = await call('song_url_v1', {
            id,
            level: QUALITY_TO_LEVEL[quality] ?? 'standard',
        })
        return ok(res) ? (res.body.data?.[0]?.url ?? null) : null
    })

    ctx.registerCommand('getSongLyric', async ({ meta = {} } = {}) => {
        if (!meta.id) return { success: false }
        const res = await call('lyric', { id: meta.id })
        return ok(res) ? toLyric(res.body) : { success: false }
    })
}
