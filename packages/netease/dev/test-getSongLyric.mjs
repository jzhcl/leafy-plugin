import { call } from '../ncm.ts'
import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

const SONG_ID = '167882'

export async function run(cookie) {
    const commands = await load(cookie)

    // 直连一次作为基准：命令层必须拿到同样的歌词，而不是恒空的 { success: false }
    const direct = await call('lyric', { id: SONG_ID })
    const expected = direct?.body?.lrc?.lyric
    assert(typeof expected === 'string' && expected.includes('[00:'), '基准歌词无效')

    const res = await commands.get('getSongLyric')({ pluginSongId: SONG_ID })
    assert(res.success !== false, 'getSongLyric 返回失败（宿主的 pluginSongId 没接上？）')
    assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
    assert(res.lyric.includes('[00:'), 'lyric 不是 LRC 文本')
    assert(res.lyric === expected, '命令结果与直连歌词不一致')
    if (res.tlyric) assert(typeof res.tlyric === 'string', 'tlyric 不是字符串')

    // 缺 pluginSongId → 明确失败，不猜
    const noArg = await commands.get('getSongLyric')({})
    assert(noArg?.success === false, '缺 pluginSongId 时应返回 { success: false }')

    return `lyric=${res.lyric.length}字符 tlyric=${res.tlyric ? '有' : '无'}`
}
