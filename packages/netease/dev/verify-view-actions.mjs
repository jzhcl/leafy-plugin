/** 视图 action 真网探针：曲风发现 / 链接解析 / 全量攒歌 / 跨来源导入 / 失败项重试 / 单向同步水位。 */
import { setup } from '../index.ts'
import { makeCtx, assert } from './harness.mjs'

const { ctx, viewHandlers, pushes, songRows, playlistRows, playlistSongs } = makeCtx()
await setup(ctx)

const view = (action, payload) => {
    const handler = viewHandlers.get(action)
    assert(handler, `未注册 view action ${action}`)
    return handler({ payload })
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitProgress(from, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        const hit = pushes.slice(from).find((p) => p.payload?.phase && p.payload.phase !== 'running')
        if (hit) return hit.payload
        await wait(20)
    }
    throw new Error('等待进度终态超时')
}

const results = []
const run = async (label, fn) => {
    try {
        const detail = await fn()
        results.push({ label, pass: true, detail: detail || '' })
    } catch (err) {
        results.push({ label, pass: false, detail: String(err?.message ?? err) })
    }
}

let songSample = null

await run('ncm:discoverCategories', async () => {
    const c = await view('ncm:discoverCategories')
    assert(c.groups.length > 0 && c.hot.length > 0, '分类为空')
    return `groups=${c.groups.length} hot=${c.hot.length}`
})
await run('ncm:discoverPlaylists', async () => {
    const p = await view('ncm:discoverPlaylists', { cat: '流行', offset: 0, limit: 5 })
    assert(p.playlists.length > 0, '曲风歌单为空')
    return `items=${p.playlists.length}`
})
await run('ncm:searchPlaylists 关键词搜歌单', async () => {
    const p = await view('ncm:searchPlaylists', { keyword: '民谣', offset: 0, limit: 5 })
    assert(p.playlists.length > 0 && p.total > 0, '搜索歌单为空')
    return `items=${p.playlists.length} total=${p.total}`
})
if (process.env.NCM_COOKIE) {
    await run('ncm:playlists 用户三分组', async () => {
        const g = await view('ncm:playlists')
        assert(Array.isArray(g.liked) && Array.isArray(g.created) && Array.isArray(g.collected), '分组结构异常')
        assert(g.liked.some((p) => p.specialType === 5), '未拆出喜欢歌单')
        return `liked=${g.liked.length} created=${g.created.length} collected=${g.collected.length}`
    })
}
await run('ncm:playlistDetail 链接解析', async () => {
    const p = await view('ncm:playlistDetail', { input: 'https://music.163.com/#/playlist?id=24381616' })
    assert(p.id === '24381616' && p.name, `id=${p.id}`)
    return `id=${p.id} name=${p.name}`
})
await run('ncm:playlistTracks 分页', async () => {
    const p = await view('ncm:playlistTracks', { id: '24381616', offset: 0, limit: 10 })
    assert(p.songs.length === 10, `songs=${p.songs.length}`)
    songSample = p.songs.slice(0, 2)
    return `songs=${p.songs.length} isEnd=${p.isEnd}`
})
await run('ncm:playlistAllTracks 全量攒歌', async () => {
    const songs = await view('ncm:playlistAllTracks', { id: '24381616' })
    assert(Array.isArray(songs) && songs.length >= 10, `songs=${songs?.length}`)
    return `songs=${songs.length}`
})
await run('ncm:bindings 初始为空', async () => {
    const b = await view('ncm:bindings')
    assert(Array.isArray(b) && b.length === 0, '初始绑定非空')
    return 'empty'
})
await run('ncm:importStart 跨来源 + 历史落盘', async () => {
    const from = pushes.length
    const sources = [{ id: '1001', name: '歌单A' }, { id: '1002', name: '歌单B' }]
    await view('ncm:importStart', {
        songs: songSample, target: { name: '待添加探针歌单' }, sources,
    })
    const p = await waitProgress(from)
    assert(p.phase === 'done' && p.added === 2 && p.historyId, JSON.stringify(p))
    const h = await view('ncm:importHistory')
    assert(h.length === 1 && h[0].id === p.historyId, '历史未落盘')
    assert(h[0].sources?.length === 2 && /等 2 个来源/.test(h[0].sourceName), JSON.stringify(h[0].sources))
    return `added=${p.added} sources=${h[0].sources.length}`
})
await run('失败歌曲持久化 + 不依赖源歌单重试', async () => {
    const failId = String(songSample[1].pluginSongId)
    const original = ctx.sdk.createSong
    const originalIds = ctx.sdk.getSongIds
    ctx.sdk.createSong = async (song) => String(song.pluginSongId) === failId
        ? { success: false, error: '模拟失败' } : original(song)
    ctx.sdk.getSongIds = async () => ({ success: true, value: [undefined, undefined] })
    let historyId
    try {
        const from = pushes.length
        await view('ncm:importStart', {
            songs: songSample, target: { name: '失败重试探针歌单' },
            sources: [{ id: '1003', name: '歌单C' }],
        })
        const p = await waitProgress(from)
        assert(p.phase === 'done' && p.added === 1 && p.failed === 1 && p.historyId, JSON.stringify(p))
        historyId = p.historyId
        const h = await view('ncm:importHistory')
        assert(h[0].failedSongs?.length === 1 && String(h[0].failedSongs[0].pluginSongId) === failId, 'failedSongs 未落盘')
    } finally {
        ctx.sdk.createSong = original
        ctx.sdk.getSongIds = originalIds
    }
    const from = pushes.length
    await view('ncm:importRetry', { historyId })
    const r = await waitProgress(from)
    assert(r.phase === 'done' && r.added === 1 && r.failed === 0, JSON.stringify(r))
    return `failedSongs=1 retry added=1`
})
await run('ncm:importCancel', async () => {
    const r = await view('ncm:importCancel')
    assert(r.cancelled === true, '取消回执异常')
    return 'ok'
})
await run('ncm:bindSync / unbindSync', async () => {
    const b = await view('ncm:bindSync', { sourceId: '24381616', sourceName: '探针源', targetPlaylistId: 'playlist-dev' })
    assert(b.length === 1 && b[0].seenCount === 0, '绑定结果异常')
    const u = await view('ncm:unbindSync', { sourceId: '24381616' })
    assert(u.length === 0, '解绑结果异常')
    return 'bind/unbind ok'
})
await run('ncm:syncNow 增量水位', async () => {
    await view('ncm:bindSync', { sourceId: '24381616', sourceName: '探针源', targetPlaylistId: 'playlist-dev' })
    const first = pushes.length
    await view('ncm:syncNow', { sourceId: '24381616' })
    const p1 = await waitProgress(first)
    assert(p1.phase === 'done' && p1.added > 0, JSON.stringify(p1))
    const b = await view('ncm:bindings')
    assert(b[0].seenCount >= p1.added, `seenCount=${b[0].seenCount} added=${p1.added}`)
    const second = pushes.length
    await view('ncm:syncNow', { sourceId: '24381616' })
    const p2 = await waitProgress(second)
    assert(p2.phase === 'done' && p2.added === 0 && p2.skipped > 0 && /跳过/.test(p2.message || ''), JSON.stringify(p2))
    return `first added=${p1.added} seen=${b[0].seenCount} second=0`
})

await run('getSongIds 复用 songs 表 + getPlaylistSongs 去重与跳过计数', async () => {
    playlistSongs.set('playlist-dev', [])
    let createCalls = 0
    const original = ctx.sdk.createSong
    ctx.sdk.createSong = async (song) => { createCalls++; return original(song) }
    try {
        const from = pushes.length
        await view('ncm:importStart', {
            songs: songSample, target: { playlistId: 'playlist-dev' },
            sources: [{ id: '1004', name: '歌单D' }],
        })
        const p1 = await waitProgress(from)
        assert(p1.phase === 'done' && p1.added === 2 && p1.skipped === 0 && createCalls === 0, JSON.stringify(p1))
        const from2 = pushes.length
        await view('ncm:importStart', {
            songs: songSample, target: { playlistId: 'playlist-dev' },
            sources: [{ id: '1004', name: '歌单D' }],
        })
        const p2 = await waitProgress(from2)
        assert(p2.phase === 'done' && p2.added === 0 && p2.skipped === 2, JSON.stringify(p2))
        const h = await view('ncm:importHistory')
        assert(h[0].skipped === 2, '历史 skipped 未落盘')
        const from3 = pushes.length
        playlistSongs.set('playlist-dev', [songRows.get(String(songSample[0].pluginSongId))])
        await view('ncm:importStart', {
            songs: songSample, target: { playlistId: 'playlist-dev' },
            sources: [{ id: '1004', name: '歌单D' }],
        })
        const p3 = await waitProgress(from3)
        assert(p3.phase === 'done' && p3.added === 1 && p3.skipped === 1, JSON.stringify(p3))
        return `reuse=2 skipped=2/1`
    } finally {
        ctx.sdk.createSong = original
    }
})
await run('目标歌单不存在则放弃同步', async () => {
    await view('ncm:bindSync', { sourceId: '24381616', sourceName: '探针源', targetPlaylistId: 'missing-playlist' })
    const from = pushes.length
    await view('ncm:syncNow', { sourceId: '24381616' })
    const p = await waitProgress(from)
    assert(p.phase === 'error' && /目标歌单不存在/.test(p.message || ''), JSON.stringify(p))
    assert(!playlistRows.has('missing-playlist'), '不应自动创建目标歌单')
    return 'abandoned'
})

await run('ncm:importPlaylist 整单使用源歌单名/封面/描述/元信息', async () => {
    const from = pushes.length
    await view('ncm:importPlaylist', {
        info: {
            id: '24381616', name: '探针源歌单', coverUrl: 'https://p1.music.126.net/cover.jpg',
            description: '源站描述', creator: '源站创建者', tags: ['流行'], trackCount: 100,
        },
    })
    const p = await waitProgress(from, 40000)
    assert(p.phase === 'done' && p.playlistId && p.added > 0, JSON.stringify(p))
    const created = [...playlistRows.values()].find((x) => x.id === p.playlistId)
    assert(created, '新建歌单未落盘')
    assert(created.name === '探针源歌单' && created.pic === 'https://p1.music.126.net/cover.jpg' &&
        created.description === '源站描述' && created.pluginPlaylistId === '24381616' &&
        created.meta?.creator === '源站创建者' && created.meta?.tags?.includes('流行'),
    JSON.stringify(created))
    return `id=${p.playlistId} added=${p.added}`
})
await run('整单导入恒新建，忽略显式 target 且不串到前一次新建歌单', async () => {
    const ids = []
    for (const [name, target] of [['回归歌单A'], ['回归歌单B', { playlistId: 'playlist-dev' }]]) {
        const from = pushes.length
        await view('ncm:importPlaylist', {
            info: { id: '24381616', name, coverUrl: 'https://p1.music.126.net/cover.jpg' },
            ...(target ? { target } : {}),
        })
        const p = await waitProgress(from, 40000)
        assert(p.phase === 'done' && p.playlistId && p.added > 0, JSON.stringify(p))
        assert(p.playlistId !== 'playlist-dev', '整单导入不应写入外部指定歌单')
        const created = [...playlistRows.values()].find((x) => x.id === p.playlistId)
        assert(created?.name === name, `歌单名不符：${JSON.stringify(created)}`)
        ids.push(p.playlistId)
    }
    assert(ids[0] !== ids[1], `两次整单导入使用了同一目标：${ids.join(',')}`)
    assert((playlistSongs.get(ids[0])?.length || 0) > 0 && (playlistSongs.get(ids[1])?.length || 0) > 0,
        '两次导入都应写入各自歌单')
    return ids.join(' / ')
})
await run('ncm:clearHistory 清空导入记录', async () => {
    const before = await view('ncm:importHistory')
    assert(before.length > 0, '清空前应有记录')
    const r = await view('ncm:clearHistory')
    assert(r.cleared === true, '清除回执异常')
    const after = await view('ncm:importHistory')
    assert(after.length === 0, '历史未清空')
    return `cleared=${before.length}`
})

let fail = 0
for (const r of results) {
    if (!r.pass) fail += 1
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.label} ${r.detail}`)
}
console.log(`SUMMARY PASS=${results.length - fail} FAIL=${fail}`)
process.exit(fail ? 1 : 0)
