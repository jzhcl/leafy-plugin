import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

export async function run(cookie) {
    const commands = await load(cookie)
    const res = await commands.get('getSongLyric')({ meta: { id: '167882' } })
    assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
    assert(res.lyric.includes('[00:'), 'lyric 不是 LRC 文本')
    if (res.tlyric) assert(typeof res.tlyric === 'string', 'tlyric 不是字符串')
    return `lyric=${res.lyric.length}字符 tlyric=${res.tlyric ? '有' : '无'}`
}
