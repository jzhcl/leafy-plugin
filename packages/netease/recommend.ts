import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { call, type NcmResponse } from './ncm.ts'
import { toSong } from './mapper.ts'

const DAILY_PAGE_SIZE = 8
const NEWS_SONGS_PAGE_SIZE = 8
const CARD_PAGE_SIZE = 6
const LIST_LIMIT = 100
const TOP_PREVIEW_COUNT = 3

const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const CACHE_VERSION = 1
const CACHE_FILE = 'recommend-cache.json'
const DAILY_HOUR_MS = 6 * 60 * 60 * 1000
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

type Fetch = (moduleName: string, query?: Record<string, unknown>) => Promise<NcmResponse>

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

interface CacheEntry {
    at: number
    expireAt: number
    value: unknown
    parentKey?: string
    parentAt?: number
}

let cacheFile = ''
let entries = new Map<string, CacheEntry>()
let loaded = false
let dirty = false
let flushQueued = false
let generation = 0
let logger: PluginLogger | undefined
const inflight = new Map<string, Promise<unknown>>()
const log = (level: 'info' | 'warn' | 'debug', text: string): void => logger?.[level](text)
const minutesLeft = (ms: number): number => Math.max(0, Math.round(ms / 60000))

/** 每日推荐按北京时间 06:00 换当日快照，切点取写入时刻之后的第一个 06:00 */
function dailyExpireAt(at: number): number {
    const local = at + TZ_OFFSET_MS
    const target = Math.floor(local / DAY_MS) * DAY_MS + DAILY_HOUR_MS
    return (target > local ? target : target + DAY_MS) - TZ_OFFSET_MS
}

function loadCacheFile(): void {
    if (loaded) return
    loaded = true
    if (!cacheFile) return
    try {
        const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'))
        if (parsed?.version !== CACHE_VERSION || !parsed.entries || typeof parsed.entries !== 'object') return
        for (const [key, raw] of Object.entries(parsed.entries)) {
            if (raw && typeof raw === 'object' &&
                typeof (raw as CacheEntry).at === 'number' &&
                typeof (raw as CacheEntry).expireAt === 'number') {
                entries.set(key, raw as CacheEntry)
            }
        }
    } catch {
    }
}

function flushCache(): void {
    if (!dirty || !cacheFile) return
    dirty = false
    try {
        mkdirSync(join(cacheFile, '..'), { recursive: true })
        const tmp = `${cacheFile}.${process.pid}.tmp`
        writeFileSync(tmp, JSON.stringify({ version: CACHE_VERSION, entries: Object.fromEntries(entries) }) + '\n', 'utf8')
        renameSync(tmp, cacheFile)
    } catch (err) {
        log('warn', `推荐缓存写盘失败：${String((err as Error)?.message ?? err)}`)
    }
}

function schedulePersist(): void {
    dirty = true
    if (flushQueued) return
    flushQueued = true
    queueMicrotask(() => {
        flushQueued = false
        flushCache()
    })
}

/** 清掉全部推荐缓存（含详情），供登录态变化时调用 */
export function clearRecommendCache(): void {
    const removed = entries.size
    generation++
    loaded = true
    entries.clear()
    inflight.clear()
    dirty = false
    if (cacheFile) {
        try { rmSync(cacheFile, { force: true }) } catch {}
    }
    log('info', `推荐缓存已清除（${removed} 项）`)
}

function isFresh(entry: CacheEntry, now: number): boolean {
    return now < entry.expireAt
}

async function cached<T>(
    key: string,
    expireAtOf: (at: number) => number,
    load: () => Promise<T>,
): Promise<T> {
    loadCacheFile()
    const gen = generation
    const now = Date.now()
    const hit = entries.get(key)
    if (hit && isFresh(hit, now)) {
        log('debug', `推荐缓存命中 ${key}（剩余 ${minutesLeft(hit.expireAt - now)} 分钟）`)
        return hit.value as T
    }
    const pending = inflight.get(key)
    if (pending) return pending as Promise<T>

    const task = load().then(
        (value) => {
            if (gen === generation) {
                const at = Date.now()
                const expireAt = expireAtOf(at)
                entries.set(key, { at, expireAt, value })
                schedulePersist()
                log('debug', `推荐缓存回源 ${key}（有效 ${minutesLeft(expireAt - at)} 分钟）`)
            }
            return value
        },
        (err: unknown) => {
            if (gen === generation) {
                entries.delete(key)
                schedulePersist()
            }
            throw err
        },
    ).finally(() => {
        if (inflight.get(key) === task) inflight.delete(key)
    })
    inflight.set(key, task)
    return task as Promise<T>
}

/** 详情缓存以父级摘要列表的有效期为寿命：父级刷新或过期时自动失效 */
async function cachedDetail<T>(
    key: string,
    parentKey: string,
    load: () => Promise<T>,
): Promise<T> {
    loadCacheFile()
    const gen = generation
    const now = Date.now()
    const hit = entries.get(key)
    const parent = entries.get(parentKey)
    if (hit && parent && hit.parentAt === parent.at && isFresh(parent, now)) {
        log('debug', `详情缓存命中 ${key}（父级 ${parentKey} 未过期）`)
        return hit.value as T
    }
    const pending = inflight.get(key)
    if (pending) return pending as Promise<T>

    const task = load().then(
        (value) => {
            const curParent = entries.get(parentKey)
            if (gen === generation && curParent && isFresh(curParent, Date.now())) {
                entries.set(key, {
                    at: Date.now(),
                    expireAt: curParent.expireAt,
                    value,
                    parentKey,
                    parentAt: curParent.at,
                })
                schedulePersist()
                log('debug', `详情缓存回源 ${key}（随 ${parentKey} 到期）`)
            }
            return value
        },
        (err: unknown) => {
            if (gen === generation) {
                entries.delete(key)
                schedulePersist()
            }
            throw err
        },
    ).finally(() => {
        if (inflight.get(key) === task) inflight.delete(key)
    })
    inflight.set(key, task)
    return task as Promise<T>
}

const ok = (res: NcmResponse | undefined): boolean =>
    res?.status === 200 && Number(res?.body?.code) === 200

/** 封面统一升 https，避免混合内容拦截；空值返回 undefined（调用方据此省略字段） */
const toHttps = (url: unknown): string | undefined =>
    typeof url === 'string' && url ? url.replace(/^http:\/\//, 'https://') : undefined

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

/** 取榜单前几名歌曲预览（与排行榜列表共用 6 小时缓存） */
function cachedTopPreview(
    id: string,
    fetchFn: Fetch,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListSongPreview[]> {
    const key = `topPreview:${id}`
    return cached(key, (at) => at + CACHE_TTL_MS, () => loadTopPreview(id, fetchFn, errors))
}

async function loadTopPreview(
    id: string,
    fetchFn: Fetch,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListSongPreview[]> {
    const res = await fetchFn('top_list', { id })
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

async function loadDaily(fetchFn: Fetch, errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cached('daily', dailyExpireAt, async () => {
        const res = await fetchFn('recommend_songs', {})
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

async function loadRecommendPlaylists(fetchFn: Fetch, errors: PluginErrors): Promise<leafy.Plugin.RecommendPlaylistSummary[]> {
    return cached('playlists', (at) => at + CACHE_TTL_MS, async () => {
        const res = await fetchFn('personalized', { limit: LIST_LIMIT })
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

async function loadRecommendNewSongs(fetchFn: Fetch, errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cached('newsongs', (at) => at + CACHE_TTL_MS, async () => {
        const res = await fetchFn('personalized_newsong', { limit: LIST_LIMIT })
        if (!ok(res)) throw new errors.NetworkError('网易云推荐新歌接口请求失败')
        const raw: any[] = Array.isArray(res.body?.result) ? res.body.result : []
        return raw
            .filter((item: any) => item && item.song && item.song.id != null)
            .map((item: any) => toRecommendSong(toSong(legacySongToRaw(item.song, item.picUrl))))
    })
}

async function loadTopLists(fetchFn: Fetch, errors: PluginErrors): Promise<leafy.Plugin.TopListSummary[]> {
    return cached('toplists', (at) => at + CACHE_TTL_MS, async () => {
        const res = await fetchFn('toplist', {})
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
    fetchFn: Fetch,
    errors: PluginErrors,
): Promise<leafy.Plugin.RecommendPlaylistDetail> {
    const id = typeof input?.pluginPlaylistId === 'string' ? input.pluginPlaylistId.trim() : ''
    if (!id) throw new errors.BadRequest('缺少歌单标识')

    return cachedDetail(`playlistDetail:${id}`, 'playlists', async () => {
        const res = await fetchFn('playlist_detail', { id })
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
    })
}

async function fetchTopListDetail(
    input: leafy.Plugin.TopListSummary | undefined,
    fetchFn: Fetch,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListDetail> {
    const id = typeof input?.pluginTopListId === 'string' ? input.pluginTopListId.trim() : ''
    if (!id) throw new errors.BadRequest('缺少榜单标识')

    return cachedDetail(`topListDetail:${id}`, 'toplists', async () => {
        const res = await fetchFn('top_list', { id })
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
    })
}

export function registerRecommendCommands(ctx: PluginContext, fetchFn: Fetch = call): void {
    const errors = ctx.sdk.errors
    logger = ctx.logger
    generation++
    inflight.clear()
    cacheFile = join(ctx.dataDirPath, CACHE_FILE)
    loaded = false
    entries = new Map()

    ctx.registerCommand('getRecommendDaily', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, DAILY_PAGE_SIZE, errors)
        return slicePage(await loadDaily(fetchFn, errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getRecommendPlaylists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        return slicePage(await loadRecommendPlaylists(fetchFn, errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand(
        'getRecommendPlaylistDetail',
        async ({ playlist }: PlaylistDetailArgs = {}) => fetchPlaylistDetail(playlist, fetchFn, errors),
    )

    ctx.registerCommand('getRecommendNewSongs', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, NEWS_SONGS_PAGE_SIZE, errors)
        return slicePage(await loadRecommendNewSongs(fetchFn, errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopLists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        const result = slicePage(await loadTopLists(fetchFn, errors), paging.page, paging.pageSize)
        // 榜单前几名歌曲预览只对当前页按需补齐（toplist 接口本身不带 tracks）；
        // 预览只是卡片封面拼贴的增强，单张失败时省略字段、退回榜单自带封面。
        await Promise.all(
            result.items.map(async (item) => {
                try {
                    const topSongs = await cachedTopPreview(item.pluginTopListId, fetchFn, errors)
                    if (topSongs.length) item.topSongs = topSongs
                } catch {
                }
            }),
        )
        return result
    })

    ctx.registerCommand(
        'getTopListDetail',
        async ({ topList }: TopListDetailArgs = {}) => fetchTopListDetail(topList, fetchFn, errors),
    )
}
