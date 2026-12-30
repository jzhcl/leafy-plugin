
import {
    everydayRecommend,
    newSongPublish,
    playlistDetail,
    playlistTrackAll,
    rankAudio,
    rankInfo,
    rankList,
    specialRecommend,
} from './api.ts'
import { toSong } from './mapper.ts'
import { resolveImage } from './utils/url.ts'

const DAILY_PAGE_SIZE = 8
const NEWS_SONGS_PAGE_SIZE = 8
const CARD_PAGE_SIZE = 6
const SNAPSHOT_TTL_MS = 5 * 60 * 1000
const RANK_DETAIL_PAGE_SIZE = 100
const PLAYLIST_DETAIL_PAGE_SIZE = 300
const TOP_PREVIEW_COUNT = 3
const MAX_DETAIL_PAGES = 60

interface PagingArgs {
    page?: number
    pageSize?: number
}

interface PlaylistDetailArgs {
    playlist?: leafy.Plugin.RecommendPlaylistSummary
}

interface TopListDetailArgs {
    topList?: leafy.Plugin.TopListSummary
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim())
const num = (value: unknown): number => {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

const RANK_GROUPS: Record<number, string> = {
    1: '热门',
    2: '地区',
    3: '特色',
    4: '全球',
    5: '曲风',
}


interface SnapshotEntry {
    at: number
    value: Promise<unknown>
}

const snapshots = new Map<string, SnapshotEntry>()

function cachedSnapshot<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = snapshots.get(key)
    if (hit && Date.now() - hit.at < SNAPSHOT_TTL_MS) return hit.value as Promise<T>
    const value = load()
    snapshots.set(key, { at: Date.now(), value })
    void value.catch(() => {
        if (snapshots.get(key)?.value === value) snapshots.delete(key)
    })
    return value
}

function resolvePaging(page: unknown, pageSize: unknown, fallbackSize: number, errors: PluginErrors): { page: number; pageSize: number } {
    const p = page === undefined ? 1 : Number(page)
    const size = pageSize === undefined ? fallbackSize : Number(pageSize)
    if (!Number.isInteger(p) || p < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1 || size > 100) throw new errors.BadRequest('分页参数 pageSize 不合法')
    return { page: p, pageSize: size }
}

function slicePage<T>(all: T[], page: number, pageSize: number): leafy.Plugin.PagedResult<T> {
    const start = (page - 1) * pageSize
    const items = all.slice(start, start + pageSize)
    return { items, isEnd: items.length === 0 || start + items.length >= all.length }
}

function toRecommendSong(song: leafy.Plugin.Song | null): leafy.Plugin.RecommendSongItem | null {
    if (!song) return null
    return { ...song, meta: song.meta ?? {} }
}

function readDailyReason(raw: any): string {
    for (const field of ['rec_sub_copy_write', 'rank_label', 'rec_copy_write'] as const) {
        const text = trimmed(raw?.[field])
        if (text) return text
    }
    return ''
}

async function call<T>(promise: Promise<T>, fallbackMessage: string, errors: PluginErrors): Promise<T> {
    try {
        return await promise
    } catch {
        throw new errors.NetworkError(fallbackMessage)
    }
}


async function loadDailySongs(errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cachedSnapshot('kugou:daily', async () => {
        const res = await call(everydayRecommend(), '酷狗音乐每日推荐接口请求失败', errors)
        const list: any[] = Array.isArray(res.body?.data?.song_list) ? res.body.data.song_list : []
        return list
            .map((raw) => {
                const item = toRecommendSong(toSong(raw))
                if (!item) return null
                const reason = readDailyReason(raw)
                if (reason) item.reason = reason
                return item
            })
            .filter((x): x is leafy.Plugin.RecommendSongItem => x !== null)
    })
}


async function loadNewSongsPage(
    page: number,
    pageSize: number,
    errors: PluginErrors,
): Promise<leafy.Plugin.PagedResult<leafy.Plugin.RecommendSongItem>> {
    const res = await call(newSongPublish({ page, pagesize: pageSize }), '酷狗音乐新歌速递接口请求失败', errors)
    const body = res.body ?? {}
    const raw: any[] = Array.isArray(body.data) ? body.data : []
    const items = raw.map((r) => toRecommendSong(toSong(r))).filter((x): x is leafy.Plugin.RecommendSongItem => x !== null)
    const total = num(body.total)
    const isEnd = items.length === 0 || (total > 0 ? page * pageSize >= total : items.length < pageSize)
    return { items, isEnd }
}


function mapRecommendPlaylist(raw: any): leafy.Plugin.RecommendPlaylistSummary | null {
    if (!raw || typeof raw !== 'object') return null
    const id = trimmed(raw.global_collection_id) || trimmed(raw.specialid)
    if (!id) return null
    const out: leafy.Plugin.RecommendPlaylistSummary = {
        pluginPlaylistId: id,
        name: trimmed(raw.specialname) || '酷狗歌单',
    }
    const pic = resolveImage(raw.imgurl || raw.flexible_cover || raw.pic, 300)
    if (pic) out.pic = pic
    const description = trimmed(raw.intro)
    if (description) out.description = description
    const creator = trimmed(raw.nickname)
    if (creator) out.creator = creator
    const trackCount = num(raw.songcount ?? raw.percount ?? raw.count)
    if (trackCount > 0) out.trackCount = Math.round(trackCount)
    const playCount = num(raw.play_count ?? raw.playcount)
    if (playCount > 0) out.playCount = Math.round(playCount)
    const tags: string[] = Array.isArray(raw.tags)
        ? raw.tags.map((t: any) => trimmed(t?.tag_name ?? t?.name)).filter((t: string): t is string => Boolean(t))
        : []
    if (tags.length) out.tags = tags
    return out
}

async function loadRecommendPlaylists(errors: PluginErrors): Promise<leafy.Plugin.RecommendPlaylistSummary[]> {
    return cachedSnapshot('kugou:recplaylists', async () => {
        const res = await call(specialRecommend({ page: 1, pagesize: 40 }), '酷狗音乐推荐歌单接口请求失败', errors)
        const raw: any[] = Array.isArray(res.body?.data?.special_list) ? res.body.data.special_list : []
        return raw.map(mapRecommendPlaylist).filter((x): x is leafy.Plugin.RecommendPlaylistSummary => x !== null)
    })
}


async function fetchRecommendPlaylistDetail(
    input: leafy.Plugin.RecommendPlaylistSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.RecommendPlaylistDetail> {
    const id = trimmed(input?.pluginPlaylistId)
    if (!id) throw new errors.BadRequest('缺少歌单标识')

    const detailRes = await call(playlistDetail(id), '酷狗音乐歌单详情接口请求失败', errors)
    const info: any = Array.isArray(detailRes.body?.data) ? detailRes.body.data[0] : null
    if (!info || typeof info !== 'object') throw new errors.UnavailableError('该歌单不存在或已下架')

    const songs: leafy.Plugin.Song[] = []
    let total = num(info.count)
    for (let page = 1; page <= MAX_DETAIL_PAGES; page++) {
        const res = await call(
            playlistTrackAll({ id, page, pagesize: PLAYLIST_DETAIL_PAGE_SIZE }),
            '酷狗音乐歌单曲目接口请求失败',
            errors,
        )
        const data = res.body?.data ?? {}
        const raw: any[] = Array.isArray(data.songs) ? data.songs : []
        for (const s of raw) {
            const song = toSong(s)
            if (song) songs.push(song)
        }
        if (total <= 0) total = num(data.count)
        if (raw.length === 0) break
        if (total > 0 && songs.length >= total) break
        if (raw.length < PLAYLIST_DETAIL_PAGE_SIZE) break
    }

    const detail: leafy.Plugin.RecommendPlaylistDetail = {
        pluginPlaylistId: id,
        name: trimmed(info.name) || trimmed(input?.name) || '酷狗歌单',
        songs,
    }
    const pic = resolveImage(info.pic || info.imgurl, 300) ?? (typeof input?.pic === 'string' ? input.pic : undefined)
    if (pic) detail.pic = pic
    const description = trimmed(info.intro) || trimmed(input?.description)
    if (description) detail.description = description
    const creator = trimmed(info.list_create_username) || trimmed(input?.creator)
    if (creator) detail.creator = creator
    const avatar = resolveImage(info.create_user_pic, 100) ?? (typeof input?.creatorAvatar === 'string' ? input.creatorAvatar : undefined)
    if (avatar) detail.creatorAvatar = avatar
    if (total > 0) detail.trackCount = Math.round(total)
    const playCount = num(info.play_count ?? info.playcount ?? info.play_cnt) || (typeof input?.playCount === 'number' ? input.playCount : 0)
    if (playCount > 0) detail.playCount = Math.round(playCount)
    const tags: string[] = Array.isArray(info.musiclib_tags)
        ? info.musiclib_tags.map((t: any) => trimmed(t?.tag_name)).filter((t: string): t is string => Boolean(t))
        : []
    if (!tags.length && typeof info.tags === 'string') {
        for (const t of info.tags.split(/[,，]/)) {
            const text = t.trim()
            if (text) tags.push(text)
        }
    }
    if (!tags.length && Array.isArray(input?.tags)) {
        for (const t of input.tags) if (typeof t === 'string' && t.trim()) tags.push(t.trim())
    }
    if (tags.length) detail.tags = tags
    return detail
}


function mapTopPreviews(raw: unknown): leafy.Plugin.TopListSongPreview[] {
    if (!Array.isArray(raw)) return []
    const out: leafy.Plugin.TopListSongPreview[] = []
    for (const p of raw) {
        if (out.length >= TOP_PREVIEW_COUNT) break
        if (!p || typeof p !== 'object') continue
        const id = trimmed(p.album_audio_id)
        if (!id) continue
        const item: leafy.Plugin.TopListSongPreview = {
            pluginSongId: id,
            name: trimmed(p.name) || trimmed(p.songname),
        }
        const singer = trimmed(p.author) || trimmed(p.author_name)
        if (singer) item.singer = singer
        const pic = resolveImage(p.trans_param?.union_cover, 300)
        if (pic) item.pic = pic
        out.push(item)
    }
    return out
}

function mapTopListSummary(raw: any): leafy.Plugin.TopListSummary | null {
    if (!raw || typeof raw !== 'object') return null
    const id = trimmed(raw.rankid)
    if (!id) return null
    const out: leafy.Plugin.TopListSummary = {
        pluginTopListId: id,
        name: trimmed(raw.rankname) || '酷狗榜单',
    }
    const pic = resolveImage(raw.album_img_9 || raw.imgurl || raw.img_9, 300)
    if (pic) out.pic = pic
    const intro = trimmed(raw.intro)
    if (intro) out.description = intro
    const freq = trimmed(raw.update_frequency)
    if (freq) out.updateFrequency = freq
    const group = RANK_GROUPS[num(raw.classify)]
    if (group) out.group = group
    const topSongs = mapTopPreviews(raw.songinfo)
    if (topSongs.length) out.topSongs = topSongs
    return out
}

/** 榜单原始信息（含 songinfo 预览）；getTopLists 与 getTopListDetail 共用同一份快照 */
async function loadRankRaw(errors: PluginErrors): Promise<{ summaries: leafy.Plugin.TopListSummary[]; raw: any[] }> {
    const raw = await cachedSnapshot('kugou:ranks', async () => {
        const res = await call(rankList(1), '酷狗音乐排行榜接口请求失败', errors)
        const info: any[] = Array.isArray(res.body?.data?.info) ? res.body.data.info : []
        return info
    })
    const summaries = (raw as any[]).map(mapTopListSummary).filter((x): x is leafy.Plugin.TopListSummary => x !== null)
    return { summaries, raw: raw as any[] }
}

async function fetchTopListDetail(
    input: leafy.Plugin.TopListSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListDetail> {
    const idText = trimmed(input?.pluginTopListId)
    if (!idText) throw new errors.BadRequest('缺少榜单标识')
    if (!/^\d+$/.test(idText)) throw new errors.BadRequest('榜单标识不合法')

    const { raw } = await loadRankRaw(errors)
    let info: any = raw.find((r) => trimmed(r?.rankid) === idText) ?? null
    if (!info) {
        const fallback = await call(rankInfo(idText), '酷狗音乐榜单详情接口请求失败', errors)
        info = fallback.body?.data ?? null
    }
    if (!info || typeof info !== 'object') throw new errors.UnavailableError('该榜单不存在或已下架')

    const songs: leafy.Plugin.Song[] = []
    let total = 0
    for (let page = 1; page <= MAX_DETAIL_PAGES; page++) {
        const res = await call(
            rankAudio({ rankid: idText, page, pagesize: RANK_DETAIL_PAGE_SIZE }),
            '酷狗音乐榜单歌曲接口请求失败',
            errors,
        )
        const body = res.body ?? {}
        const data = body.data ?? {}
        total = num(body.total) || num(data.total) || total
        const rawSongs: any[] = Array.isArray(data.songlist) ? data.songlist : []
        for (const s of rawSongs) {
            const song = toSong(s)
            if (song) songs.push(song)
        }
        if (rawSongs.length === 0) break
        if (total > 0 && songs.length >= total) break
        if (rawSongs.length < RANK_DETAIL_PAGE_SIZE) break
    }

    const detail: leafy.Plugin.TopListDetail = {
        pluginTopListId: idText,
        name: trimmed(info.rankname) || trimmed(input?.name) || '酷狗榜单',
        songs,
    }
    const pic = resolveImage(info.album_img_9 || info.imgurl || info.img_9, 300) ?? (typeof input?.pic === 'string' ? input.pic : undefined)
    if (pic) detail.pic = pic
    const intro = trimmed(info.intro) || trimmed(input?.description)
    if (intro) detail.description = intro
    const freq = trimmed(info.update_frequency) || trimmed(input?.updateFrequency)
    if (freq) detail.updateFrequency = freq
    const group = trimmed(input?.group) || RANK_GROUPS[num(info.classify)]
    if (group) detail.group = group
    if (total > 0) detail.trackCount = Math.round(total)
    const topSongs = mapTopPreviews(info.songinfo)
    if (topSongs.length) detail.topSongs = topSongs
    return detail
}


export function registerRecommendCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getRecommendDaily', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, DAILY_PAGE_SIZE, errors)
        return slicePage(await loadDailySongs(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getRecommendPlaylists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        return slicePage(await loadRecommendPlaylists(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getRecommendPlaylistDetail', async ({ playlist }: PlaylistDetailArgs = {}) =>
        fetchRecommendPlaylistDetail(playlist, errors),
    )

    ctx.registerCommand('getRecommendNewSongs', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, NEWS_SONGS_PAGE_SIZE, errors)
        return loadNewSongsPage(paging.page, paging.pageSize, errors)
    })

    ctx.registerCommand('getTopLists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        const { summaries } = await loadRankRaw(errors)
        return slicePage(summaries, paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopListDetail', async ({ topList }: TopListDetailArgs = {}) =>
        fetchTopListDetail(topList, errors),
    )
}
