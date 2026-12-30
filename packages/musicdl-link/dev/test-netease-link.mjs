import { assert, expectContractError, load, qualityRank } from './harness.mjs'

export const name = 'getSongLink/netease(live)'

const FREE = { pluginSongId: '1357374736', duration: 240 }
const VIP = { pluginSongId: '186016', duration: 269 }

export async function run() {
    const { netease } = await load()

    for (const bad of [{}, { quality: 'SQ' }, { song: {}, quality: 'SQ' }, { song: { pluginSongId: '' } }]) {
        await expectContractError(() => netease(bad), 'bad-request', '网易云缺 song.pluginSongId')
    }

    const t0 = Date.now()
    const sq = await netease({ song: FREE, quality: 'SQ' })
    const sqMs = Date.now() - t0
    assert(sq.isTrial === false, '网易云完整链接不应标试听')
    assert(sq.quality === 'SQ', `请求 SQ 应交付 SQ，实际 ${sq.quality}`)
    assert(/^https:\/\//.test(sq.url), `url 应升级 https：${String(sq.url).slice(0, 40)}`)
    assert(
        Object.keys(sq).every((k) => ['isTrial', 'quality', 'url', 'trial'].includes(k)),
        `返回多出内部字段：${Object.keys(sq)}`,
    )

    const hq = await netease({ song: FREE, quality: 'HQ' })
    assert(hq.isTrial === false && hq.quality === 'HQ', `请求 HQ 应交付 HQ，实际 ${hq.quality}`)

    const master = await netease({ song: FREE, quality: 'Hi-Res' })
    assert(
        !master.isTrial && qualityRank(master.quality) >= qualityRank('Hi-Res'),
        `请求 Hi-Res 应至少交付 Hi-Res，实际 ${master.quality}`,
    )

    await expectContractError(() => netease({ song: VIP, quality: 'Standard' }), 'unavailable', '网易云 VIP 曲')

    return `SQ → ${sq.quality}（${sqMs}ms）；HQ → ${hq.quality}；Hi-Res → ${master.quality}；VIP → unavailable`
}
