
import { resolveRequest } from './modules/routes.ts'
import { toSong, type QQSongRaw } from './mapper.ts'

export interface QQPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    liked: boolean
    opType?: number
}

export interface PlaylistTrackPage {
    songs: leafy.Plugin.Song[]
    total: number
    hasMore: boolean
}

function assertOk(res: { status: number; body?: any }, action: string): void {
    if (res.status !== 200) throw new Error(`${action}失败：HTTP ${res.status}`)
    const code = Number(res.body?.code)
    if (code !== 200 && code !== 0) {
        throw new Error(`${action}失败：${res.body?.msg || `错误码 ${code}`}`)
    }
}

export async function fetchUserPlaylists(uin: string): Promise<QQPlaylist[]> {
    const id = String(uin || '').trim()
    if (!id) throw new Error('未登录，无法获取歌单')

    const res = await resolveRequest(`/user/playlist?uin=${encodeURIComponent(id)}`)
    assertOk(res, '获取歌单')
    const raw: any[] = Array.isArray(res.body?.playlists) ? res.body.playlists : []
    return raw
        .filter((p) => p && p.id != null)
        .map((p) => ({
            id: String(p.id),
            name: String(p.name || ''),
            coverUrl: String(p.coverUrl || ''),
            trackCount: Number(p.trackCount) || 0,
            liked: Boolean(p.liked),
        }))
}

/** 歌单曲目（分页）：缺 mid 的条目（下架 / 异常数据）过滤掉 */
export async function fetchPlaylistTracks(
    playlistId: string,
    offset = 0,
    limit = 300,
): Promise<PlaylistTrackPage> {
    const id = String(playlistId || '').trim()
    if (!id) throw new Error('缺少歌单 ID')
    const safeOffset = Math.max(0, Math.floor(Number(offset)) || 0)
    const safeLimit = Math.max(1, Math.floor(Number(limit)) || 300)

    const res = await resolveRequest(
        `/playlist/tracks?id=${encodeURIComponent(id)}&offset=${safeOffset}&limit=${safeLimit}`,
    )
    assertOk(res, '获取歌单歌曲')

    const raw: QQSongRaw[] = Array.isArray(res.body?.songs) ? res.body.songs : []
    const songs = raw
        .filter((s) => s && typeof s.mid === 'string' && s.mid.length > 0)
        .map((s) => toSong(s))

    return {
        songs,
        total: Number(res.body?.total) || songs.length,
        hasMore: Boolean(res.body?.hasMore),
    }
}
