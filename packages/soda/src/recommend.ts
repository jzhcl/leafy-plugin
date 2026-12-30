
import { chartDetail, discoverMix, feedSongTab, playlistDetail } from './api.ts'
import { rawTrackFromFeedItem, toSong } from './mapper.ts'
import { resolveImage } from './utils/image.ts'

const DAILY_PAGE_SIZE = 8
const NEWS_SONGS_PAGE_SIZE = 8
const CARD_PAGE_SIZE = 6
const SNAPSHOT_TTL_MS = 5 * 60 * 1000
const PLAYLIST_PAGE_COUNT = 50
const MAX_PLAYLIST_PAGES = 20
const TOP_PREVIEW_COUNT = 3
const DISCOVER_CHANNEL_COUNT = 3
const DAILY_BATCH_COUNT = 3

const CHART_GROUP = '汽水官方榜'
const CHART_FREQUENCY = '每周四更新'

const NEW_SONGS_CHART_ID = '7060812597884869927'

interface BuiltinChart {
    id: string
    name: string
    description: string
    pic: string
    trackCount: number
}

const BUILTIN_CHARTS: BuiltinChart[] = [
    {
        id: '7036274230471712007',
        name: '热歌榜',
        description: '汽水音乐内每周热度最高的50首歌，每周四更新',
        pic: 'https://p3-luna.douyinpic.com/img/tos-cn-i-b829550vbb/d0d8d48461a62748e84689cdf049b19a.png~tplv-b829550vbb-resize:960:960.png',
        trackCount: 50,
    },
    {
        id: NEW_SONGS_CHART_ID,
        name: '新歌榜',
        description: '近期发行的热度最高的50首新歌，每周四更新',
        pic: 'https://p3-luna.douyinpic.com/img/tos-cn-i-b829550vbb/f12f7eb5b54d0899c7c724df009668a8.png~tplv-b829550vbb-resize:960:960.png',
        trackCount: 50,
    },
    {
        id: '7061475546400005410',
        name: '欧美榜',
        description: '汽水音乐内每周热度最高的50首外文歌曲，每周四更新',
        pic: 'https://p3-luna.douyinpic.com/img/tos-cn-i-b829550vbb/33747550ed5499b58feda42a21748637.png~tplv-b829550vbb-resize:960:960.png',
        trackCount: 50,
    },
    {
        id: '7415959718721494311',
        name: '音乐人歌曲榜',
        description: '抖音音乐人开放平台上传歌曲，综合每周站内热度进行排序展示',
        pic: 'https://p3-luna.douyinpic.com/img/tos-cn-v-2774c002/o8FQKiQQBxHWa2hzsBNAgYOX6iEHEAibADAbfB~tplv-b829550vbb-resize:960:960.png',
        trackCount: 25,
    },
]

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

const trimmed = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()

const num = (value: unknown): number => {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

const oneLine = (value: unknown): string => trimmed(value).replace(/\s+/g, ' ')


interface SnapshotEntry {
    at: number
    value: Promise<unknown>
}

const snapshots = new Map<string, SnapshotEntry>()

function cachedSnapshot<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = snapshots.get(key)
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>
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


async function loadDailySongs(errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cachedSnapshot('soda:daily', SNAPSHOT_TTL_MS, async () => {
        const outcomes = await Promise.allSettled(
            Array.from({ length: DAILY_BATCH_COUNT }, () => feedSongTab(10)),
        )
        const seen = new Set<string>()
        const out: leafy.Plugin.RecommendSongItem[] = []
        for (const outcome of outcomes) {
            if (outcome.status !== 'fulfilled') continue
            const items: any[] = Array.isArray(outcome.value?.items) ? outcome.value.items : []
            for (const item of items) {
                const song = toRecommendSong(toSong(rawTrackFromFeedItem(item)))
                if (!song || seen.has(song.pluginSongId)) continue
                seen.add(song.pluginSongId)
                out.push(song)
            }
        }
        if (out.length === 0) throw new errors.NetworkError('汽水音乐每日推荐接口请求失败')
        return out
    })
}


function mapPlaylistSummary(raw: any): leafy.Plugin.RecommendPlaylistSummary | null {
    if (!raw || typeof raw !== 'object') return null
    const id = trimmed(raw.id)
    if (!id || !/^\d+$/.test(id)) return null
    const summary: leafy.Plugin.RecommendPlaylistSummary = {
        pluginPlaylistId: id,
        name: trimmed(raw.title) || trimmed(raw.public_title) || '汽水歌单',
    }
    const pic = resolveImage(raw.url_cover, 300)
    if (pic) summary.pic = pic
    const description = oneLine(raw.desc)
    if (description) summary.description = description
    const count = num(raw.count_tracks) || num(raw.resource_cnt?.track_cnt)
    if (count > 0) summary.trackCount = Math.round(count)
    return summary
}

async function loadRecommendedPlaylists(errors: PluginErrors): Promise<leafy.Plugin.RecommendPlaylistSummary[]> {
    return cachedSnapshot('soda:recplaylists', SNAPSHOT_TTL_MS, async () => {
        const outcomes = await Promise.allSettled(
            Array.from({ length: DISCOVER_CHANNEL_COUNT }, (_, i) => discoverMix(i)),
        )
        const seen = new Set<string>()
        const out: leafy.Plugin.RecommendPlaylistSummary[] = []
        for (const outcome of outcomes) {
            if (outcome.status !== 'fulfilled') continue
            const blocks: any[] = Array.isArray(outcome.value?.inner_block) ? outcome.value.inner_block : []
            for (const block of blocks) {
                const resources: any[] = Array.isArray(block?.resources) ? block.resources : []
                for (const resource of resources) {
                    const summary = mapPlaylistSummary(resource?.entity?.playlist)
                    if (!summary || seen.has(summary.pluginPlaylistId)) continue
                    seen.add(summary.pluginPlaylistId)
                    out.push(summary)
                }
            }
        }
        if (out.length === 0) throw new errors.NetworkError('汽水音乐推荐歌单接口请求失败')
        return out
    })
}


async function fetchPlaylistDetail(
    input: leafy.Plugin.RecommendPlaylistSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.RecommendPlaylistDetail> {
    const id = trimmed(input?.pluginPlaylistId)
    if (!id) throw new errors.BadRequest('缺少歌单标识')
    if (!/^\d+$/.test(id)) throw new errors.BadRequest('歌单标识不合法')

    const songs: leafy.Plugin.Song[] = []
    const seenSongs = new Set<string>()
    let info: any = null
    let cursor = ''
    const usedCursors = new Set<string>()

    for (let pageNo = 0; pageNo < MAX_PLAYLIST_PAGES; pageNo++) {
        let res: any
        try {
            res = await playlistDetail(id, cursor, PLAYLIST_PAGE_COUNT)
        } catch {
            throw new errors.NetworkError('汽水音乐歌单详情接口请求失败')
        }
        if (res?.status_code !== undefined && Number(res.status_code) !== 0) {
            throw new errors.NetworkError('汽水音乐歌单详情接口请求失败')
        }
        if (!info) info = res?.playlist ?? null
        const resources: any[] = Array.isArray(res?.media_resources) ? res.media_resources : []
        for (const resource of resources) {
            const song = toSong(rawTrackFromFeedItem(resource))
            if (!song) continue
            if (seenSongs.has(song.pluginSongId)) continue
            seenSongs.add(song.pluginSongId)
            songs.push(song)
        }
        const more = res?.has_more === true
        const next = trimmed(res?.next_cursor)
        if (!more || !next || next === cursor || usedCursors.has(next)) break
        usedCursors.add(cursor)
        cursor = next
    }

    if (!info && songs.length === 0) throw new errors.UnavailableError('该歌单不存在或已下架')

    const detail: leafy.Plugin.RecommendPlaylistDetail = {
        pluginPlaylistId: id,
        name: trimmed(info?.title) || trimmed(info?.public_title) || trimmed(input?.name) || '汽水歌单',
        songs,
    }
    const pic = resolveImage(info?.url_cover, 300) ?? (typeof input?.pic === 'string' ? input.pic : undefined)
    if (pic) detail.pic = pic
    const description = oneLine(info?.desc) || trimmed(input?.description)
    if (description) detail.description = description
    if (typeof input?.creator === 'string' && input.creator) detail.creator = input.creator
    const trackCount = num(info?.count_tracks) || songs.length
    if (trackCount > 0) detail.trackCount = Math.round(trackCount)
    return detail
}


interface LoadedChart {
    title: string
    countTracks: number
    songs: leafy.Plugin.Song[]
}

function loadChart(chartId: string, errors: PluginErrors): Promise<LoadedChart> {
    return cachedSnapshot(`soda:chart:${chartId}`, SNAPSHOT_TTL_MS, async () => {
        let res: any
        try {
            res = await chartDetail(chartId)
        } catch {
            throw new errors.NetworkError('汽水音乐榜单接口请求失败')
        }
        const chart = res?.chart
        const rawRanks: any[] = Array.isArray(chart?.track_ranks) ? chart.track_ranks : []
        const songs: leafy.Plugin.Song[] = []
        for (const entry of rawRanks) {
            const song = toSong(entry?.track)
            if (song) songs.push(song)
        }
        if (!chart || songs.length === 0) throw new errors.NetworkError('汽水音乐榜单数据为空')
        return {
            title: trimmed(chart.title),
            countTracks: num(chart.count_tracks) || songs.length,
            songs,
        }
    })
}

function mapTopPreviews(songs: leafy.Plugin.Song[]): leafy.Plugin.TopListSongPreview[] {
    const out: leafy.Plugin.TopListSongPreview[] = []
    for (const song of songs) {
        if (out.length >= TOP_PREVIEW_COUNT) break
        const preview: leafy.Plugin.TopListSongPreview = {
            pluginSongId: song.pluginSongId,
            name: song.name,
        }
        if (song.singer) preview.singer = song.singer
        if (song.pic) preview.pic = song.pic
        out.push(preview)
    }
    return out
}

async function loadTopListSummaries(errors: PluginErrors): Promise<leafy.Plugin.TopListSummary[]> {
    return Promise.all(
        BUILTIN_CHARTS.map(async (def): Promise<leafy.Plugin.TopListSummary> => {
            let topSongs: leafy.Plugin.TopListSongPreview[] = []
            try {
                const chart = await loadChart(def.id, errors)
                topSongs = mapTopPreviews(chart.songs)
            } catch {
            }
            return {
                pluginTopListId: def.id,
                name: def.name,
                pic: def.pic,
                description: def.description,
                updateFrequency: CHART_FREQUENCY,
                group: CHART_GROUP,
                trackCount: def.trackCount,
                ...(topSongs.length ? { topSongs } : {}),
            }
        }),
    )
}

async function fetchTopListDetail(
    input: leafy.Plugin.TopListSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListDetail> {
    const idText = trimmed(input?.pluginTopListId)
    if (!idText) throw new errors.BadRequest('缺少榜单标识')
    if (!/^\d+$/.test(idText)) throw new errors.BadRequest('榜单标识不合法')

    const def = BUILTIN_CHARTS.find((c) => c.id === idText)
    let chart: LoadedChart
    try {
        chart = await loadChart(idText, errors)
    } catch (err) {
        if (def) throw err
        throw new errors.UnavailableError('该榜单不存在或已下架')
    }

    const topSongs = mapTopPreviews(chart.songs)
    const detail: leafy.Plugin.TopListDetail = {
        pluginTopListId: idText,
        name: def?.name || chart.title || trimmed(input?.name) || '汽水榜单',
        songs: chart.songs,
    }
    const pic = def?.pic ?? (typeof input?.pic === 'string' ? input.pic : undefined)
    if (pic) detail.pic = pic
    const description = def?.description || trimmed(input?.description)
    if (description) detail.description = description
    detail.updateFrequency = def ? CHART_FREQUENCY : trimmed(input?.updateFrequency) || CHART_FREQUENCY
    detail.group = def ? CHART_GROUP : trimmed(input?.group) || CHART_GROUP
    detail.trackCount = chart.countTracks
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
        return slicePage(await loadRecommendedPlaylists(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getRecommendPlaylistDetail', async ({ playlist }: PlaylistDetailArgs = {}) =>
        fetchPlaylistDetail(playlist, errors),
    )

    ctx.registerCommand('getRecommendNewSongs', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, NEWS_SONGS_PAGE_SIZE, errors)
        const chart = await loadChart(NEW_SONGS_CHART_ID, errors)
        const items = chart.songs
            .map((song) => toRecommendSong(song))
            .filter((s): s is leafy.Plugin.RecommendSongItem => s !== null)
        return slicePage(items, paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopLists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        const summaries = await loadTopListSummaries(errors)
        return slicePage(summaries, paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopListDetail', async ({ topList }: TopListDetailArgs = {}) =>
        fetchTopListDetail(topList, errors),
    )
}
