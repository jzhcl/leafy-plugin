import { makeCtx, assert } from './harness.mjs'
import { setup } from '../src/index.ts'

export const name = 'playlist'

const PUBLIC_PLAYLIST = '9356905767'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForPush(pushes, predicate, timeoutMs = 5000) {
    const start = Date.now()
    for (;;) {
        const hit = pushes.find((p) => p.action === 'qq:importProgress' && predicate(p.payload || {}))
        if (hit) return hit.payload
        if (Date.now() - start > timeoutMs) throw new Error(`等待授权推送超时（${timeoutMs}ms）`)
        await sleep(20)
    }
}

export async function run(credential) {
    {
        const { ctx, viewHandlers } = makeCtx(credential)
        const handle = await setup(ctx)
        try {
            if (!credential) {
                let err = null
                try { await viewHandlers.get('qq:playlists')({ payload: {} }) } catch (e) { err = e }
                assert(err && /请先登录/.test(err.message), `未登录调 qq:playlists 应提示先登录，实际：${err?.message ?? '未抛错'}`)
            } else {
                const g = await viewHandlers.get('qq:playlists')({ payload: {} })
                assert(['liked', 'created', 'collected'].every((k) => Array.isArray(g[k])), '带凭据 qq:playlists 应返回三分组')
                const all = [...g.liked, ...g.created, ...g.collected]
                assert(all.length > 0, '带凭据 qq:playlists 分组应非空')
                assert(all.every((p) => typeof p.id === 'string' && p.id && typeof p.name === 'string'), '歌单项形状非法')
            }

            // 公共歌单曲目可匿名读取（真网）：分页 + Song 映射形状
            const page = await viewHandlers.get('qq:playlistTracks')({ payload: { id: PUBLIC_PLAYLIST, offset: 0, limit: 5 } })
            assert(Array.isArray(page.songs) && page.songs.length === 5, `歌单曲目应为 5 首，实际 ${page.songs?.length}`)
            assert(Number.isFinite(page.total) && page.total > 5, `total 非法：${page.total}`)
            assert(page.hasMore === true, 'hasMore 应为 true')
            const song = page.songs[0]
            assert(typeof song.pluginSongId === 'string' && song.pluginSongId.length > 0, '曲目 pluginSongId 缺失')
            assert(typeof song.singer === 'string' && song.singer.length > 0, '曲目 singer 不是字符串')
            assert(Array.isArray(song.meta?.qualityInfo) && song.meta.qualityInfo.length > 0, '曲目 meta.qualityInfo 缺失')
            assert(Boolean(song.meta?.plugin?.['qq-music']?.mediaMid), '曲目 meta.plugin[qq-music].mediaMid 缺失')

            for (const [action, payload, re] of [
                ['qq:playlistTracks', { payload: {} }, /缺少歌单 ID/],
                ['qq:importPlaylist', { payload: {} }, /缺少歌单 ID/],
            ]) {
                let err = null
                try { await viewHandlers.get(action)(payload) } catch (e) { err = e }
                assert(err && re.test(err.message), `${action} 缺参应报错，实际：${err?.message ?? '未抛错'}`)
            }
        } finally { handle.dispose() }
    }

    {
        const { ctx, viewHandlers, pushes } = makeCtx(credential)
        const calls = { playlists: [], order: [], adds: [] }
        ctx.sdk.createPlaylist = async (p) => { calls.playlists.push(p); return { success: true, value: 'pl-new' } }
        ctx.sdk.createSong = async (song) => {
            calls.order.push(song.pluginSongId)
            if (song.pluginSongId === 'C') return { success: false, error: '入库失败' }
            await sleep(5)
            return { success: true, value: 'id-' + song.pluginSongId }
        }
        ctx.sdk.addSongsToPlaylist = async (pid, ids) => { calls.adds.push([pid, ids]); return { success: true, value: true } }
        ctx.sdk.getAllPlaylists = async () => ({
            success: true,
            value: [{ id: 'liked', name: '我喜欢' }, { id: 'p2', name: '已有歌单' }],
        })
        const handle = await setup(ctx)
        try {
            const hostList = await viewHandlers.get('qq:hostPlaylists')({ payload: {} })
            assert(Array.isArray(hostList) && hostList.length === 2, 'qq:hostPlaylists 应透传宿主歌单')

            const songs = ['A', 'B', 'C'].map((id) => ({
                pluginSongId: id, name: '歌' + id, album: '', singer: '歌手', duration: 100, meta: {},
            }))
            const started = viewHandlers.get('qq:importStart')({
                payload: { songs, target: { name: '我的新歌单', pic: 'https://example.com/p.jpg' } },
            })
            assert(started && started.started === true, 'qq:importStart 应立即返回 {started:true}')
            const done = await waitForPush(pushes, (p) => p.phase === 'done')
            assert(done.added === 2 && done.failed === 1 && done.total === 3 && done.done === 3,
                `完成汇总不对：${JSON.stringify({ added: done.added, failed: done.failed, total: done.total, done: done.done })}`)
            assert(done.playlistId === 'pl-new', `playlistId 应为 pl-new，实际 ${done.playlistId}`)
            assert(Array.isArray(done.reasons) && done.reasons.length === 1 && done.reasons[0].includes('歌C'),
                `失败原因缺失：${JSON.stringify(done.reasons)}`)
            assert(JSON.stringify(calls.order) === JSON.stringify(['A', 'B', 'C']),
                `写入顺序应保持源歌单正序 A,B,C，实际 ${calls.order.join(',')}`)
            assert(JSON.stringify(calls.adds) === JSON.stringify([['pl-new', ['id-A', 'id-B']]]),
                `addSongsToPlaylist 应按正序批量调用：${JSON.stringify(calls.adds)}`)
            assert(calls.playlists.length === 1
                && calls.playlists[0].name === '我的新歌单'
                && calls.playlists[0].pic === 'https://example.com/p.jpg'
                && calls.playlists[0].pluginId === 'qq-music',
                `新建歌单参数不对：${JSON.stringify(calls.playlists)}`)
            assert(pushes.some((p) => p.action === 'qq:importProgress' && p.payload.phase === 'running' && p.payload.total === 3),
                '应推送 running 进度')

            calls.playlists.length = 0
            calls.adds.length = 0
            viewHandlers.get('qq:importStart')({ payload: { songs: [{ pluginSongId: 'D', name: '歌D' }], target: { playlistId: 'liked' } } })
            const done2 = await waitForPush(pushes, (p) => p.phase === 'done' && p.playlistId === 'liked')
            assert(done2.added === 1 && done2.failed === 0, '已有歌单导入汇总不对')
            assert(calls.playlists.length === 0, '指定已有歌单时不应新建歌单')
            assert(calls.adds.length === 1 && calls.adds[0][0] === 'liked', '应写入指定歌单 liked')
        } finally { handle.dispose() }
    }

    {
        const { ctx, viewHandlers, pushes } = makeCtx(credential)
        ctx.sdk.createPlaylist = async () => ({ success: true, value: 'pl-cancel' })
        ctx.sdk.createSong = async (song) => { await sleep(60); return { success: true, value: 'id-' + song.pluginSongId } }
        ctx.sdk.addSongsToPlaylist = async () => ({ success: true, value: true })
        const handle = await setup(ctx)
        try {
            const songs = ['1', '2', '3', '4', '5'].map((id) => ({ pluginSongId: id, name: '歌' + id }))
            viewHandlers.get('qq:importStart')({ payload: { songs, target: { name: '取消测试' } } })
            await sleep(90)
            const c = viewHandlers.get('qq:importCancel')({ payload: {} })
            assert(c && c.cancelled === true, 'qq:importCancel 应返回 {cancelled:true}')
            const cancelled = await waitForPush(pushes, (p) => p.phase === 'cancelled')
            assert(cancelled.done < 5 && cancelled.added < 5, `取消后应未全部完成：done=${cancelled.done} added=${cancelled.added}`)
            assert(typeof cancelled.message === 'string' && cancelled.message.includes('已取消'), '取消文案缺失')
        } finally { handle.dispose() }
    }

    {
        const { ctx, viewHandlers, pushes } = makeCtx(credential)
        const handle = await setup(ctx)
        try {
            const r = viewHandlers.get('qq:importPlaylist')({ payload: { id: PUBLIC_PLAYLIST, name: '整单测试' } })
            assert(r && r.started === true, 'qq:importPlaylist 应立即返回 {started:true}')
            assert(pushes.some((p) => p.action === 'qq:importProgress' && p.payload.phase === 'running' && p.payload.stage === 'fetch'),
                '应先推送 fetch 阶段进度')
            await sleep(30)
            viewHandlers.get('qq:importCancel')({ payload: {} })
            const cancelled = await waitForPush(pushes, (p) => p.phase === 'cancelled' && p.stage === 'fetch', 8000)
            assert(cancelled.message.includes('正在拉取歌曲'), `fetch 阶段取消文案不对：${cancelled.message}`)
        } finally { handle.dispose() }
    }

    return 'source ok / import ordered+failure ok / cancel ok / whole-fetch cancel ok'
}
