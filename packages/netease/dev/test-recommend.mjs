// 推荐命令探针：真网验证 6 条推荐命令的映射、分页模拟、详情与错误口径。
import { load, assert } from './harness.mjs'

export const name = 'recommend'

const isSongShape = (s) =>
    typeof s?.pluginSongId === 'string' && s.pluginSongId.length > 0 &&
    typeof s.name === 'string' && s.name.length > 0 &&
    typeof s.album === 'string' &&
    typeof s.singer === 'string' && s.singer.length > 0 &&
    typeof s.duration === 'number' && s.duration > 0 &&
    s.meta && typeof s.meta === 'object' &&
    Array.isArray(s.meta.singers) && s.meta.singers.length > 0 &&
    Array.isArray(s.meta.qualityInfo) && s.meta.qualityInfo.length > 0 &&
    s.meta.qualityInfo.every((q) => typeof q.bytes === 'number' && q.bytes > 0)

async function expectBadRequest(promise, label) {
    let err = null
    try {
        await promise
    } catch (e) {
        err = e
    }
    assert(err?.code === 'bad-request', `${label} 应抛 bad-request，实际：${err?.code ?? err}`)
}

export async function run(cookie) {
    const commands = await load(cookie)
    const cmd = (name) => commands.get(name)

    const daily = []
    for (let page = 1; page <= 4; page++) {
        const r = await cmd('getRecommendDaily')({ page, pageSize: 8 })
        assert(Array.isArray(r.items), 'getRecommendDaily.items 不是数组')
        assert(r.items.length <= 8, `getRecommendDaily 单页超过 8 条：${r.items.length}`)
        assert(typeof r.isEnd === 'boolean', 'getRecommendDaily.isEnd 缺失')
        if (page < 4) assert(r.isEnd === false, `每日推荐第 ${page} 页不应到底`)
        if (page === 4) assert(r.isEnd === true, '每日推荐第 4 页应到底')
        daily.push(...r.items)
    }
    assert(daily.length === 30, `每日推荐应 30 首，实际 ${daily.length}`)
    assert(new Set(daily.map((s) => s.pluginSongId)).size === 30, '每日推荐分页出现重复歌曲')
    for (const s of daily) assert(isSongShape(s), `每日推荐歌曲字段不完整：${s?.name}`)
    const reasoned = daily.find((s) => typeof s.reason === 'string' && s.reason)
    assert(Boolean(reasoned), '每日推荐未映射任何 recommendReasons')
    const dailyFar = await cmd('getRecommendDaily')({ page: 99, pageSize: 8 })
    assert(dailyFar.items.length === 0 && dailyFar.isEnd === true, '每日推荐越界页应为空且 isEnd=true')
    await expectBadRequest(cmd('getRecommendDaily')({ page: 0, pageSize: 8 }), '每日推荐 page=0')
    await expectBadRequest(cmd('getRecommendDaily')({ page: 1, pageSize: 0 }), '每日推荐 pageSize=0')

    const pl1 = await cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    const pl2 = await cmd('getRecommendPlaylists')({ page: 2, pageSize: 6 })
    assert(pl1.items.length === 6 && pl1.isEnd === false, `推荐歌单第 1 页异常：${pl1.items.length}/${pl1.isEnd}`)
    assert(pl2.items.length === 6, `推荐歌单第 2 页异常：${pl2.items.length}`)
    assert(pl1.items[0].pluginPlaylistId !== pl2.items[0].pluginPlaylistId, '推荐歌单翻页无变化')
    const pl = pl1.items[0]
    assert(typeof pl.pluginPlaylistId === 'string' && pl.pluginPlaylistId, '歌单 pluginPlaylistId 无效')
    assert(typeof pl.name === 'string' && pl.name, '歌单 name 无效')
    assert(typeof pl.pic === 'string' && pl.pic.startsWith('https://'), `歌单 pic 非 https：${pl.pic}`)
    assert(typeof pl.trackCount === 'number' && pl.trackCount > 0, '歌单 trackCount 无效')
    assert(typeof pl.playCount === 'number' && pl.playCount > 0, '歌单 playCount 无效')

    const plDetail = await cmd('getRecommendPlaylistDetail')({ playlist: pl })
    assert(plDetail.pluginPlaylistId === pl.pluginPlaylistId, '歌单详情主键不一致')
    assert(typeof plDetail.name === 'string' && plDetail.name, '歌单详情 name 缺失')
    assert(typeof plDetail.pic === 'string' && plDetail.pic.startsWith('https://'), '歌单详情 pic 无效')
    assert(typeof plDetail.creator === 'string' && plDetail.creator, '歌单详情 creator 缺失')
    assert(typeof plDetail.creatorAvatar === 'string' && plDetail.creatorAvatar.startsWith('https://'), '歌单详情 creatorAvatar 无效')
    assert(Array.isArray(plDetail.tags) && plDetail.tags.length > 0, '歌单详情 tags 缺失')
    assert(Array.isArray(plDetail.songs) && plDetail.songs.length > 0, '歌单详情 songs 为空')
    assert(plDetail.songs.every(isSongShape), '歌单详情含字段不完整的歌曲')
    await expectBadRequest(cmd('getRecommendPlaylistDetail')({}), '歌单详情缺 playlist')
    await expectBadRequest(cmd('getRecommendPlaylistDetail')({ playlist: { name: 'x' } }), '歌单详情缺 pluginPlaylistId')

    const ns1 = await cmd('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    const ns2 = await cmd('getRecommendNewSongs')({ page: 2, pageSize: 8 })
    assert(ns1.items.length === 8 && ns1.isEnd === false, `推荐新歌第 1 页异常：${ns1.items.length}/${ns1.isEnd}`)
    assert(ns2.items.length === 8, `推荐新歌第 2 页异常：${ns2.items.length}`)
    assert(ns1.items[0].pluginSongId !== ns2.items[0].pluginSongId, '推荐新歌翻页无变化')
    for (const s of ns1.items) assert(isSongShape(s), `推荐新歌歌曲字段不完整：${s?.name}`)
    const firstNew = ns1.items[0]
    assert(typeof firstNew.pic === 'string' && firstNew.pic.startsWith('http'), '推荐新歌 pic 缺失')
    assert(firstNew.meta.releaseDate === undefined || /^\d{4}-\d{2}-\d{2}$/.test(firstNew.meta.releaseDate), '推荐新歌 releaseDate 格式异常')
    assert(typeof firstNew.meta.albumId === 'string' && firstNew.meta.albumId.length > 0, '推荐新歌 albumId 缺失')
    const nsFar = await cmd('getRecommendNewSongs')({ page: 99, pageSize: 8 })
    assert(nsFar.items.length === 0 && nsFar.isEnd === true, '推荐新歌越界页应为空且 isEnd=true')

    const tl1 = await cmd('getTopLists')({ page: 1, pageSize: 6 })
    const tl2 = await cmd('getTopLists')({ page: 2, pageSize: 6 })
    assert(tl1.items.length === 6 && tl1.isEnd === false, `排行榜第 1 页异常：${tl1.items.length}/${tl1.isEnd}`)
    assert(tl2.items.length === 6, `排行榜第 2 页异常：${tl2.items.length}`)
    assert(tl1.items[0].pluginTopListId !== tl2.items[0].pluginTopListId, '排行榜翻页无变化')
    const tl = tl1.items[0]
    assert(typeof tl.pluginTopListId === 'string' && tl.pluginTopListId, '榜单 pluginTopListId 无效')
    assert(typeof tl.name === 'string' && tl.name, '榜单 name 无效')
    assert(typeof tl.pic === 'string' && tl.pic.startsWith('https://'), '榜单 pic 无效')
    assert(typeof tl.trackCount === 'number' && tl.trackCount > 0, '榜单 trackCount 无效')
    assert(tl1.items.some((t) => typeof t.updateFrequency === 'string' && t.updateFrequency), '榜单未映射 updateFrequency')
    for (const t of tl1.items) {
        assert(Array.isArray(t.topSongs) && t.topSongs.length > 0 && t.topSongs.length <= 3, `榜单 ${t.name} 未返回 1~3 首 topSongs 预览`)
        const p = t.topSongs[0]
        assert(typeof p.pluginSongId === 'string' && p.pluginSongId, `榜单 ${t.name} topSongs[0] 缺 pluginSongId`)
        assert(typeof p.name === 'string' && p.name, `榜单 ${t.name} topSongs[0] 缺 name`)
        assert(typeof p.singer === 'string' && p.singer, `榜单 ${t.name} topSongs[0] 缺 singer`)
        assert(typeof p.pic === 'string' && p.pic.startsWith('https://'), `榜单 ${t.name} topSongs[0] pic 非 https：${p.pic}`)
    }

    const tlDetail = await cmd('getTopListDetail')({ topList: tl })
    assert(tlDetail.pluginTopListId === tl.pluginTopListId, '榜单详情主键不一致')
    assert(typeof tlDetail.name === 'string' && tlDetail.name, '榜单详情 name 缺失')
    assert(Array.isArray(tlDetail.songs) && tlDetail.songs.length > 0, '榜单详情 songs 为空')
    assert(tlDetail.songs.every(isSongShape), '榜单详情含字段不完整的歌曲')
    if (tl.updateFrequency) {
        assert(tlDetail.updateFrequency === tl.updateFrequency, '榜单详情未从摘要带回 updateFrequency')
    }
    await expectBadRequest(cmd('getTopListDetail')({}), '榜单详情缺 topList')
    await expectBadRequest(cmd('getTopListDetail')({ topList: { name: 'x' } }), '榜单详情缺 pluginTopListId')

    return `daily=${daily.length}首(有理由${daily.filter((s) => s.reason).length}) playlists=${pl1.items.length}/${pl2.items.length} 歌单详情${plDetail.songs.length}首 newsongs=${ns1.items.length}/${ns2.items.length} toplists=${tl1.items.length}/${tl2.items.length} 榜单详情${tlDetail.songs.length}首`
}
