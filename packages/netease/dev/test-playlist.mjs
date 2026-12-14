// 歌单导入探针：真网验证分页拉取 + 映射；导入走 harness sdk stub
import { assert, makeCtx } from './harness.mjs'
import { setup } from '../index.ts'
import { fetchPlaylistTracks } from '../playlist-source.ts'

const PUBLIC_PLAYLIST = '60198' // 公开歌单，匿名可读

export const name = 'playlist'

export async function run(cookie) {
    // 1. 分页拉取：真网
    const page = await fetchPlaylistTracks(PUBLIC_PLAYLIST, 0, 5)
    assert(Array.isArray(page.songs) && page.songs.length > 0, '歌曲列表为空')
    assert(typeof page.isEnd === 'boolean', 'isEnd 缺失')
    const song = page.songs[0]
    assert(typeof song.pluginSongId === 'string' && song.pluginSongId, 'pluginSongId 无效')
    assert(typeof song.name === 'string' && song.name, 'name 无效')
    assert(typeof song.duration === 'number' && song.duration > 0, 'duration 无效')

    // 2. importStart：走 ctx.sdk stub，进度经 view.send 推出
    const { ctx, viewHandlers, pushes } = makeCtx(cookie)
    const handle = await setup(ctx)
    try {
        viewHandlers.get('ncm:importStart')({
            payload: {
                songs: page.songs.slice(0, 3),
                target: { name: '测试导入' },
            },
        })
        // 导入是异步 fire-and-forget，等一小会儿让进度推送发生
        await new Promise((r) => setTimeout(r, 300))
        const progressPushes = pushes.filter((p) => p.action === 'ncm:importProgress')
        assert(progressPushes.length > 0, '应推出 importProgress')
        assert(progressPushes.some((p) => p.payload.phase === 'done'), '应有 done 阶段')

        return `tracks=${page.songs.length} first=${song.name} 导入3首进度推送=${progressPushes.length}次`
    } finally {
        handle.dispose()
    }
}
