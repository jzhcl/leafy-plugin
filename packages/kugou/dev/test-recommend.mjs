import { load, assert } from './harness.mjs'

export const name = 'recommend'

const songShape = (song, label) => {
    assert(typeof song?.pluginSongId === 'string' && song.pluginSongId.length > 0, `${label}: pluginSongId 缺失`)
    assert(typeof song.name === 'string' && song.name.length > 0, `${label}: name 为空`)
    assert(typeof song.singer === 'string' && song.singer.length > 0, `${label}: singer 不是字符串`)
    assert(typeof song.duration === 'number' && song.duration >= 0, `${label}: duration 无效`)
    assert(song.pluginId === undefined, `${label}: 不应带 pluginId`)
    assert(Array.isArray(song.meta?.qualityInfo), `${label}: meta.qualityInfo 不是数组`)
    assert(song.meta?.plugin?.['kugou-music']?.hash, `${label}: meta.plugin[kugou-music].hash 缺失`)
}

export async function run(credential) {
    const commands = await load(credential)

    const d1 = await commands.get('getRecommendDaily')({ page: 1, pageSize: 8 })
    assert(d1.items.length === 8 && typeof d1.isEnd === 'boolean', `daily 首页应 8 首，实际 ${d1.items.length}`)
    d1.items.forEach((s, i) => songShape(s, `daily[${i}]`))
    const withReason = d1.items.filter((s) => typeof s.reason === 'string' && s.reason.trim().length > 0)
    assert(withReason.length >= 3, `每日推荐应映射推荐理由 reason，实际仅 ${withReason.length}/${d1.items.length} 条`)
    for (const s of d1.items) {
        if (s.reason !== undefined) {
            assert(typeof s.reason === 'string' && s.reason.trim().length > 0, `reason 非法：${JSON.stringify(s.reason)}`)
        }
    }
    const d2 = await commands.get('getRecommendDaily')({ page: 2, pageSize: 8 })
    assert(d2.items.length === 8, `daily 第二页应 8 首，实际 ${d2.items.length}`)
    assert(!d2.items.some((a) => d1.items.some((b) => b.pluginSongId === a.pluginSongId)), 'daily 两页出现重复歌曲')
    const dSmall = await commands.get('getRecommendDaily')({ page: 1, pageSize: 3 })
    assert(
        dSmall.items.length === 3 && dSmall.items.every((s, i) => s.pluginSongId === d1.items[i].pluginSongId),
        'daily 不同 pageSize 应切出同一快照的前缀',
    )
    const dEnd = await commands.get('getRecommendDaily')({ page: 10, pageSize: 8 })
    assert(dEnd.items.length === 0 && dEnd.isEnd === true, 'daily 越界页应空且 isEnd=true')

    const p1 = await commands.get('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    assert(p1.items.length > 0 && typeof p1.isEnd === 'boolean', `推荐歌单首页为空：${p1.items.length}`)
    for (const it of p1.items) {
        assert(typeof it.pluginPlaylistId === 'string' && it.pluginPlaylistId.length > 0, 'pluginPlaylistId 缺失')
        assert(typeof it.name === 'string' && it.name.length > 0, '推荐歌单 name 为空')
        if (it.pic !== undefined) assert(/^https:\/\//.test(it.pic) && !/\{size\}/.test(it.pic), `pic 非法：${it.pic}`)
        if (it.tags !== undefined) assert(Array.isArray(it.tags) && it.tags.every((t) => typeof t === 'string'), 'tags 非字符串数组')
    }
    const p2 = await commands.get('getRecommendPlaylists')({ page: 2, pageSize: 6 })
    assert(Array.isArray(p2.items), '推荐歌单第二页不是数组')

    const firstPlaylist = p1.items[0]
    const detail = await commands.get('getRecommendPlaylistDetail')({ playlist: firstPlaylist })
    assert(detail.pluginPlaylistId === firstPlaylist.pluginPlaylistId, '歌单详情 id 不一致')
    assert(typeof detail.name === 'string' && detail.name.length > 0, '歌单详情 name 为空')
    if (firstPlaylist.playCount) {
        assert(detail.playCount === firstPlaylist.playCount, `歌单详情 playCount 应从卡片摘要回填：${detail.playCount} vs ${firstPlaylist.playCount}`)
    }
    assert(Array.isArray(detail.songs) && detail.songs.length > 0, '歌单详情 songs 为空')
    detail.songs.slice(0, 5).forEach((s, i) => songShape(s, `playlistDetail.songs[${i}]`))
    assert(detail.songs.slice(0, 10).some((s) => (s.meta?.qualityInfo?.length ?? 0) > 0), '歌单详情曲目缺少 qualityInfo')

    const n1 = await commands.get('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    assert(n1.items.length === 8 && typeof n1.isEnd === 'boolean', `推荐新歌首页应 8 首，实际 ${n1.items.length}`)
    n1.items.forEach((s, i) => songShape(s, `newSongs[${i}]`))
    const n2 = await commands.get('getRecommendNewSongs')({ page: 2, pageSize: 8 })
    assert(n2.items.length === 8, `推荐新歌第二页应 8 首，实际 ${n2.items.length}`)
    assert(!n2.items.some((a) => n1.items.some((b) => b.pluginSongId === a.pluginSongId)), '推荐新歌两页出现重复歌曲')

    const t1 = await commands.get('getTopLists')({ page: 1, pageSize: 6 })
    assert(t1.items.length === 6 && typeof t1.isEnd === 'boolean', `榜单首页应 6 条，实际 ${t1.items.length}`)
    for (const it of t1.items) {
        assert(/^\d+$/.test(it.pluginTopListId ?? ''), `pluginTopListId 非法：${it.pluginTopListId}`)
        assert(typeof it.name === 'string' && it.name.length > 0, '榜单 name 为空')
        assert(typeof it.group === 'string' && it.group.length > 0, '榜单 group 缺失')
        assert(Array.isArray(it.topSongs) && it.topSongs.length > 0 && it.topSongs.length <= 3, `榜单 topSongs 非法：${it.topSongs?.length}`)
        for (const p of it.topSongs) {
            assert(typeof p.pluginSongId === 'string' && p.pluginSongId.length > 0, 'topSongs pluginSongId 缺失')
            assert(typeof p.name === 'string' && p.name.length > 0, 'topSongs name 为空')
        }
    }
    const t2 = await commands.get('getTopLists')({ page: 2, pageSize: 6 })
    assert(t2.items.length === 6, `榜单第二页应 6 条，实际 ${t2.items.length}`)
    assert(!t2.items.some((a) => t1.items.some((b) => a.pluginTopListId === b.pluginTopListId)), '榜单两页出现重复')

    const top = t1.items[0]
    const topDetail = await commands.get('getTopListDetail')({ topList: top })
    assert(topDetail.pluginTopListId === top.pluginTopListId, '榜单详情 id 不一致')
    assert(typeof topDetail.name === 'string' && topDetail.name.length > 0, '榜单详情 name 为空')
    assert(Array.isArray(topDetail.songs) && topDetail.songs.length > 0, '榜单详情 songs 为空')
    topDetail.songs.slice(0, 5).forEach((s, i) => songShape(s, `topDetail.songs[${i}]`))
    assert(topDetail.songs.length >= 50, `榜单详情应拉回多页（实测 500 首量级），实际只有 ${topDetail.songs.length}`)

    for (const [cmd, args] of [
        ['getRecommendPlaylistDetail', {}],
        ['getTopListDetail', {}],
        ['getTopListDetail', { topList: { pluginTopListId: 'abc' } }],
    ]) {
        let err = null
        try {
            await commands.get(cmd)(args)
        } catch (e) {
            err = e
        }
        assert(err?.code === 'bad-request', `${cmd} 缺参应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `daily=${d1.items.length}+${d2.items.length} 歌单=${p1.items.length}/${detail.songs.length}首 新歌=${n1.items.length}+${n2.items.length} 榜单=${t1.items.length} ${top.name} ${topDetail.songs.length}首`
}
