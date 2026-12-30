
import { accountPlaylists, playlistDetail } from './api.ts'
import { rawTrackFromFeedItem, toSong } from './mapper.ts'
import { resolveImage } from './utils/image.ts'

export interface SodaPlaylist {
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

const PAGE_COUNT = 50
const MAX_PAGES = 40
const SNAPSHOT_TTL_MS = 5 * 60 * 1000

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))
const num = (v: unknown): number => {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
}
const trimmed = (v: unknown): string => str(v).trim()

export async function fetchUserPlaylists(cookie: string): Promise<SodaPlaylist[]> {
    if (!cookie) throw new Error('请先登录再导入歌单')
    let res: any
    try {
        res = await accountPlaylists(cookie)
    } catch (err) {
        throw new Error(`获取汽水歌单失败：${(err as Error)?.message ?? err}`)
    }
    const code = res?.status_code
    if (code !== undefined && Number(code) !== 0) {
        const msg = trimmed(res?.status_info?.status_msg) || `错误码 ${code}`
        throw new Error(`获取汽水歌单失败：${msg}`)
    }
    const raw: any[] = Array.isArray(res?.playlists)
        ? res.playlists
        : Array.isArray(res?.data?.playlists)
          ? res.data.playlists
          : []
    const out: SodaPlaylist[] = []
    const seen = new Set<string>()
    for (const p of raw) {
        if (!p || typeof p !== 'object') continue
        const id = trimmed(p.id ?? p.playlist_id ?? p.playlistId)
        if (!id || seen.has(id)) continue
        seen.add(id)
        const name = trimmed(p.title ?? p.name ?? p.public_title) || '汽水歌单'
        const coverUrl = resolveImage(p.url_cover ?? p.cover ?? p.cover_url ?? p.urlCover, 300) ?? ''
        out.push({
            id,
            name,
            coverUrl,
            trackCount: Math.round(num(p.count_tracks ?? p.track_count ?? p.song_count ?? p.total)),
            liked: /喜欢|我爱/.test(name),
        })
    }
    return out
}

interface PlaylistEntry {
    at: number
    promise: Promise<leafy.Plugin.Song[]>
}

const songCache = new Map<string, PlaylistEntry>()

async function loadAllSongs(playlistId: string, cookie: string): Promise<leafy.Plugin.Song[]> {
    const songs: leafy.Plugin.Song[] = []
    const seen = new Set<string>()
    let cursor = ''
    const usedCursors = new Set<string>()

    for (let pageNo = 0; pageNo < MAX_PAGES; pageNo++) {
        let res: any
        try {
            res = await playlistDetail(playlistId, cursor, PAGE_COUNT, cookie)
        } catch (err) {
            throw new Error(`获取歌单歌曲失败：${(err as Error)?.message ?? err}`)
        }
        if (res?.status_code !== undefined && Number(res.status_code) !== 0) {
            const msg = trimmed(res?.status_info?.status_msg) || `错误码 ${res.status_code}`
            throw new Error(`获取歌单歌曲失败：${msg}`)
        }
        const resources: any[] = Array.isArray(res?.media_resources) ? res.media_resources : []
        for (const resource of resources) {
            const song = toSong(rawTrackFromFeedItem(resource))
            if (!song || seen.has(song.pluginSongId)) continue
            seen.add(song.pluginSongId)
            songs.push(song)
        }
        const more = res?.has_more === true
        const next = trimmed(res?.next_cursor)
        if (!more || !next || next === cursor || usedCursors.has(next)) break
        usedCursors.add(cursor)
        cursor = next
    }
    return songs
}

function allSongsOf(playlistId: string, cookie: string): Promise<leafy.Plugin.Song[]> {
    const hit = songCache.get(playlistId)
    if (hit && Date.now() - hit.at < SNAPSHOT_TTL_MS) return hit.promise
    const promise = loadAllSongs(playlistId, cookie).catch((err) => {
        songCache.delete(playlistId)
        throw err
    })
    songCache.set(playlistId, { at: Date.now(), promise })
    return promise
}

export async function fetchPlaylistTracks(
    playlistId: string,
    offset = 0,
    limit = 300,
    cookie = '',
): Promise<PlaylistTrackPage> {
    const id = trimmed(playlistId)
    if (!id) throw new Error('缺少歌单 ID')
    const safeOffset = Math.max(0, Math.floor(Number(offset)) || 0)
    const safeLimit = Math.max(1, Math.floor(Number(limit)) || 300)
    const all = await allSongsOf(id, cookie)
    const songs = all.slice(safeOffset, safeOffset + safeLimit)
    return {
        songs,
        total: all.length,
        hasMore: songs.length > 0 && safeOffset + songs.length < all.length,
    }
}
