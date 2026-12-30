import { load, assert } from './harness.mjs'

export const name = 'search'

export async function run() {
    const commands = await load()
    const search = commands.get('search')
    assert(typeof search === 'function', '未注册 search')

    const p1 = await search({ keyword: '晴天 周杰伦', page: 1, pageSize: 20 })
    assert(Array.isArray(p1.items) && p1.items.length > 0, '第 1 页为空')
    assert(p1.items.length <= 20, `第 1 页超过 pageSize：${p1.items.length}`)
    assert(typeof p1.isEnd === 'boolean', 'isEnd 不是布尔值')
    assert(p1.isEnd === false, '第 1 页不应是最后一页')

    const ids = new Set()
    p1.items.forEach((song, i) => {
        assert(typeof song.pluginSongId === 'string' && /^\d+$/.test(song.pluginSongId), `items[${i}].pluginSongId 非法：${song.pluginSongId}`)
        assert(!ids.has(song.pluginSongId), `items[${i}] 重复：${song.pluginSongId}`)
        ids.add(song.pluginSongId)
        assert(typeof song.name === 'string' && song.name.length > 0, `items[${i}].name 为空`)
        assert(typeof song.singer === 'string' && song.singer.length > 0, `items[${i}].singer 为空`)
        assert(typeof song.album === 'string', `items[${i}].album 不是字符串`)
        assert(typeof song.duration === 'number' && song.duration > 0 && song.duration < 3600, `items[${i}].duration 非法（应为秒）：${song.duration}`)
        assert(song.pluginId === undefined, `items[${i}] 不应带 pluginId`)
        assert(song.meta && typeof song.meta === 'object', `items[${i}] 缺少 meta`)
        assert(Array.isArray(song.meta.qualityInfo) && song.meta.qualityInfo.length > 0, `items[${i}] 缺少 qualityInfo`)
        assert(typeof song.meta.plugin?.['soda-music']?.trackId === 'string', `items[${i}] 缺少 meta.plugin['soda-music'].trackId`)
    })

    const withSq = p1.items.find((s) => s.meta.qualityInfo.some((q) => q.type === 'SQ'))
    assert(withSq, '搜索结果没有任何 SQ 档条目（lossless bit_rates 未映射）')
    assert(withSq.meta.qualityInfo.every((q) => q.bytes > 0), 'qualityInfo.bytes 必须为正数')

    const p2 = await search({ keyword: '晴天 周杰伦', page: 2, pageSize: 20 })
    assert(Array.isArray(p2.items) && p2.items.length > 0, '第 2 页为空')
    for (const song of p2.items) {
        assert(!ids.has(song.pluginSongId), `第 2 页与第 1 页重复：${song.pluginSongId}`)
    }
    assert(typeof p2.isEnd === 'boolean', '第 2 页 isEnd 不是布尔值')

    const small = await search({ keyword: '陈粒', page: 1, pageSize: 5 })
    assert(small.items.length <= 5 && small.items.length > 0, `pageSize=5 返回 ${small.items.length} 条`)

    const empty = await search({ keyword: '   ' })
    assert(Array.isArray(empty.items) && empty.items.length === 0 && empty.isEnd === true, '空关键词应返回空页')

    return `p1=${p1.items.length} p2=${p2.items.length} sqSong=${withSq.name}`
}
