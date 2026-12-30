import { load, assert } from './harness.mjs'

export const name = 'recommend'

function songOk(song, label) {
    assert(typeof song.pluginSongId === 'string' && /^\d+$/.test(song.pluginSongId), `${label}: pluginSongId 非法`)
    assert(typeof song.name === 'string' && song.name.length > 0, `${label}: name 为空`)
    assert(typeof song.singer === 'string', `${label}: singer 不是字符串`)
    assert(typeof song.duration === 'number' && song.duration > 0 && song.duration < 3600, `${label}: duration 非法（应为秒）：${song.duration}`)
    assert(song.meta && typeof song.meta === 'object', `${label}: meta 缺失`)
    assert(Array.isArray(song.meta.qualityInfo), `${label}: meta.qualityInfo 缺失`)
}

export async function run() {
    const commands = await load()

    const daily = await commands.get('getRecommendDaily')({ page: 1, pageSize: 8 })
    assert(Array.isArray(daily.items) && daily.items.length === 8, `每日推荐应有 8 条：${daily.items?.length}`)
    assert(typeof daily.isEnd === 'boolean', '每日推荐 isEnd 不是布尔值')
    daily.items.forEach((s, i) => songOk(s, `daily[${i}]`))
    const dailyIds = new Set(daily.items.map((s) => s.pluginSongId))
    assert(dailyIds.size === daily.items.length, '每日推荐存在重复曲目')
    const daily2 = await commands.get('getRecommendDaily')({ page: 2, pageSize: 8 })
    assert(Array.isArray(daily2.items) && daily2.items.length > 0, '每日推荐第 2 页为空')
    assert(daily2.items.every((s) => !dailyIds.has(s.pluginSongId)), '每日推荐第 2 页与第 1 页重复')

    const playlists = await commands.get('getRecommendPlaylists')({ page: 1, pageSize: 4 })
    assert(Array.isArray(playlists.items) && playlists.items.length === 4, `推荐歌单应有 4 条：${playlists.items?.length}`)
    assert(typeof playlists.isEnd === 'boolean', '推荐歌单 isEnd 不是布尔值')
    playlists.items.forEach((p, i) => {
        assert(typeof p.pluginPlaylistId === 'string' && /^\d+$/.test(p.pluginPlaylistId), `playlist[${i}].pluginPlaylistId 非法`)
        assert(typeof p.name === 'string' && p.name.length > 0, `playlist[${i}].name 为空`)
        if (p.pic) assert(p.pic.startsWith('https://'), `playlist[${i}].pic 非 https`)
        if (p.trackCount !== undefined) assert(p.trackCount > 0, `playlist[${i}].trackCount 非法`)
    })
    assert(playlists.items[0].pic && /^https:\/\//.test(playlists.items[0].pic), '推荐歌单缺少封面')

    const detail = await commands.get('getRecommendPlaylistDetail')({ playlist: playlists.items[0] })
    assert(detail.pluginPlaylistId === playlists.items[0].pluginPlaylistId, '歌单详情 id 不一致')
    assert(typeof detail.name === 'string' && detail.name.length > 0, '歌单详情 name 为空')
    assert(Array.isArray(detail.songs) && detail.songs.length > 0, '歌单详情 songs 为空')
    detail.songs.forEach((s, i) => songOk(s, `detail.songs[${i}]`))
    assert(typeof detail.trackCount === 'number' && detail.trackCount >= detail.songs.length, `trackCount 非法：${detail.trackCount}`)

    const newSongs = await commands.get('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    assert(Array.isArray(newSongs.items) && newSongs.items.length === 8, `推荐新歌应有 8 条：${newSongs.items?.length}`)
    newSongs.items.forEach((s, i) => songOk(s, `newSongs[${i}]`))

    const topLists = await commands.get('getTopLists')({ page: 1, pageSize: 4 })
    assert(Array.isArray(topLists.items) && topLists.items.length === 4, `榜单应有 4 个：${topLists.items?.length}`)
    for (const [i, tl] of topLists.items.entries()) {
        assert(typeof tl.pluginTopListId === 'string' && /^\d+$/.test(tl.pluginTopListId), `topLists[${i}] id 非法`)
        assert(typeof tl.name === 'string' && tl.name.length > 0, `topLists[${i}] name 为空`)
        assert(typeof tl.group === 'string' && tl.group.length > 0, `topLists[${i}] group 为空`)
        assert(typeof tl.updateFrequency === 'string' && tl.updateFrequency.length > 0, `topLists[${i}] updateFrequency 为空`)
        assert(Array.isArray(tl.topSongs) && tl.topSongs.length === 3, `topLists[${i}].topSongs 应为 3 首预览`)
        assert(tl.topSongs.every((p) => typeof p.pluginSongId === 'string' && typeof p.name === 'string'), `topLists[${i}].topSongs 条目非法`)
        assert(tl.pic && tl.pic.startsWith('https://'), `topLists[${i}] 缺少封面`)
    }
    assert(topLists.items.some((t) => t.name === '热歌榜'), '榜单缺少热歌榜')

    const topDetail = await commands.get('getTopListDetail')({ topList: topLists.items[0] })
    assert(topDetail.pluginTopListId === topLists.items[0].pluginTopListId, '榜单详情 id 不一致')
    assert(topDetail.name === topLists.items[0].name, `榜单详情 name 不一致：${topDetail.name}`)
    assert(Array.isArray(topDetail.songs) && topDetail.songs.length >= 50, `热歌榜应有 50 首：${topDetail.songs.length}`)
    topDetail.songs.forEach((s, i) => songOk(s, `topDetail.songs[${i}]`))
    assert(typeof topDetail.group === 'string' && topDetail.group.length > 0, '榜单详情缺少 group')
    assert(typeof topDetail.trackCount === 'number' && topDetail.trackCount > 0, '榜单详情缺少 trackCount')

    let bad = null
    try {
        await commands.get('getTopListDetail')({ topList: { pluginTopListId: '12' } })
    } catch (err) {
        bad = err
    }
    assert(bad && typeof bad.code === 'string', '未知榜单应抛契约错误')

    return `daily=${daily.items.length} playlists=${playlists.items.length}/${detail.songs.length} newSongs=${newSongs.items.length} charts=${topLists.items.length} hot=${topDetail.songs.length}`
}
