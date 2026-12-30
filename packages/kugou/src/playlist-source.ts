
import { playlistTrackAll, userPlaylist } from './api.ts'
import { toSong } from './mapper.ts'
import { resolveImage } from './utils/url.ts'

export interface KugouPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    liked: boolean
}

export interface PlaylistTrackPage {
    songs: leafy.Plugin.Song[]
    total: number
    hasMore: boolean
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))
const num = (v: unknown): number => {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
}

function failText(message: string, body: any, status: number): string {
    const detail = str(body?.errmsg || body?.msg || body?.error || body?.message)
    return detail ? `${message}：${detail}` : `${message}：HTTP ${status}`
}

/** 在响应里找「歌单数组」：不同版本可能放在 data.info / data.list / data.special_list / data 本身 */
function pickPlaylistArray(body: any): any[] {
    const data = body?.data
    if (Array.isArray(data)) return data
    for (const key of ['info', 'list', 'special_list', 'data', 'playlist']) {
        if (Array.isArray(data?.[key])) return data[key]
    }
    for (const key of ['info', 'list', 'special_list', 'data', 'playlist']) {
        if (Array.isArray(body?.[key])) return body[key]
    }
    return []
}

export async function fetchUserPlaylists(): Promise<KugouPlaylist[]> {
    let res
    try {
        res = await userPlaylist(1, 50)
    } catch (err) {
        const e = err as { status?: number; body?: any }
        throw new Error(failText('获取酷狗歌单失败', e?.body, e?.status ?? 502))
    }
    const raw = pickPlaylistArray(res.body)
    const out: KugouPlaylist[] = []
    for (const p of raw) {
        if (!p || typeof p !== 'object') continue
        const id = str(p.global_collection_id || p.specialid || p.gid || p.listid || p.id).trim()
        if (!id) continue
        const name = str(p.specialname || p.name || p.list_name || p.title).trim()
        out.push({
            id,
            name: name || '酷狗歌单',
            coverUrl: resolveImage(p.imgurl || p.pic || p.cover || p.flexible_cover, 300) ?? '',
            trackCount: Math.round(num(p.songcount ?? p.count ?? p.song_count ?? p.percount)),
            liked: /喜欢|我爱/.test(name),
        })
    }
    return out
}

export async function fetchPlaylistTracks(playlistId: string, offset = 0, limit = 300): Promise<PlaylistTrackPage> {
    const id = String(playlistId || '').trim()
    if (!id) throw new Error('缺少歌单 ID')
    const safeOffset = Math.max(0, Math.floor(Number(offset)) || 0)
    const safeLimit = Math.max(1, Math.floor(Number(limit)) || 300)
    const page = Math.floor(safeOffset / safeLimit) + 1

    let res
    try {
        res = await playlistTrackAll({ id, page, pagesize: safeLimit })
    } catch (err) {
        const e = err as { status?: number; body?: any }
        throw new Error(failText('获取歌单歌曲失败', e?.body, e?.status ?? 502))
    }
    const data = res.body?.data ?? {}
    const raw: any[] = Array.isArray(data.songs) ? data.songs : []
    const songs: leafy.Plugin.Song[] = []
    for (const item of raw) {
        const song = toSong(item)
        if (song) songs.push(song)
    }
    const total = num(data.count)
    return {
        songs,
        total: total || songs.length,
        hasMore: songs.length > 0 && (total > 0 ? safeOffset + songs.length < total : songs.length >= safeLimit),
    }
}
