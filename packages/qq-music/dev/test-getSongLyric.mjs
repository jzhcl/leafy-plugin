import { load, assert } from './harness.mjs'

export const name = 'getSongLyric'

export async function run(credential) {
    const commands = await load(credential)
    const found = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 1 })
    const song = found.items?.[0]
    assert(song?.pluginSongId, '搜索无结果，无法取歌词')

    const res = await commands.get('getSongLyric')({ song })
    assert(res && typeof res === 'object', 'getSongLyric 未返回歌词对象')
    assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
    assert(res.lyric.includes('[00:'), 'lyric 不是 LRC 文本')
    assert(!('success' in res), '成功结果不应带 success 字段')
    if (res.tlyric !== undefined) assert(typeof res.tlyric === 'string', 'tlyric 不是字符串')
    if (res.rlyric !== undefined) assert(typeof res.rlyric === 'string', 'rlyric 不是字符串')

    // 逐字歌词：必须是解析后的 KrcLine[]，不是原始 QRC 文本
    assert(Array.isArray(res.klyric) && res.klyric.length > 0, 'klyric 缺失（逐字歌词没解析）')
    const line = res.klyric[0]
    assert(typeof line.start === 'number' && line.start >= 0, 'klyric 行 start 无效')
    assert(typeof line.duration === 'number' && line.duration > 0, 'klyric 行 duration 无效')
    assert(Array.isArray(line.words) && line.words.length > 0, 'klyric 行 words 为空')
    const word = line.words[0]
    assert(typeof word.word === 'string' && word.word.length > 0, '逐字 word 文本为空')
    assert(typeof word.start === 'number' && word.start >= 0, '逐字 word start 无效')

    // 源站翻译用 `[时间戳]//` 标记「该行无翻译」，宿主会把它当译文贴到主歌词上
    const placeholder = await commands.get('getSongLyric')({ song: { pluginSongId: '003tNvXs4Am97i' } })
    assert(typeof placeholder.tlyric === 'string' && placeholder.tlyric.includes('我们慢慢来'), 'Fly Away 真实译文缺失')
    assert(!placeholder.tlyric.includes('//'), 'tlyric 仍含 // 无翻译占位行')

    for (const badArgs of [{}, { song: {} }]) {
        let err = null
        try { await commands.get('getSongLyric')(badArgs) } catch (e) { err = e }
        assert(err?.code === 'bad-request', `缺 song.pluginSongId 应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `lyric=${res.lyric.length}字符 klyric=${res.klyric.length}行/${res.klyric[0].words.length}字 首字="${word.word}"`
}
