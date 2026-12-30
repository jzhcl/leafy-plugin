import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

export async function run(credential) {
    const commands = await load(credential)
    const found = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 1 })
    const song = found.items?.[0]
    assert(song?.pluginSongId, '搜索无结果，无法取歌词')

    const res = await commands.get('getSongLyric')({ song })
    assert(res && typeof res === 'object', 'getSongLyric 未返回歌词对象')
    assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
    assert(res.lyric.includes('[00:'), 'lyric 不是 LRC 文本')
    assert(!('success' in res), '成功结果不应带 success 字段')

    assert(Array.isArray(res.klyric) && res.klyric.length > 0, 'klyric 缺失（KRC 逐字歌词没解析）')
    const line = res.klyric[0]
    assert(typeof line.start === 'number' && line.start >= 0, 'klyric 行 start 无效')
    assert(typeof line.duration === 'number' && line.duration > 0, 'klyric 行 duration 无效')
    assert(Array.isArray(line.words) && line.words.length > 0, 'klyric 行 words 为空')
    const word = line.words[0]
    assert(typeof word.word === 'string' && word.word.length > 0, '逐字 word 文本为空')
    assert(typeof word.start === 'number' && word.start >= line.start, '逐字 start 应换算成绝对时间（>= 行 start）')
    assert(word.start >= 0, '逐字 start 无效')

    for (const badArgs of [{}, { song: {} }]) {
        let err = null
        try {
            await commands.get('getSongLyric')(badArgs)
        } catch (e) {
            err = e
        }
        assert(err?.code === 'bad-request', `缺 song.pluginSongId 应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `lyric=${res.lyric.length}字符 klyric=${res.klyric.length}行/${res.klyric[0].words.length}字 首字="${word.word}"`
}
