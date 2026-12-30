import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

export async function run() {
    const commands = await load()
    const getLyric = commands.get('getSongLyric')

    const res = await getLyric({ song: { pluginSongId: '7079108541549643812' } })
    assert(typeof res.lyric === 'string' && res.lyric.includes('[00:'), `lyric 不是 LRC：${String(res.lyric).slice(0, 60)}`)
    assert(Array.isArray(res.klyric) && res.klyric.length > 0, 'klyric 为空')
    assert(!('success' in res), 'getSongLyric 不应带 success 字段')
    const line = res.klyric[0]
    assert(typeof line.start === 'number' && line.start >= 0 && typeof line.duration === 'number' && line.duration > 0, 'klyric[0] start/duration 非法')
    assert(Array.isArray(line.words) && line.words.length > 0, 'klyric[0].words 为空')
    assert(line.words.every((w) => typeof w.word === 'string' && typeof w.start === 'number'), 'words 字段形状非法')
    assert(line.words[0].start >= line.start, 'words[0].start 应 >= 行 start')
    const lrcLines = res.lyric.split('\n').filter((l) => /^\[\d{2}:\d{2}\.\d{3}\]/.test(l))
    assert(lrcLines.length >= res.klyric.length, `LRC 行数 ${lrcLines.length} 少于 klyric ${res.klyric.length}`)

    let bad = null
    try {
        await getLyric({})
    } catch (err) {
        bad = err
    }
    assert(bad && bad.code === 'bad-request', `缺 song 应抛 bad-request：${bad?.code}`)

    return `lyricLines=${lrcLines.length} klyric=${res.klyric.length} words0=${line.words.length}`
}
