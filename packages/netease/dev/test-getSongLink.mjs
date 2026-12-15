import { call } from '../ncm.ts'
import { LEVEL_TO_QUALITY } from '../mapper.ts'
import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

/** 固定用一首有版权的歌；匿名拿到试听片段也是合法结果（isTrial=true），断言按响应为准 */
const SONG_ID = '167882'
const QUALITIES = ['Standard', 'HQ', 'SQ', 'Hi-Res', 'Master']

export async function run(cookie) {
    const commands = await load(cookie)

    // 底层真网硬断言：song_url_v1 必须返回 code 200（xeapi 公钥初始化是否生效就看这里）
    const res = await call('song_url_v1', { id: SONG_ID, level: 'standard' })
    assert(res?.status === 200 && res.body?.code === 200, `song_url_v1 失败：${JSON.stringify(res?.body).slice(0, 120)}`)
    assert(Array.isArray(res.body.data), 'data 不是数组')
    const direct = res.body.data?.[0]
    assert(typeof direct?.url === 'string' && direct.url.length > 0, '直连未返回 url')

    // 命令层与直连同进退；不比字符串相等（CDN 节点 + 时效 token 每次不同）
    const actual = await commands.get('getSongLink')({ song: { pluginSongId: SONG_ID }, quality: 'Standard' })
    assert(actual && typeof actual === 'object', 'getSongLink 未返回 SongLink 对象')
    assert(typeof actual.url === 'string' && actual.url.length > 0, 'url 为空')
    assert(typeof actual.isTrial === 'boolean', 'isTrial 不是布尔值')
    assert(actual.isTrial === (direct.freeTrialInfo != null), 'isTrial 与直连 freeTrialInfo 不一致')
    if (actual.isTrial) {
        assert(
            actual.trial && Number.isFinite(actual.trial.startMs) && Number.isFinite(actual.trial.endMs),
            '试听缺少 trial 区间',
        )
        assert(actual.trial.endMs > actual.trial.startMs, 'trial 区间无效')
    }
    assert(
        actual.quality === LEVEL_TO_QUALITY[direct.level],
        `quality 未按实际 level 回填：${actual.quality} vs ${direct.level}`,
    )
    assert(actual.expiresIn === direct.expi, `expiresIn 与 expi 不一致：${actual.expiresIn} vs ${direct.expi}`)

    // URL 前缀带 1 秒粒度的签发时间戳，跨秒调用会变；md5 文件名才是稳定判据
    const fileName = (u) => new URL(u).pathname.split('/').pop()
    assert(fileName(actual.url) === fileName(direct.url), '命令与直连拿到的是不同文件')

    // 缺 song / pluginSongId → 抛 bad-request（不发请求）
    for (const badArgs of [{}, { quality: 'Standard' }, { song: {}, quality: 'Standard' }]) {
        let err = null
        try { await commands.get('getSongLink')(badArgs) } catch (e) { err = e }
        assert(err?.code === 'bad-request', `缺 song.pluginSongId 应抛 bad-request，实际：${err?.code ?? err}`)
    }

    // 未知档位回退 standard 请求，但 quality 仍须来自响应实际 level
    const fallback = await commands.get('getSongLink')({ song: { pluginSongId: SONG_ID }, quality: 'Unknown' })
    assert(QUALITIES.includes(fallback.quality), `回退后的 quality 非法：${fallback.quality}`)

    return `quality=${actual.quality} isTrial=${actual.isTrial}${actual.isTrial ? ` trial=${actual.trial.startMs}~${actual.trial.endMs}ms` : ''} expiresIn=${actual.expiresIn} url=有`
}
