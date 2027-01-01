/** 视图 action 探针：去重跳过、历史与重试、同步绑定与水位、整单恒新建。 */
import { setup } from '../src/index.ts'
import { makeCtx, assert } from './harness.mjs'

const { ctx, viewHandlers, pushes, store, songRows, playlistRows, playlistSongs } = makeCtx()
store.set('qq:lastSyncAt', Date.now())
const handle = await setup(ctx)

const view = (action, payload) => {
    const handler = viewHandlers.get(action)
    assert(handler, `未注册 view action ${action}`)
    return handler({ payload })
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitProgress(from, timeoutMs = 60000) {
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

const sourceId = '9356905767'
const sample = [
    { pluginSongId: 'probe-A', name: '探针歌曲A', album: '', singer: '甲', duration: 100, meta: {} },
    { pluginSongId: 'probe-B', name: '探针歌曲B', album: '', singer: '乙', duration: 100, meta: {} },
]

try {
    await run('qq:bindings 初始为空', async () => {
        const b = await view('qq:bindings')
        assert(Array.isArray(b) && b.length === 0, '初始绑定非空')
        return 'empty'
    })

    await run('qq:playlistTracks 真网分页', async () => {
        const p = await view('qq:playlistTracks', { id: sourceId, offset: 0, limit: 5 })
        assert(p.songs.length === 5 && p.hasMore === true, `songs=${p.songs.length} hasMore=${p.hasMore}`)
        assert(typeof p.songs[0].pluginSongId === 'string', 'pluginSongId 缺失')
        return `songs=${p.songs.length} total=${p.total}`
    })

    await run('qq:importStart 跨来源 + 历史落盘', async () => {
        const from = pushes.length
        const sources = [{ id: '1001', name: '歌单A' }, { id: '1002', name: '歌单B' }]
        await view('qq:importStart', { songs: sample, target: { name: '跨来源探针歌单' }, sources })
        const p = await waitProgress(from)
        assert(p.phase === 'done' && p.added === 2 && p.historyId, JSON.stringify(p))
        const h = await view('qq:importHistory')
        assert(h.length === 1 && h[0].id === p.historyId, '历史未落盘')
        assert(h[0].sources?.length === 2 && /等 2 个来源/.test(h[0].sourceName), JSON.stringify(h[0].sources))
        return `added=${p.added} sources=${h[0].sources.length}`
    })

    await run('getSongIds 复用 songs 表 + getPlaylistSongs 去重与跳过计数', async () => {
        playlistSongs.set('playlist-dev', [])
        let createCalls = 0
        const original = ctx.sdk.createSong
        ctx.sdk.createSong = async (song) => { createCalls++; return original(song) }
        try {
            const from = pushes.length
            await view('qq:importStart', {
                songs: sample, target: { playlistId: 'playlist-dev' },
                sources: [{ id: '1004', name: '歌单D' }],
            })
            const p1 = await waitProgress(from)
            assert(p1.phase === 'done' && p1.added === 2 && p1.skipped === 0 && createCalls === 0, JSON.stringify(p1))
            const from2 = pushes.length
            await view('qq:importStart', {
                songs: sample, target: { playlistId: 'playlist-dev' },
                sources: [{ id: '1004', name: '歌单D' }],
            })
            const p2 = await waitProgress(from2)
            assert(p2.phase === 'done' && p2.added === 0 && p2.skipped === 2, JSON.stringify(p2))
            const h = await view('qq:importHistory')
            assert(h[0].skipped === 2, '历史 skipped 未落盘')
            const from3 = pushes.length
            playlistSongs.set('playlist-dev', [songRows.get('probe-A')])
            await view('qq:importStart', {
                songs: sample, target: { playlistId: 'playlist-dev' },
                sources: [{ id: '1004', name: '歌单D' }],
            })
            const p3 = await waitProgress(from3)
            assert(p3.phase === 'done' && p3.added === 1 && p3.skipped === 1, JSON.stringify(p3))
            return 'reuse=2 skipped=2/1'
        } finally {
            ctx.sdk.createSong = original
        }
    })

    await run('失败歌曲落盘 + 不依赖源歌单重试', async () => {
        const failId = 'probe-B'
        const original = ctx.sdk.createSong
        const originalIds = ctx.sdk.getSongIds
        ctx.sdk.createSong = async (song) => String(song.pluginSongId) === failId
            ? { success: false, error: '模拟失败' } : original(song)
        ctx.sdk.getSongIds = async () => ({ success: true, value: [undefined, undefined] })
        let historyId
        try {
            const from = pushes.length
            await view('qq:importStart', {
                songs: sample, target: { name: '失败重试探针歌单' },
                sources: [{ id: '1003', name: '歌单C' }],
            })
            const p = await waitProgress(from)
            assert(p.phase === 'done' && p.added === 1 && p.failed === 1 && p.historyId, JSON.stringify(p))
            historyId = p.historyId
            const h = await view('qq:importHistory')
            assert(h[0].failedSongs?.length === 1 && String(h[0].failedSongs[0].pluginSongId) === failId, 'failedSongs 未落盘')
        } finally {
            ctx.sdk.createSong = original
            ctx.sdk.getSongIds = originalIds
        }
        const from = pushes.length
        await view('qq:importRetry', { historyId })
        const r = await waitProgress(from)
        assert(r.phase === 'done' && r.added === 1 && r.failed === 0, JSON.stringify(r))
        return 'failedSongs=1 retry added=1'
    })

    await run('qq:importCancel', async () => {
        const r = await view('qq:importCancel')
        assert(r.cancelled === true, '取消回执异常')
        return 'ok'
    })

    await run('qq:clearHistory 清空导入记录', async () => {
        const before = await view('qq:importHistory')
        assert(before.length > 0, '清空前应有记录')
        const r = await view('qq:clearHistory')
        assert(r.cleared === true, '清除回执异常')
        const after = await view('qq:importHistory')
        assert(after.length === 0, '历史未清空')
        return `cleared=${before.length}`
    })

    await run('qq:bindSync / unbindSync', async () => {
        const b = await view('qq:bindSync', { sourceId, sourceName: '探针源', targetPlaylistId: 'playlist-dev' })
        assert(b.length === 1 && b[0].seenCount === 0, '绑定结果异常')
        const u = await view('qq:unbindSync', { sourceId })
        assert(u.length === 0, '解绑结果异常')
        return 'bind/unbind ok'
    })

    await run('qq:syncNow 增量水位', async () => {
        await view('qq:bindSync', { sourceId, sourceName: '探针源', targetPlaylistId: 'playlist-dev' })
        const first = pushes.length
        await view('qq:syncNow', { sourceId })
        const p1 = await waitProgress(first)
        assert(p1.phase === 'done' && p1.added > 0, JSON.stringify(p1))
        const b = await view('qq:bindings')
        assert(b[0].seenCount >= p1.added, `seenCount=${b[0].seenCount} added=${p1.added}`)
        const second = pushes.length
        await view('qq:syncNow', { sourceId })
        const p2 = await waitProgress(second)
        assert(p2.phase === 'done' && p2.added === 0 && p2.skipped > 0 && /跳过/.test(p2.message || ''), JSON.stringify(p2))
        return `first added=${p1.added} seen=${b[0].seenCount} second=0`
    })

    await run('目标歌单不存在则放弃同步', async () => {
        await view('qq:bindSync', { sourceId, sourceName: '探针源', targetPlaylistId: 'missing-playlist' })
        const from = pushes.length
        await view('qq:syncNow', { sourceId })
        const p = await waitProgress(from)
        assert(p.phase === 'error' && /目标歌单不存在/.test(p.message || ''), JSON.stringify(p))
        assert(!playlistRows.has('missing-playlist'), '不应自动创建目标歌单')
        return 'abandoned'
    })

    await run('qq:importPlaylist 整单使用源歌单名/封面/元信息且忽略显式 target', async () => {
        const from = pushes.length
        await view('qq:importPlaylist', {
            info: {
                id: sourceId, name: '探针源歌单', coverUrl: 'https://y.qq.com/cover.jpg',
                description: '源站描述', creator: '源站创建者', tags: ['流行'], trackCount: 1000,
            },
            target: { playlistId: 'playlist-dev' },
        })
        const p = await waitProgress(from)
        assert(p.phase === 'done' && p.playlistId && p.added > 0, JSON.stringify(p))
        assert(p.playlistId !== 'playlist-dev', '整单导入不应写入外部指定歌单')
        const created = [...playlistRows.values()].find((x) => x.id === p.playlistId)
        assert(created?.name === '探针源歌单' && created.pic === 'https://y.qq.com/cover.jpg' &&
            created.description === '源站描述' && created.pluginPlaylistId === sourceId &&
            created.meta?.creator === '源站创建者' && created.meta?.tags?.includes('流行'),
        JSON.stringify(created))
        const first = await view('qq:playlistTracks', { id: sourceId, offset: 0, limit: 5 })
        const expected = first.songs.slice(0, 5).map((s) => 'song-' + s.pluginSongId)
        const actual = (playlistSongs.get(p.playlistId) || []).slice(0, 5)
        assert(JSON.stringify(actual) === JSON.stringify(expected),
            `整单导入顺序应与源歌单一致：${actual.join(',')} vs ${expected.join(',')}`)
        return `id=${p.playlistId} added=${p.added} order=ok`
    })

    await run('连续整单导入各自建单不串单', async () => {
        const ids = []
        for (const name of ['回归歌单A', '回归歌单B']) {
            const from = pushes.length
            await view('qq:importPlaylist', {
                info: { id: sourceId, name, coverUrl: 'https://y.qq.com/cover.jpg' },
            })
            const p = await waitProgress(from)
            assert(p.phase === 'done' && p.playlistId && p.added > 0, JSON.stringify(p))
            const created = [...playlistRows.values()].find((x) => x.id === p.playlistId)
            assert(created?.name === name, `歌单名不符：${JSON.stringify(created)}`)
            ids.push(p.playlistId)
        }
        assert(ids[0] !== ids[1], `两次整单导入使用了同一目标：${ids.join(',')}`)
        assert((playlistSongs.get(ids[0])?.length || 0) > 0 && (playlistSongs.get(ids[1])?.length || 0) > 0,
            '两次导入都应写入各自歌单')
        return ids.join(' / ')
    })
} finally {
    handle.dispose()
}

let fail = 0
for (const r of results) {
    if (!r.pass) fail += 1
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.label} ${r.detail}`)
}
console.log(`SUMMARY PASS=${results.length - fail} FAIL=${fail}`)
process.exit(fail ? 1 : 0)
