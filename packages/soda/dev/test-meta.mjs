import { load, assert } from './harness.mjs'

export const name = 'meta'

export async function run() {
    const commands = await load()
    const search = commands.get('search')

    const r1 = await search({ keyword: '陈粒 小半', page: 1, pageSize: 8 })
    const vip = r1.items.find((s) => s.name === '小半' && s.singer.includes('陈粒'))
    assert(vip, '未搜到 小半')
    const mv = vip.meta
    assert(mv.access?.paidOnly === true, 'VIP 曲应标 access.paidOnly')
    assert(mv.access?.trial && mv.access.trial.endMs > mv.access.trial.startMs, `VIP 曲应带 trial 区间：${JSON.stringify(mv.access?.trial)}`)
    assert(mv.originalArtist === true, '小半 应标 originalArtist')
    assert(vip.album === '小梦大半', `album 不对：${vip.album}`)
    assert(typeof mv.albumId === 'string' && /^\d+$/.test(mv.albumId), `albumId 非法：${mv.albumId}`)
    assert(Array.isArray(mv.singers) && mv.singers[0]?.name === '陈粒', 'meta.singers 缺失')
    const types = mv.qualityInfo.map((q) => q.type)
    assert(types.includes('Standard') && types.includes('HQ') && types.includes('SQ'), `小半 qualityInfo 档位不全：${types.join(',')}`)
    assert(mv.qualityInfo.every((q) => q.bytes > 0 && typeof q.bytes === 'number'), 'qualityInfo.bytes 非法')
    assert(typeof vip.pic === 'string' && vip.pic.startsWith('https://') && vip.pic.includes('~tplv-'), `pic 未带模板后缀：${vip.pic}`)

    // 封面必须能访问（拼接错了会 400）
    const cover = await fetch(vip.pic, { method: 'HEAD', signal: AbortSignal.timeout(10000) })
    assert(cover.status === 200, `封面不可访问：${cover.status}`)

    const r2 = await search({ keyword: '陈粒 怪不得', page: 1, pageSize: 8 })
    const free = r2.items.find((s) => s.name === '怪不得' && s.singer.includes('陈粒'))
    assert(free, '未搜到 怪不得')
    assert(free.meta.access?.paidOnly !== true, '免费曲不应标 paidOnly')
    assert(free.meta.access?.trial === undefined, '免费曲不应带 trial')
    assert(free.meta.qualityInfo.some((q) => q.type === 'SQ'), '免费曲应保留 SQ 档（有 lossless bit_rates）')

    const r3 = await search({ keyword: '晴天 鋼琴版', page: 1, pageSize: 8 })
    const piano = r3.items.find((s) => /鋼琴|钢琴/.test(s.name))
    assert(piano && piano.meta.version?.kind === 'instrumental', `鋼琴版 应识别为 instrumental：${JSON.stringify(piano?.meta.version)}`)
    const plain = r1.items.find((s) => s.name === '小半')
    assert(typeof plain.meta.genre === 'string' && plain.meta.genre.length > 0, `genre 缺失：${plain.meta.genre}`)

    const daily = await commands.get('getRecommendDaily')({ page: 1, pageSize: 8 })
    const withLang = daily.items.find((s) => typeof s.meta.language === 'string' && s.meta.language.length > 0)
    assert(withLang, '推荐歌曲里应有带 meta.language 的条目')

    return `vipTrial=${vip.meta.access.trial.startMs}~${vip.meta.access.trial.endMs} tiers=${types.join('+')} genre=${plain.meta.genre} lang=${withLang.meta.language}`
}
