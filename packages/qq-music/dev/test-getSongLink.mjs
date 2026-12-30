import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

const QUALITIES = ['Standard', 'HQ', 'SQ', 'Hi-Res']
const ERROR_CODES = ['login-required', 'vip-required', 'unavailable', 'network', 'bad-request']

export async function run(credential) {
    const commands = await load(credential)
    const found = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 3 })
    const song = found.items?.[0]
    assert(song?.pluginSongId, '搜索无结果，无法取链')

    let link = null
    let err = null
    try {
        link = await commands.get('getSongLink')({ song, quality: 'Standard' })
    } catch (e) {
        err = e
    }

    if (err) {
        // 拿不到链接必须是契约错误（带 code），不能再静默返回 null
        assert(
            typeof err.code === 'string' && ERROR_CODES.includes(err.code),
            `非契约错误：${err.code ?? err}`,
        )
        assert(typeof err.message === 'string' && err.message.length > 0, '错误缺少用户提示文案')
    } else {
        assert(link && typeof link === 'object', 'getSongLink 未返回 SongLink 对象')
        assert(typeof link.url === 'string' && /^https?:\/\//.test(link.url), 'url 非法')
        assert(typeof link.isTrial === 'boolean', 'isTrial 不是布尔值')
        assert(QUALITIES.includes(link.quality), `quality 非法：${link.quality}`)
        if (link.isTrial) {
            assert(link.trial && Number.isFinite(link.trial.startMs) && Number.isFinite(link.trial.endMs), '试听缺少 trial 区间')
            assert(link.trial.endMs > link.trial.startMs, 'trial 区间无效')
            assert(
                link.trial.startMs === 0 && link.trial.endMs === 60_000,
                `trial 区间应为曲首 60s（0~60000ms），实际：${link.trial.startMs}~${link.trial.endMs}`,
            )
        }
    }

    for (const badArgs of [{}, { quality: 'Standard' }, { song: {}, quality: 'Standard' }]) {
        let bad = null
        try { await commands.get('getSongLink')(badArgs) } catch (e) { bad = e }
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

    return err
        ? `throw(code=${err.code}) ${err.message}`
        : `quality=${link.quality} isTrial=${link.isTrial}${link.trial ? ` trial=${link.trial.startMs}~${link.trial.endMs}ms` : ''} url=有`
}
