import { makeCtx, assert } from './harness.mjs'
import { setup } from '../src/index.ts'
import { playlistDetail } from '../src/api.ts'

export const name = 'playlist'

export async function run() {
    const { ctx, commands, viewHandlers } = makeCtx()
    const handle = await setup(ctx)
    try {
        for (const action of ['soda:playlists', 'soda:playlistTracks', 'soda:hostPlaylists', 'soda:importStart', 'soda:importPlaylist', 'soda:importCancel']) {
            assert(typeof viewHandlers.get(action) === 'function', `缺少视图 action：${action}`)
        }

        let threw = null
        try {
            await viewHandlers.get('soda:playlists')({ payload: {} })
        } catch (err) {
            threw = err
        }
        assert(threw && /登录/.test(String(threw.message)), `未登录应提示先登录：${threw?.message}`)

        const rec = await commands.get('getRecommendPlaylists')({ page: 1, pageSize: 2 })
        const id = rec.items[0].pluginPlaylistId
        const p1 = await viewHandlers.get('soda:playlistTracks')({ payload: { id, offset: 0, limit: 5 } })
        assert(p1.songs.length === 5, `首页应 5 首：${p1.songs.length}`)
        assert(p1.total > 5 && p1.hasMore === true, `分页元信息异常：total=${p1.total} hasMore=${p1.hasMore}`)
        assert(p1.songs.every((s) => typeof s.pluginSongId === 'string' && s.pluginSongId.length > 0), '歌曲缺少 pluginSongId')
        assert(p1.songs.every((s) => typeof s.duration === 'number' && s.duration > 0 && s.duration < 3600), '歌曲 duration 应为秒')
        const p2 = await viewHandlers.get('soda:playlistTracks')({ payload: { id, offset: p1.total - 2, limit: 10 } })
        assert(p2.songs.length === 2 && p2.hasMore === false, `尾页异常：len=${p2.songs.length} hasMore=${p2.hasMore}`)

        // 登录用户的歌单曲目必须走 PC GET（beta-luna App 端点带登录态会 ERR_REQUEST_FORBIDDEN）
        const originalFetch = globalThis.fetch
        let seen = null
        globalThis.fetch = async (url, init) => {
            seen = { url: String(url), headers: init?.headers ?? {} }
            return new Response(
                JSON.stringify({
                    status_code: 0,
                    playlist: { id: '7479259726787100711', title: '我喜欢的音乐' },
                    media_resources: [],
                    has_more: false,
                    next_cursor: '',
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
            )
        }
        try {
            await playlistDetail('7479259726787100711', '', 50, 'sessionid=abc; sid_tt=abc')
        } finally {
            globalThis.fetch = originalFetch
        }
        assert(seen.url.startsWith('https://api.qishui.com/luna/pc/playlist/detail?'), `登录歌单应走 PC GET：${seen.url}`)
        assert(seen.url.includes('playlist_id=7479259726787100711'), '缺少 playlist_id')
        assert(String(seen.headers.Cookie ?? '').includes('sessionid=abc'), '未带 Cookie')
        assert(String(seen.headers['x-luna-is-login'] ?? '') === '1', '未带 x-luna-is-login')

        return `total=${p1.total} first=${p1.songs[0].name} loggedInPath=pc`
    } finally {
        handle.dispose()
    }
}
