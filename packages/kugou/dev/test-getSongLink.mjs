import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

const QUALITIES = ['Standard', 'HQ', 'SQ', 'Hi-Res']
const ERROR_CODES = ['login-required', 'vip-required', 'unavailable', 'network', 'bad-request']

export async function run(credential) {
    const commands = await load(credential)
    const found = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 3 })
    const song = found.items?.[0]
    assert(song?.pluginSongId, '搜索无结果，无法取链')

    const checkLink = (link, label) => {
        assert(link && typeof link === 'object', `${label}: 未返回 SongLink 对象`)
        assert(typeof link.url === 'string' && /^https?:\/\//.test(link.url), `${label}: url 非法：${link.url}`)
        assert(typeof link.isTrial === 'boolean', `${label}: isTrial 不是布尔值`)
        assert(QUALITIES.includes(link.quality), `${label}: quality 非法：${link.quality}`)
        if (link.isTrial) {
            assert(link.trial && Number.isFinite(link.trial.startMs) && Number.isFinite(link.trial.endMs), `${label}: 试听缺少 trial 区间`)
            assert(link.trial.endMs > link.trial.startMs, `${label}: trial 区间无效`)
            // 试听文件是原曲 [0, end_ms] 的前缀（从 0 开始），start_ms 是高潮起点元数据不能当片段起点
            assert(link.trial.startMs === 0, `${label}: 试听应从头播放，trial.startMs 必须为 0（实际 ${link.trial.startMs}）`)
        }
    }

    let link = null
    let err = null
    try {
        link = await commands.get('getSongLink')({ song, quality: 'Standard' })
    } catch (e) {
        err = e
    }
    if (err) {
        assert(typeof err.code === 'string' && ERROR_CODES.includes(err.code), `非契约错误：${err.code ?? err}`)
        assert(typeof err.message === 'string' && err.message.length > 0, '错误缺少用户提示文案')
    } else {
        checkLink(link, 'Standard')
        if (!credential) {
            assert(link.isTrial === true, '匿名取链应只能拿到试听片段（isTrial=true）')
        }
    }

    let hiLink = null
    let hiErr = null
    try {
        hiLink = await commands.get('getSongLink')({ song, quality: 'Hi-Res' })
    } catch (e) {
        hiErr = e
    }
    if (hiLink) checkLink(hiLink, 'Hi-Res')
    else assert(typeof hiErr?.code === 'string' && ERROR_CODES.includes(hiErr.code), `Hi-Res 非契约错误：${hiErr?.code ?? hiErr}`)

    const probeSearch = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 12 })
    const lowSong = probeSearch.items.find(
        (it) => it.meta?.qualityInfo?.length === 1 && it.meta.qualityInfo[0].type === 'Standard',
    )
    assert(lowSong, '搜索未找到仅 128k 的样本曲（档位实判回归需要）')
    for (const q of ['HQ', 'SQ', 'Hi-Res']) {
        const l = await commands.get('getSongLink')({ song: lowSong, quality: q })
        assert(
            l.isTrial === false && l.quality === 'Standard',
            `低音质曲请求 ${q} 应实报 Standard，实际 quality=${l.quality} isTrial=${l.isTrial}`,
        )
    }

    const hiSearch = await commands.get('search')({ keyword: '起风了 吴青峰', page: 1, pageSize: 8 })
    const hiSong = hiSearch.items.find(
        (it) => !it.meta?.access?.paidOnly && it.meta?.qualityInfo?.some((q) => q.type === 'Hi-Res'),
    )
    if (hiSong) {
        const l = await commands.get('getSongLink')({ song: hiSong, quality: 'Hi-Res' })
        assert(l.isTrial === false && l.quality === 'Hi-Res', `Hi-Res 免费曲应交付 Hi-Res，实际 quality=${l.quality}`)
    }

    for (const badArgs of [{}, { quality: 'Standard' }, { song: {}, quality: 'Standard' }]) {
        let bad = null
        try {
            await commands.get('getSongLink')(badArgs)
        } catch (e) {
            bad = e
        }
        assert(bad?.code === 'bad-request', `缺 song.pluginSongId 应抛 bad-request，实际：${bad?.code ?? bad}`)
    }

    let fallback = null
    let fallbackErr = null
    try {
        fallback = await commands.get('getSongLink')({ song, quality: 'Unknown' })
    } catch (e) {
        fallbackErr = e
    }
    assert(fallback ? QUALITIES.includes(fallback.quality) : Boolean(fallbackErr?.code), '未知档位回退结果非法')

    const describe = (l) =>
        l
            ? `quality=${l.quality} isTrial=${l.isTrial}${l.trial ? ` trial=${l.trial.startMs}~${l.trial.endMs}ms` : ''} url=ok`
            : `throw(code=${err?.code}) ${err?.message}`
    return describe(link ?? err)
}
