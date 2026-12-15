import { call } from '../ncm.ts'
import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

const SONG_ID = '167882'

export async function run(cookie) {
    const commands = await load(cookie)

    // 直连 /lyric/new 作基准：命令层必须拿到同样的 lrc，且从中解析出逐字
    const direct = await call('lyric_new', { id: SONG_ID })
    const expected = direct?.body?.lrc?.lyric
    assert(typeof expected === 'string' && expected.includes('[00:'), '基准歌词无效')

    const res = await commands.get('getSongLyric')({ song: { pluginSongId: SONG_ID } })
    assert(res && typeof res === 'object', 'getSongLyric 未返回歌词对象')
    assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
    assert(res.lyric.includes('[00:'), 'lyric 不是 LRC 文本')
    assert(res.lyric === expected, '命令结果与直连歌词不一致')
    if (res.tlyric) assert(typeof res.tlyric === 'string', 'tlyric 不是字符串')
    assert(!('success' in res), '成功结果不应再带 success 字段')

    // 逐字歌词：yrc 必须解析成 KrcLine[]，而不是把原始文本塞进 klyric
    assert(Array.isArray(res.klyric) && res.klyric.length > 0, 'klyric 缺失（逐字歌词没解析）')
    const line = res.klyric[0]
    assert(typeof line.start === 'number' && line.start >= 0, 'klyric 行 start 无效')
    assert(typeof line.duration === 'number' && line.duration > 0, 'klyric 行 duration 无效')
    assert(Array.isArray(line.words) && line.words.length > 0, 'klyric 行 words 为空')
    const word = line.words[0]
    assert(typeof word.word === 'string' && word.word.length > 0, '逐字 word 文本为空')
    assert(typeof word.start === 'number' && word.start >= 0, '逐字 word start 无效')

    // 缺 song / pluginSongId → 抛 bad-request
    for (const badArgs of [{}, { song: {} }]) {
        let err = null
        try { await commands.get('getSongLyric')(badArgs) } catch (e) { err = e }
        assert(err?.code === 'bad-request', `缺 song.pluginSongId 应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `lyric=${res.lyric.length}字符 klyric=${res.klyric.length}行/${res.klyric[0].words.length}字 首字="${word.word}"`
}
