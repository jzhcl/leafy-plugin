/**
 * 歌单数据源：把 api-enhanced 原始响应收敛成视图/导入可用的结构。
 *
 * 移植自参考插件，差异：
 *  - resolveRequest → call('user_playlist' / 'playlist_track_all')
 *  - toLPSong → toSong（当前 mapper）
 *  - 歌单歌曲 ar/al/dt 与搜索一致，toSong 可直接复用
 */

import { call, type NcmResponse } from './ncm.ts'
import { toSong } from './mapper.ts'

export interface NcmPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    /** 网易 specialType：5 = 我喜欢的音乐，0 = 普通歌单 */
    specialType: number
}
export interface PlaylistTrackPage {
    songs: leafy.Plugin.Song[]
    isEnd: boolean
}

/** 单次最多取多少（接口是批量 id 查询，一次太多撑大请求体） */
const PAGE_SIZE = 500

const toHttps = (url: unknown): string | undefined =>
    typeof url === 'string' && url ? url.replace(/^http:\/\//, 'https://') : undefined

function assertOk(res: NcmResponse | undefined, action: string): void {
    if (res?.status !== 200 || Number(res?.body?.code) !== 200) {
        const msg = res?.body?.message || res?.body?.msg
        throw new Error(`${action}失败（${res?.body?.code ?? res?.status}${msg ? '：' + msg : ''}）`)
    }
}

/** 用户歌单列表：一次拿全（普通账号 < 1000） */
export async function fetchUserPlaylists(uid: string | number): Promise<NcmPlaylist[]> {
    const id = String(uid ?? '').trim()
    if (!id) throw new Error('缺少用户 ID，无法获取歌单')
    const res = await call('user_playlist', { uid: id, limit: 1000, offset: 0 })
    assertOk(res, '获取用户歌单')

    const raw: any[] = Array.isArray(res?.body?.playlist) ? res.body.playlist : []
    return raw
        .filter((p) => p && p.id != null)
        .map((p) => ({
            id: String(p.id),
            name: typeof p.name === 'string' ? p.name : '',
            coverUrl: toHttps(p.coverImgUrl) ?? '',
            trackCount: Number(p.trackCount ?? 0) || 0,
            specialType: Number(p.specialType ?? 0) || 0,
        }))
}

/**
 * 歌单歌曲（分页）。下架曲目（st < 0）会被过滤——它们播放不了，导入只是死歌。
 */
export async function fetchPlaylistTracks(
    playlistId: string,
    offset = 0,
    limit = PAGE_SIZE,
): Promise<PlaylistTrackPage> {
    const id = String(playlistId ?? '').trim()
    if (!id) throw new Error('缺少歌单 ID，无法获取歌曲')
    const safeLimit = Math.max(1, Math.min(Math.floor(limit) || PAGE_SIZE, PAGE_SIZE))
    const safeOffset = Math.max(0, Math.floor(offset) || 0)

    const res = await call('playlist_track_all', { id, offset: safeOffset, limit: safeLimit })
    assertOk(res, '获取歌单歌曲')

    const raw: any[] = Array.isArray(res?.body?.songs) ? res.body.songs : []
    const songs = raw.filter((s) => s?.st >= 0).map(toSong)
    const isEnd = raw.length < safeLimit
    return { songs, isEnd }
}
