/**
 * 歌单数据源
 * ------------------------------------------------------------------
 * 把原始响应收敛成视图与导入都能用的结构，视图层不碰 QQ 字段。
 */

import { resolveRequest } from '../modules/routes'
import { logDebug, logInfo } from './log'
import { toLPSong, type QQSongRaw } from './mapper'

export interface QQPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    liked: boolean
}

export interface PlaylistTrackPage {
    songs: LP.Plugin.Song[]
    total: number
    hasMore: boolean
}

function assertOk(res: { status: number; body: any }, action: string): void {
    if (res.status !== 200) throw new Error(`${action}失败：HTTP ${res.status}`)
    const code = Number(res.body?.code)
    if (code !== 200 && code !== 0) {
        throw new Error(`${action}失败：${res.body?.msg || `错误码 ${code}`}`)
    }
}

/** 当前登录用户的歌单列表（含「我喜欢」） */
export async function fetchUserPlaylists(uin: string): Promise<QQPlaylist[]> {
    const id = String(uin || '').trim()
    if (!id) throw new Error('未登录，无法获取歌单')

    const res = await resolveRequest(`/user/playlist?uin=${encodeURIComponent(id)}`)
    assertOk(res, '获取歌单')
    const raw: any[] = Array.isArray(res.body?.playlists) ? res.body.playlists : []
    const list = raw.map((p) => ({
        id: String(p.id),
        name: String(p.name || ''),
        coverUrl: String(p.coverUrl || ''),
        trackCount: Number(p.trackCount) || 0,
        liked: Boolean(p.liked),
    }))
    logInfo(`获取用户歌单：${list.length} 个`)
    return list
}

/** 歌单曲目（分页） */
export async function fetchPlaylistTracks(
    playlistId: string,
    offset = 0,
    limit = 300
): Promise<PlaylistTrackPage> {
    const id = String(playlistId || '').trim()
    if (!id) throw new Error('缺少歌单 ID')

    const res = await resolveRequest(
        `/playlist/tracks?id=${encodeURIComponent(id)}&offset=${offset}&limit=${limit}`
    )
    assertOk(res, '获取歌单歌曲')

    const raw: QQSongRaw[] = Array.isArray(res.body?.songs) ? res.body.songs : []
    const songs = raw
        .filter((s) => s && typeof s.mid === 'string' && s.mid.length > 0)
        .map((s) => toLPSong(s))

    const hasMore = Boolean(res.body?.hasMore)
    logDebug(`获取歌单歌曲：id=${id} offset=${offset} → ${songs.length} 首（hasMore=${hasMore}）`)

    return {
        songs,
        total: Number(res.body?.total) || songs.length,
        hasMore,
    }
}
