
import { call, type NcmResponse } from './ncm.ts'
import { toSong } from './mapper.ts'

const DAILY_PAGE_SIZE = 8
const NEWS_SONGS_PAGE_SIZE = 8
const CARD_PAGE_SIZE = 6
const LIST_LIMIT = 100
/** 快照缓存时长：翻页期间保持同一份数据；过期后重新拉取 */
const SNAPSHOT_TTL_MS = 5 * 60 * 1000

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

const ok = (res: NcmResponse | undefined): boolean =>
    res?.status === 200 && Number(res?.body?.code) === 200

/** 封面统一升 https，避免混合内容拦截；空值返回 undefined（调用方据此省略字段） */
const toHttps = (url: unknown): string | undefined =>
    typeof url === 'string' && url ? url.replace(/^http:\/\//, 'https://') : undefined


interface SnapshotEntry {
    at: number
    value: Promise<unknown>
}

const snapshots = new Map<string, SnapshotEntry>()

/**
 * 取近期快照。并发请求共用同一个 Promise；失败时立刻清掉，下一次重新拉取。
 * 只在插件进程内有效，不落盘。
 */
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

function resolvePaging(
    page: unknown,
    pageSize: unknown,
    fallbackSize: number,
    errors: PluginErrors,
): { page: number; pageSize: number } {
    const p = page === undefined ? 1 : Number(page)
    const size = pageSize === undefined ? fallbackSize : Number(pageSize)
    if (!Number.isInteger(p) || p < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1) throw new errors.BadRequest('分页参数 pageSize 不合法')
    return { page: p, pageSize: size }
}

/** 从完整列表切片出指定页；items 为空时 isEnd 必为 true（契约要求） */
function slicePage<T>(all: T[], page: number, pageSize: number): leafy.Plugin.PagedResult<T> {
    const start = (page - 1) * pageSize
    const items = all.slice(start, start + pageSize)
    return { items, isEnd: start + items.length >= all.length }
}


function toRecommendSong(song: leafy.Plugin.Song): leafy.Plugin.RecommendSongItem {
    return { ...song, meta: song.meta ?? {} }
}

function mapTracks(rawTracks: unknown): leafy.Plugin.Song[] {
    if (!Array.isArray(rawTracks)) return []
    return rawTracks
        .filter((t: any) => t && t.id != null && !(Number(t.st) < 0))
        .map((t: any) => toSong(t))
}

const TOP_PREVIEW_COUNT = 3

interface TopPreviewEntry {
    at: number
    value: Promise<leafy.Plugin.TopListSongPreview[]>
}

const topPreviewCache = new Map<string, TopPreviewEntry>()

/** 取榜单前几名歌曲预览（5 分钟缓存；失败时清掉缓存项便于下次重试） */
function cachedTopPreview(
    id: string,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListSongPreview[]> {
    const hit = topPreviewCache.get(id)
    if (hit && Date.now() - hit.at < SNAPSHOT_TTL_MS) return hit.value
    const value = loadTopPreview(id, errors)
    topPreviewCache.set(id, { at: Date.now(), value })
    void value.catch(() => {
        if (topPreviewCache.get(id)?.value === value) topPreviewCache.delete(id)
    })
    return value
}

async function loadTopPreview(
    id: string,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListSongPreview[]> {
    const res = await call('top_list', { id })
    if (!ok(res)) throw new errors.NetworkError('网易云排行榜曲目接口请求失败')
    const tracks = Array.isArray(res.body?.playlist?.tracks) ? res.body.playlist.tracks : []
    return tracks
        .filter((t: any) => t && t.id != null && !(Number(t.st) < 0))
        .slice(0, TOP_PREVIEW_COUNT)
        .map((t: any) => {
            const out: leafy.Plugin.TopListSongPreview = {
                pluginSongId: String(t.id),
                name: String(t.name ?? ''),
            }
            const singers = Array.isArray(t.ar)
                ? t.ar.map((a: any) => (typeof a?.name === 'string' ? a.name : '')).filter(Boolean)
                : []
            if (singers.length) out.singer = singers.join(' & ')
            const pic = toHttps(t.al?.picUrl)
            if (pic) out.pic = pic
            return out
        })
}

function legacyQualitySlot(slot: any): { br?: number; size: number; sr?: number } | null {
    if (!slot || typeof slot !== 'object') return null
    const size = Number(slot.size ?? 0)
    if (!(size > 0)) return null
    const br = Number(slot.bitrate ?? 0)
    const sr = Number(slot.sr ?? 0)
    return { ...(br > 0 ? { br } : {}), size, ...(sr > 0 ? { sr } : {}) }
}

function legacySongToRaw(song: any, fallbackPic?: unknown): any {
    const album = song.album && typeof song.album === 'object' ? { ...song.album } : {}
    if (!album.picUrl && typeof fallbackPic === 'string' && fallbackPic) album.picUrl = fallbackPic
    return {
        id: song.id,
        name: song.name,
        alia: Array.isArray(song.alias) ? song.alias : undefined,
        ar: Array.isArray(song.artists) ? song.artists : undefined,
        al: album,
        dt: song.duration,
        fee: song.fee,
        cd: song.disc,
        no: song.no,
        publishTime: song.publishTime ?? album.publishTime,
        originCoverType: song.originCoverType,
        l: legacyQualitySlot(song.lMusic),
        m: legacyQualitySlot(song.mMusic),
        h: legacyQualitySlot(song.hMusic),
        sq: legacyQualitySlot(song.sqMusic),
        hr: legacyQualitySlot(song.hrMusic),
    }
}


async function loadDaily(errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cachedSnapshot('netease:daily', async () => {
        const res = await call('recommend_songs', {})
        if (!ok(res)) throw new errors.NetworkError('网易云每日推荐接口请求失败')
        const data = res.body?.data ?? {}
        const rawSongs: any[] = Array.isArray(data.dailySongs) ? data.dailySongs : []

        // recommendReasons 与 dailySongs 并列返回，按 songId 关联；不命中就没有推荐理由
        const reasonBySong = new Map<string, string>()
        for (const item of Array.isArray(data.recommendReasons) ? data.recommendReasons : []) {
            const id = item?.songId
            const reason = typeof item?.reason === 'string' ? item.reason.trim() : ''
            if (id != null && reason) reasonBySong.set(String(id), reason)
        }

        return rawSongs
            .filter((raw: any) => raw && raw.id != null)
            .map((raw: any) => {
                const item = toRecommendSong(toSong(raw))
                const reason = reasonBySong.get(String(raw.id))
                if (reason) item.reason = reason
                return item
            })
    })
}

async function loadRecommendPlaylists(errors: PluginErrors): Promise<leafy.Plugin.RecommendPlaylistSummary[]> {
    return cachedSnapshot('netease:playlists', async () => {
        const res = await call('personalized', { limit: LIST_LIMIT })
        if (!ok(res)) throw new errors.NetworkError('网易云推荐歌单接口请求失败')
        const raw: any[] = Array.isArray(res.body?.result) ? res.body.result : []
        return raw
            .filter((p: any) => p && p.id != null)
            .map((p: any) => {
                const out: leafy.Plugin.RecommendPlaylistSummary = {
                    pluginPlaylistId: String(p.id),
                    name: String(p.name ?? ''),
                }
                const pic = toHttps(p.picUrl)
                if (pic) out.pic = pic
                const trackCount = Number(p.trackCount ?? 0)
                if (trackCount > 0) out.trackCount = trackCount
                const playCount = Number(p.playCount ?? 0)
                if (playCount > 0) out.playCount = playCount
                return out
            })
    })
}

async function loadRecommendNewSongs(errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cachedSnapshot('netease:newsongs', async () => {
        const res = await call('personalized_newsong', { limit: LIST_LIMIT })
        if (!ok(res)) throw new errors.NetworkError('网易云推荐新歌接口请求失败')
        const raw: any[] = Array.isArray(res.body?.result) ? res.body.result : []
        return raw
            .filter((item: any) => item && item.song && item.song.id != null)
            .map((item: any) => toRecommendSong(toSong(legacySongToRaw(item.song, item.picUrl))))
    })
}

async function loadTopLists(errors: PluginErrors): Promise<leafy.Plugin.TopListSummary[]> {
    return cachedSnapshot('netease:toplists', async () => {
        const res = await call('toplist', {})
        if (!ok(res)) throw new errors.NetworkError('网易云排行榜接口请求失败')
        const raw: any[] = Array.isArray(res.body?.list) ? res.body.list : []
        return raw
            .filter((t: any) => t && t.id != null)
            .map((t: any) => {
                const out: leafy.Plugin.TopListSummary = {
                    pluginTopListId: String(t.id),
                    name: String(t.name ?? ''),
                }
                const pic = toHttps(t.coverImgUrl)
                if (pic) out.pic = pic
                if (typeof t.description === 'string' && t.description) out.description = t.description
                if (typeof t.updateFrequency === 'string' && t.updateFrequency) {
                    out.updateFrequency = t.updateFrequency
                }
                const trackCount = Number(t.trackCount ?? 0)
                if (trackCount > 0) out.trackCount = trackCount
                return out
            })
    })
}


async function fetchPlaylistDetail(
    input: leafy.Plugin.RecommendPlaylistSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.RecommendPlaylistDetail> {
    const id = typeof input?.pluginPlaylistId === 'string' ? input.pluginPlaylistId.trim() : ''
    if (!id) throw new errors.BadRequest('缺少歌单标识')

    const res = await call('playlist_detail', { id })
    if (!ok(res)) throw new errors.NetworkError('网易云歌单详情接口请求失败')
    const p = res.body?.playlist
    if (!p || typeof p !== 'object') throw new errors.UnavailableError('该歌单不存在或已下架')

    const creator = p.creator && typeof p.creator === 'object' ? p.creator : {}
    const detail: leafy.Plugin.RecommendPlaylistDetail = {
        pluginPlaylistId: String(p.id ?? id),
        name: String(p.name ?? input?.name ?? ''),
        songs: mapTracks(p.tracks),
    }

    const pic = toHttps(p.coverImgUrl)
    if (pic) detail.pic = pic
    if (typeof p.description === 'string' && p.description) detail.description = p.description
    if (typeof creator.nickname === 'string' && creator.nickname) detail.creator = creator.nickname
    const avatar = toHttps(creator.avatarUrl)
    if (avatar) detail.creatorAvatar = avatar
    const trackCount = Number(p.trackCount ?? 0)
    if (trackCount > 0) detail.trackCount = trackCount
    const playCount = Number(p.playCount ?? 0)
    if (playCount > 0) detail.playCount = playCount
    const tags = Array.isArray(p.tags)
        ? p.tags.filter((t: any) => typeof t === 'string' && t)
        : []
    if (tags.length) detail.tags = tags
    return detail
}

async function fetchTopListDetail(
    input: leafy.Plugin.TopListSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListDetail> {
    const id = typeof input?.pluginTopListId === 'string' ? input.pluginTopListId.trim() : ''
    if (!id) throw new errors.BadRequest('缺少榜单标识')

    const res = await call('top_list', { id })
    if (!ok(res)) throw new errors.NetworkError('网易云排行榜详情接口请求失败')
    const p = res.body?.playlist
    if (!p || typeof p !== 'object') throw new errors.UnavailableError('该榜单不存在或已下架')

    const detail: leafy.Plugin.TopListDetail = {
        pluginTopListId: String(p.id ?? id),
        name: String(p.name ?? input?.name ?? ''),
        songs: mapTracks(p.tracks),
    }

    const pic = toHttps(p.coverImgUrl)
    if (pic) detail.pic = pic
    if (typeof p.description === 'string' && p.description) detail.description = p.description
    const frequency =
        typeof p.updateFrequency === 'string' && p.updateFrequency
            ? p.updateFrequency
            : input?.updateFrequency
    if (typeof frequency === 'string' && frequency) detail.updateFrequency = frequency
    if (typeof input?.group === 'string' && input.group) detail.group = input.group
    const trackCount = Number(p.trackCount ?? 0)
    if (trackCount > 0) detail.trackCount = trackCount
    return detail
}


export function registerRecommendCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getRecommendDaily', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, DAILY_PAGE_SIZE, errors)
        return slicePage(await loadDaily(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getRecommendPlaylists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        return slicePage(await loadRecommendPlaylists(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand(
        'getRecommendPlaylistDetail',
        async ({ playlist }: PlaylistDetailArgs = {}) => fetchPlaylistDetail(playlist, errors),
    )

    ctx.registerCommand('getRecommendNewSongs', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, NEWS_SONGS_PAGE_SIZE, errors)
        return slicePage(await loadRecommendNewSongs(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopLists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        const result = slicePage(await loadTopLists(errors), paging.page, paging.pageSize)
        // 榜单前几名歌曲预览只对当前页按需补齐（toplist 接口本身不带 tracks）；
        // 预览只是卡片封面拼贴的增强，单张失败时省略字段、退回榜单自带封面。
        await Promise.all(
            result.items.map(async (item) => {
                try {
                    const topSongs = await cachedTopPreview(item.pluginTopListId, errors)
                    if (topSongs.length) item.topSongs = topSongs
                } catch {
                }
            }),
        )
        return result
    })

    ctx.registerCommand(
        'getTopListDetail',
        async ({ topList }: TopListDetailArgs = {}) => fetchTopListDetail(topList, errors),
    )
}
