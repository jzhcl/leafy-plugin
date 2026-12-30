/**
 * QQ 取链（真网）：经 provider handler（宿主同签名 `{ song, quality }`）验证。
 */
import { assert, expectContractError, load, qualityRank } from './harness.mjs'

export const name = 'getSongLink/qq(live)'

const VIP = { pluginSongId: '0039MnYb0qxYhV', duration: 269 }
const FREE = { pluginSongId: '0024sLXg2BLCM3', duration: 204 }

export async function run() {
    const { qq } = await load()

    // 缺主键 → bad-request（不触网）
    for (const bad of [{}, { quality: 'HQ' }, { song: {}, quality: 'HQ' }, { song: { pluginSongId: '   ' } }]) {
        await expectContractError(() => qq(bad), 'bad-request', 'QQ 缺 song.pluginSongId')
    }

    const t0 = Date.now()
    const link = await qq({ song: VIP, quality: 'HQ' })
    const spent = Date.now() - t0
    assert(link.isTrial === false, 'QQ 完整链接不应标试听')
    assert(link.quality === 'HQ', `QQ 实测应报 HQ，实际 ${link.quality}`)
    assert(/^https:\/\//.test(link.url), `QQ url 应升级为 https：${String(link.url).slice(0, 40)}`)
    assert(!('trial' in link), '完整链接不带 trial')
    assert(
        Object.keys(link).every((k) => ['isTrial', 'quality', 'url', 'trial'].includes(k)),
        `返回多出内部字段：${Object.keys(link)}`,
    )

    const sq = await qq({ song: VIP, quality: 'SQ' })
    assert(sq.quality === 'HQ' && sq.isTrial === false, `请求 SQ 实测仍应报 HQ，实际 ${sq.quality}`)

    const free = await qq({ song: FREE, quality: 'Ultra' })
    assert(free.isTrial === false && qualityRank(free.quality) >= qualityRank('Standard'), `免费曲应返回完整链接，实际 ${free.quality}/${free.isTrial}`)
    assert(/^https:\/\//.test(free.url), '免费曲 url 应为 https')

    return `vip 请求 HQ → ${link.quality}（${spent}ms）；vip 请求 SQ → ${sq.quality}；free → ${free.quality}`
}
