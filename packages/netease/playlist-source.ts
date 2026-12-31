import { call, type NcmResponse } from './ncm.ts'
import { toSong } from './mapper.ts'

export interface NcmPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    specialType: number
    creator?: string
    description?: string
    tags?: string[]
    subscribed?: boolean
}
export interface PlaylistTrackPage {
    songs: leafy.Plugin.Song[]
    isEnd: boolean
}
export interface DiscoverCategories {
    groups: { name: string; tags: string[] }[]
    hot: string[]
}
export interface DiscoverPage {
    playlists: NcmPlaylist[]
    total: number
    more: boolean
}

const PAGE_SIZE = 500
const DISCOVER_PAGE_SIZE = 30

const toHttps = (url: unknown): string | undefined =>
    typeof url === 'string' && url ? url.replace(/^http:\/\//, 'https://') : undefined

function assertOk(res: NcmResponse | undefined, action: string): void {
    if (res?.status !== 200 || Number(res?.body?.code) !== 200) {
        const msg = res?.body?.message || res?.body?.msg
        throw new Error(`${action}失败（${res?.body?.code ?? res?.status}${msg ? '：' + msg : ''}）`)
    }
}

function toPlaylist(p: any): NcmPlaylist {
    return {
        id: String(p.id),
        name: typeof p.name === 'string' ? p.name : '',
        coverUrl: toHttps(p.coverImgUrl) ?? '',
        trackCount: Number(p.trackCount ?? 0) || 0,
        specialType: Number(p.specialType ?? 0) || 0,
        ...(p.creator?.nickname ? { creator: String(p.creator.nickname) } : {}),
        ...(typeof p.description === 'string' && p.description ? { description: p.description } : {}),
        ...(Array.isArray(p.tags) ? { tags: p.tags.map((t: unknown) => String(t)) } : {}),
        ...(p.subscribed != null ? { subscribed: Boolean(p.subscribed) } : {}),
    }
}

export interface UserPlaylistGroups {
    liked: NcmPlaylist[]
    created: NcmPlaylist[]
    collected: NcmPlaylist[]
}

export async function fetchUserPlaylistGroups(uid: string | number): Promise<UserPlaylistGroups> {
    const id = String(uid ?? '').trim()
    if (!id) throw new Error('缺少用户 ID，无法获取歌单')
    const [createdRes, collectedRes] = await Promise.all([
        call('user_playlist_create', { uid: id, limit: 1000, offset: 0 }),
        call('user_playlist_collect', { uid: id, limit: 1000, offset: 0 }),
    ])
    assertOk(createdRes, '获取用户创建歌单')
    assertOk(collectedRes, '获取用户收藏歌单')

    const createdRaw: any[] = Array.isArray(createdRes?.body?.data?.playlist) ? createdRes.body.data.playlist : []
    const collectedRaw: any[] = Array.isArray(collectedRes?.body?.data?.playlist) ? collectedRes.body.data.playlist : []
    const created = createdRaw.filter((p) => p && p.id != null).map(toPlaylist)
    return {
        liked: created.filter((p) => p.specialType === 5),
        created: created.filter((p) => p.specialType !== 5),
        collected: collectedRaw.filter((p) => p && p.id != null).map(toPlaylist),
    }
}

export async function searchPlaylists(
    keyword: string,
    offset = 0,
    limit = 30,
): Promise<DiscoverPage> {
    const keywords = String(keyword ?? '').trim()
    if (!keywords) return { playlists: [], total: 0, more: false }
    const safeOffset = Math.max(0, Math.floor(offset) || 0)
    const safeLimit = Math.max(1, Math.min(Math.floor(limit) || 30, 50))
    const res = await call('search', {
        keywords,
        type: 1000,
        offset: safeOffset,
        limit: safeLimit,
    })
    assertOk(res, '搜索歌单')
    const raw: any[] = Array.isArray(res?.body?.result?.playlists) ? res.body.result.playlists : []
    const total = Number(res?.body?.result?.playlistCount ?? 0) || 0
    return {
        playlists: raw.filter((p) => p && p.id != null).map(toPlaylist),
        total,
        more: safeOffset + raw.length < total,
    }
}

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

export async function fetchAllPlaylistTracks(
    playlistId: string,
    shouldStop?: () => boolean,
): Promise<leafy.Plugin.Song[]> {
    const all: leafy.Plugin.Song[] = []
    let offset = 0
    for (;;) {
        if (shouldStop?.()) throw new Error('__cancelled__')
        const page = await fetchPlaylistTracks(playlistId, offset, PAGE_SIZE)
        all.push(...page.songs)
        offset += page.songs.length
        if (page.isEnd) break
    }
    return all
}

export async function fetchPlaylistCategories(): Promise<DiscoverCategories> {
    const res = await call('playlist_catlist', {})
    assertOk(res, '获取歌单分类')
    const categories = (res?.body?.categories ?? {}) as Record<string, string>
    const names = Object.keys(categories).sort((a, b) => Number(a) - Number(b)).map((k) => String(categories[k]))
    const sub: { name?: string; category?: number; hot?: boolean }[] = Array.isArray(res?.body?.sub) ? res.body.sub : []
    return {
        groups: names.map((name) => ({
            name,
            tags: sub.filter((s) => String(categories[String(s.category)]) === name)
                .map((s) => String(s.name ?? '')).filter(Boolean),
        })).filter((g) => g.tags.length > 0),
        hot: sub.filter((s) => s.hot && s.name).map((s) => String(s.name)),
    }
}

export async function fetchDiscoverPlaylists(
    cat = '全部',
    offset = 0,
    limit = DISCOVER_PAGE_SIZE,
): Promise<DiscoverPage> {
    const res = await call('top_playlist', {
        cat: cat || '全部',
        order: 'hot',
        offset: Math.max(0, Math.floor(offset) || 0),
        limit: Math.max(1, Math.min(Math.floor(limit) || DISCOVER_PAGE_SIZE, 50)),
    })
    assertOk(res, '获取曲风歌单')
    const raw: any[] = Array.isArray(res?.body?.playlists) ? res.body.playlists : []
    return {
        playlists: raw.filter((p) => p && p.id != null).map(toPlaylist),
        total: Number(res?.body?.total ?? 0) || 0,
        more: Boolean(res?.body?.more),
    }
}

export function parsePlaylistId(input: string): string | undefined {
    const text = String(input ?? '').trim()
    if (/^\d+$/.test(text)) return text
    const fromQuery = text.match(/[?&#]id=(\d+)/)
    if (fromQuery) return fromQuery[1]
    const fromPath = text.match(/playlist[/=](\d+)/)
    return fromPath?.[1]
}

export async function fetchPlaylistDetail(input: string): Promise<NcmPlaylist> {
    const id = parsePlaylistId(input)
    if (!id) throw new Error('无法从链接中识别歌单 ID，请粘贴歌单分享链接或纯数字 ID')
    const res = await call('playlist_detail', { id })
    assertOk(res, '获取歌单详情')
    const p = res?.body?.playlist
    if (!p?.id) throw new Error('歌单不存在或无法访问')
    return toPlaylist(p)
}

export async function subscribePlaylist(input: string): Promise<boolean> {
    const id = parsePlaylistId(input)
    if (!id) throw new Error('缺少歌单 ID')
    const res = await call('playlist_subscribe', { t: 1, id })
    assertOk(res, '收藏歌单')
    return true
}
