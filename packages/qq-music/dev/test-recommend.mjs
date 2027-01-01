import { load, assert } from './harness.mjs'

export const name = 'recommend'

const songOk = (song) => {
    const quality = song?.meta?.qualityInfo
    return (
        typeof song?.pluginSongId === 'string' &&
        song.pluginSongId.length > 0 &&
        typeof song.name === 'string' &&
        song.name.length > 0 &&
        typeof song.singer === 'string' &&
        typeof song.duration === 'number' &&
        song.duration > 0 &&
        song.pluginId === undefined &&
        Array.isArray(quality) &&
        quality.length > 0 &&
        quality.every((q) => typeof q.type === 'string' && typeof q.bytes === 'number' && q.bytes > 0) &&
        Boolean(song.meta?.plugin?.['qq-music']?.mediaMid)
    )
}

export async function run(credential) {
    const commands = await load(credential)

    const d1 = await commands.get('getRecommendDaily')({ page: 1, pageSize: 8 })
    assert(d1.items.length === 8 && typeof d1.isEnd === 'boolean', `daily 首页应 8 首，实际 ${d1.items.length}`)
    assert(d1.items.every(songOk), 'daily 歌曲形状非法（qualityInfo / mediaMid / pluginId）')
    // 推荐理由：雷达 VecSongs[].RadioRecTag.RecReasonTemplate（带 {br} 占位）→ RecommendSongItem.reason（单行）
    const dailyReason = d1.items.filter((s) => typeof s.reason === 'string' && s.reason.trim().length > 0)
    assert(dailyReason.length >= 3, `每日推荐应映射推荐理由 reason，实际仅 ${dailyReason.length}/${d1.items.length} 条`)
    assert(dailyReason.every((s) => !/\{br\}/i.test(s.reason)), `reason 不应残留 {br} 占位：${dailyReason.find((s) => /\{br\}/i.test(s.reason))?.reason}`)
    const d2 = await commands.get('getRecommendDaily')({ page: 2, pageSize: 8 })
    assert(d2.items.length === 8 && typeof d2.isEnd === 'boolean', `daily 第二页应 8 首，实际 ${d2.items.length}`)
    assert(!d2.items.some((a) => d1.items.some((b) => b.pluginSongId === a.pluginSongId)), 'daily 两页出现重复歌曲')
    const dSmall = await commands.get('getRecommendDaily')({ page: 1, pageSize: 3 })
    assert(
        dSmall.items.length === 3 && dSmall.items.every((s, i) => s.pluginSongId === d1.items[i].pluginSongId),
        'daily 不同 pageSize 应切出同一快照的前缀',
    )

    const p1 = await commands.get('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    assert(p1.items.length === 6 && typeof p1.isEnd === 'boolean', `推荐歌单首页应 6 张，实际 ${p1.items.length}`)
    for (const it of p1.items) {
        assert(/^\d+$/.test(it.pluginPlaylistId ?? ''), `pluginPlaylistId 非法：${it.pluginPlaylistId}`)
        assert(typeof it.name === 'string' && it.name.length > 0, '推荐歌单 name 为空')
        if (it.pic !== undefined) assert(/^https?:\/\//.test(it.pic), `pic 非法：${it.pic}`)
        if (it.description !== undefined) assert(!/<\/?[a-z][^>]*>/i.test(it.description), '推荐歌单 description 应已去 HTML')
        if (it.creator !== undefined) assert(typeof it.creator === 'string', 'creator 不是字符串')
        if (it.trackCount !== undefined) assert(Number.isFinite(it.trackCount) && it.trackCount >= 0, 'trackCount 非法')
    }
    const p2 = await commands.get('getRecommendPlaylists')({ page: 2, pageSize: 6 })
    assert(p2.items.length > 0, '推荐歌单第二页为空')
    assert(
        !p2.items.some((a) => p1.items.some((b) => a.pluginPlaylistId === b.pluginPlaylistId)),
        '推荐歌单第二页与第一页重复',
    )

    const n1 = await commands.get('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    assert(n1.items.length === 8 && n1.items.every(songOk), `推荐新歌首页应 8 首且形状合法，实际 ${n1.items.length}`)
    const n2 = await commands.get('getRecommendNewSongs')({ page: 2, pageSize: 8 })
    assert(n2.items.length === 8, `推荐新歌第二页应 8 首，实际 ${n2.items.length}`)
    assert(!n2.items.some((a) => n1.items.some((b) => a.pluginSongId === b.pluginSongId)), '推荐新歌两页重复')

    const t1 = await commands.get('getTopLists')({ page: 1, pageSize: 6 })
    assert(t1.items.length === 6 && typeof t1.isEnd === 'boolean', `排行榜首页应 6 张，实际 ${t1.items.length}`)
    for (const it of t1.items) {
        assert(/^\d+$/.test(it.pluginTopListId ?? ''), `pluginTopListId 非法：${it.pluginTopListId}`)
        assert(typeof it.name === 'string' && it.name.length > 0, '榜单 name 为空')
        assert(typeof it.group === 'string' && it.group.length > 0, '榜单缺少 group 分组名')
        assert(typeof it.updateFrequency === 'string' && it.updateFrequency.length > 0, `榜单缺少 updateFrequency（updateTips）：${it.updateFrequency}`)
        if (it.description !== undefined) {
            assert(!/<\/?[a-z][^>]*>/i.test(it.description), `榜单 description 应已去 HTML：${it.description.slice(0, 60)}`)
        }
        assert(Array.isArray(it.topSongs) && it.topSongs.length > 0, '榜单缺少 topSongs 预览')
        assert(
            it.topSongs.every(
                (s) => /^\d+$/.test(s.pluginSongId ?? '') && typeof s.name === 'string' && s.name.length > 0 &&
                    (s.pic === undefined || /^https:\/\//.test(s.pic)),
            ),
            `topSongs 形状非法：${JSON.stringify(it.topSongs?.[0])}`,
        )
    }
    const t2 = await commands.get('getTopLists')({ page: 2, pageSize: 6 })
    assert(t2.items.length > 0, '排行榜第二页为空')
    assert(!t2.items.some((a) => t1.items.some((b) => a.pluginTopListId === b.pluginTopListId)), '排行榜第二页重复')

    const topSummary = t1.items.find((x) => (x.trackCount ?? 0) > 0 && (x.trackCount ?? 0) <= 100) ?? t1.items[0]
    const td = await commands.get('getTopListDetail')({ topList: topSummary })
    assert(td.pluginTopListId === topSummary.pluginTopListId && td.name === topSummary.name, '榜单详情摘要与入参不一致')
    assert(td.group === topSummary.group, `榜单详情 group 应透传：${td.group} vs ${topSummary.group}`)
    assert(
        td.updateFrequency === topSummary.updateFrequency,
        `榜单详情 updateFrequency 应从摘要透传：${td.updateFrequency} vs ${topSummary.updateFrequency}`,
    )
    assert(Array.isArray(td.songs) && td.songs.length > 0 && td.songs.every(songOk), '榜单详情曲目形状非法')
    assert(
        typeof td.description === 'string' && td.description.length > 0 && !/<\/?[a-z][^>]*>/i.test(td.description),
        `榜单详情 description 应去 HTML 且非空：${String(td.description).slice(0, 60)}`,
    )
    if (topSummary.trackCount) {
        assert(td.songs.length >= Math.min(topSummary.trackCount, 10), `榜单详情曲目过少：${td.songs.length}`)
    }

    const plSummary = p1.items[0]
    const pd = await commands.get('getRecommendPlaylistDetail')({ playlist: plSummary })
    assert(pd.pluginPlaylistId === plSummary.pluginPlaylistId && pd.name === plSummary.name, '歌单详情摘要与入参不一致')
    // 源站大歌单可能夹杂已下架曲目（file 各档尺寸为 0 → qualityInfo 为空），保留主体字段严格校验并限制无音源比例
    const detailSongOk = (song) =>
        typeof song?.pluginSongId === 'string' && song.pluginSongId.length > 0 &&
        typeof song.name === 'string' && song.name.length > 0 &&
        typeof song.singer === 'string' && typeof song.duration === 'number' && song.duration > 0 &&
        song.pluginId === undefined && Array.isArray(song.meta?.qualityInfo) &&
        Boolean(song.meta?.plugin?.['qq-music']?.mediaMid)
    assert(Array.isArray(pd.songs) && pd.songs.length > 0 && pd.songs.every(detailSongOk), '歌单详情曲目形状非法')
    const noAudio = pd.songs.filter((s) => !songOk(s))
    assert(noAudio.length <= Math.max(3, Math.floor(pd.songs.length * 0.05)),
        `歌单详情无音源曲目过多：${noAudio.length}/${pd.songs.length}`)
    if (pd.description !== undefined) assert(!/<\/?[a-z][^>]*>/i.test(pd.description), '歌单详情 description 应已去 HTML')
    if (plSummary.creator) assert(pd.creator === plSummary.creator, `歌单创建者应从摘要回填：${pd.creator} vs ${plSummary.creator}`)
    if (plSummary.tags?.length) assert(JSON.stringify(pd.tags) === JSON.stringify(plSummary.tags), '歌单标签应从摘要回填')
    if (pd.trackCount && pd.trackCount > 300) {
        assert(pd.songs.length >= pd.trackCount - 5, `歌单详情应拉全量：songs=${pd.songs.length} / trackCount=${pd.trackCount}`)
    }

    const badCases = [
        ['getRecommendDaily', { page: 0 }],
        ['getRecommendPlaylists', { pageSize: 0 }],
        ['getRecommendNewSongs', { page: -1 }],
        ['getTopLists', { pageSize: 1.5 }],
        ['getRecommendPlaylistDetail', {}],
        ['getTopListDetail', {}],
        ['getRecommendPlaylistDetail', { playlist: { pluginPlaylistId: 'abc' } }],
        ['getTopListDetail', { topList: { pluginTopListId: 'x' } }],
    ]
    for (const [action, badArgs] of badCases) {
        let err = null
        try { await commands.get(action)(badArgs) } catch (e) { err = e }
        assert(err?.code === 'bad-request', `${action} 非法入参应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `daily=${d1.items.length}+${d2.items.length} playlists=${p1.items.length}+${p2.items.length} new=${n1.items.length}+${n2.items.length} tops=${t1.items.length}+${t2.items.length} topDetail=${td.songs.length} playlistDetail=${pd.songs.length}/${pd.trackCount ?? '?'}`
}
