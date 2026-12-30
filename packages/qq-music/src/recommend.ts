
import { requestCgi, type RequestResult } from './utils/request.ts'
import { getCookieString } from './utils/credential.ts'
import { toSong } from './mapper.ts'
import { toHttpsUrl } from './utils/url.ts'

const DAILY_PAGE_SIZE = 8
const NEWS_SONGS_PAGE_SIZE = 8
const CARD_PAGE_SIZE = 6
/** 快照缓存时长：翻页期间保持同一份数据；过期后重新拉取 */
const SNAPSHOT_TTL_MS = 5 * 60 * 1000
const TOP_DETAIL_PAGE_SIZE = 100
const PLAYLIST_DETAIL_PAGE_SIZE = 300
const TOP_PREVIEW_COUNT = 3
/** 单一详情最多翻多少页（防上游 hasmore 异常导致的死循环） */
const MAX_DETAIL_PAGES = 100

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

const cgiOk = (res: RequestResult | undefined): boolean =>
    res?.status === 200 && Number(res?.body?.code) === 0

/** 带凭据 cookie 的 CGI 调用（未登录时只有 guid，不影响匿名可用） */
const cgi = (module: string, method: string, param: Record<string, unknown> = {}): Promise<RequestResult> =>
    requestCgi(module, method, param, { cookie: getCookieString() })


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
    if (!Number.isInteger(size) || size < 1 || size > 100) {
        throw new errors.BadRequest('分页参数 pageSize 不合法')
    }
    return { page: p, pageSize: size }
}

/** 从完整列表切片出指定页；items 为空时 isEnd 必为 true（契约要求） */
function slicePage<T>(all: T[], page: number, pageSize: number): leafy.Plugin.PagedResult<T> {
    const start = (page - 1) * pageSize
    const items = all.slice(start, start + pageSize)
    return { items, isEnd: items.length === 0 || start + items.length >= all.length }
}

/** 推荐歌曲必须可直接播放 / 入库：在 Song 之上补 meta（整体必填） */
function toRecommendSong(song: leafy.Plugin.Song): leafy.Plugin.RecommendSongItem {
    return { ...song, meta: song.meta ?? {} }
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function cleanRichText(value: unknown): string {
    if (typeof value !== 'string') return ''
    return value
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

function readRadarReason(vecItem: any): string | undefined {
    const tag = vecItem?.RadioRecTag
    if (!tag || typeof tag !== 'object') return undefined
    const reasons: string[] = Array.isArray(tag.RecReasons)
        ? tag.RecReasons.map((x: any) => (typeof x === 'string' ? x : typeof x?.reason === 'string' ? x.reason : ''))
              .map((s: string) => s.trim())
              .filter((s: string) => Boolean(s))
        : []
    const template = typeof tag.RecReasonTemplate === 'string' ? tag.RecReasonTemplate : ''
    const raw = reasons.length ? reasons.join(' ') : template
    const text = raw
        .replace(/\{br\}/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return text || undefined
}


function mapRecommendPlaylist(basic: any): leafy.Plugin.RecommendPlaylistSummary | null {
    if (!basic || basic.tid == null || String(basic.tid).trim() === '') return null
    const out: leafy.Plugin.RecommendPlaylistSummary = {
        pluginPlaylistId: String(basic.tid),
        name: String(basic.title ?? ''),
    }
    const cover = basic.cover && typeof basic.cover === 'object' ? basic.cover : {}
    const pic = toHttpsUrl(cover.medium_url || cover.big_url || cover.small_url || cover.default_url)
    if (pic) out.pic = pic
    const description = cleanRichText(basic.desc)
    if (description) out.description = description

    const creator = basic.creator && typeof basic.creator === 'object' ? basic.creator : {}
    const creatorNick = trimmed(creator.nick)
    if (creatorNick) out.creator = creatorNick
    const avatar = toHttpsUrl(creator.avatar)
    if (avatar) out.creatorAvatar = avatar

    const trackCount = Number(basic.song_cnt ?? 0)
    if (trackCount > 0) out.trackCount = Math.round(trackCount)
    const playCount = Number(basic.play_cnt ?? 0)
    if (playCount > 0) out.playCount = Math.round(playCount)

    const tags = Array.isArray(basic.v_tag)
        ? basic.v_tag.map((t: any) => trimmed(t?.name)).filter(Boolean)
        : []
    if (tags.length) out.tags = tags
    return out
}

async function loadRecommendPlaylistsPage(
    page: number,
    pageSize: number,
    errors: PluginErrors,
): Promise<leafy.Plugin.PagedResult<leafy.Plugin.RecommendPlaylistSummary>> {
    const from = (page - 1) * pageSize
    const res = await cgi('music.playlist.PlaylistSquare', 'GetRecommendFeed', { From: from, Size: pageSize })
    if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐推荐歌单接口请求失败')
    const body = res.body ?? {}
    const raw: any[] = Array.isArray(body.List) ? body.List : []
    const items = raw
        .map((it: any) => mapRecommendPlaylist(it?.Playlist?.basic))
        .filter((p: any): p is leafy.Plugin.RecommendPlaylistSummary => p !== null)
    return { items, isEnd: items.length === 0 || body.HasMore !== true }
}


async function loadNewSongs(errors: PluginErrors): Promise<leafy.Plugin.RecommendSongItem[]> {
    return cachedSnapshot('qq:newsongs', async () => {
        const res = await cgi('newsong.NewSongServer', 'get_new_song_info', { type: 5 })
        if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐推荐新歌接口请求失败')
        const raw: any[] = Array.isArray(res.body?.songlist) ? res.body.songlist : []
        return raw
            .filter((s: any) => s && typeof s.mid === 'string' && s.mid.trim().length > 0)
            .map((s: any) => toRecommendSong(toSong(s)))
    })
}


interface RadarState {
    at: number
    items: leafy.Plugin.RecommendSongItem[]
    nextPage: number
    hasMore: boolean
    loading: Promise<void> | null
}

const freshRadar = (): RadarState => ({
    at: Date.now(),
    items: [],
    nextPage: 1,
    hasMore: true,
    loading: null,
})

let radarState: RadarState = freshRadar()

/**
 * 确保雷达快照里至少累积到 `until` 条。
 * 单页固定 10 首；用 `loading` 合并并发拉取；失败清空快照让下次重试。
 */
async function ensureRadarItems(until: number, errors: PluginErrors): Promise<RadarState> {
    if (Date.now() - radarState.at > SNAPSHOT_TTL_MS && !radarState.loading) radarState = freshRadar()
    const state = radarState
    // 单次最多补拉几页（防上游 HasMore 异常导致死循环）
    let rounds = 0

    while (state.items.length < until && state.hasMore && rounds < 8) {
        rounds++
        if (!state.loading) {
            state.loading = (async () => {
                const page = state.nextPage
                const res = await cgi('music.recommend.TrackRelationServer', 'GetRadarSong', {
                    Page: page,
                    ReqType: 0,
                    FavSongs: [],
                    EntranceSongs: [],
                })
                if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐雷达推荐接口请求失败')
                const vec: any[] = Array.isArray(res.body?.VecSongs) ? res.body.VecSongs : []
                // 推荐理由在 VecSongs[i].RadioRecTag 上（与 Track 平级），映射到 RecommendSongItem.reason
                const items: leafy.Plugin.RecommendSongItem[] = vec
                    .map((v: any) => {
                        const t = v?.Track
                        if (!t || typeof t.mid !== 'string' || !t.mid.trim()) return null
                        const item = toRecommendSong(toSong(t))
                        const reason = readRadarReason(v)
                        if (reason) item.reason = reason
                        return item
                    })
                    .filter((x): x is leafy.Plugin.RecommendSongItem => x !== null)
                // 雷达各页是独立抽样，页间可能抽到同一首：累积快照按 pluginSongId 去重
                const seen = new Set(state.items.map((s) => s.pluginSongId))
                for (const item of items) {
                    if (seen.has(item.pluginSongId)) continue
                    seen.add(item.pluginSongId)
                    state.items.push(item)
                }
                state.hasMore = res.body?.HasMore === true && items.length > 0
                state.nextPage = page + 1
            })().finally(() => {
                state.loading = null
            })
        }
        try {
            await state.loading
        } catch (err) {
            if (radarState === state) radarState = freshRadar()
            throw err
        }
    }
    return state
}

async function loadRecommendDailyPage(
    page: number,
    pageSize: number,
    errors: PluginErrors,
): Promise<leafy.Plugin.PagedResult<leafy.Plugin.RecommendSongItem>> {
    const start = (page - 1) * pageSize
    const end = start + pageSize
    const state = await ensureRadarItems(end, errors)
    const items = state.items.slice(start, Math.min(end, state.items.length))
    const isEnd = items.length === 0 || (!state.hasMore && start + items.length >= state.items.length)
    return { items, isEnd }
}


function mapTopPreviews(raw: unknown): leafy.Plugin.TopListSongPreview[] {
    if (!Array.isArray(raw)) return []
    const out: leafy.Plugin.TopListSongPreview[] = []
    for (const p of raw) {
        if (out.length >= TOP_PREVIEW_COUNT) break
        if (!p || p.songId == null || String(p.songId).trim() === '') continue
        const item: leafy.Plugin.TopListSongPreview = {
            pluginSongId: String(p.songId),
            name: String(p.title ?? ''),
        }
        const singer = trimmed(p.singerName)
        if (singer) item.singer = singer
        const pic = toHttpsUrl(p.cover)
        if (pic) item.pic = pic
        out.push(item)
    }
    return out
}

function mapTopListSummary(raw: any, groupName?: string): leafy.Plugin.TopListSummary | null {
    if (!raw || raw.topId == null || String(raw.topId).trim() === '') return null
    const out: leafy.Plugin.TopListSummary = {
        pluginTopListId: String(raw.topId),
        name: String(raw.title ?? ''),
    }
    const pic = toHttpsUrl(raw.frontPicUrl || raw.headPicUrl || raw.mbFrontPicUrl)
    if (pic) out.pic = pic
    const intro = cleanRichText(raw.intro)
    if (intro) out.description = intro
    const freq = trimmed(raw.updateTips)
    if (freq) out.updateFrequency = freq
    if (groupName) out.group = groupName
    const trackCount = Number(raw.totalNum ?? 0)
    if (trackCount > 0) out.trackCount = Math.round(trackCount)
    const topSongs = mapTopPreviews(raw.song)
    if (topSongs.length) out.topSongs = topSongs
    return out
}

async function loadTopLists(errors: PluginErrors): Promise<leafy.Plugin.TopListSummary[]> {
    return cachedSnapshot('qq:toplists', async () => {
        const res = await cgi('music.musicToplist.Toplist', 'GetAll', {})
        if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐排行榜接口请求失败')
        const groups: any[] = Array.isArray(res.body?.group) ? res.body.group : []
        const out: leafy.Plugin.TopListSummary[] = []
        for (const g of groups) {
            const groupName = trimmed(g?.groupName)
            const list: any[] = Array.isArray(g?.toplist) ? g.toplist : []
            for (const t of list) {
                const summary = mapTopListSummary(t, groupName || undefined)
                if (summary) out.push(summary)
            }
        }
        return out
    })
}


async function fetchRecommendPlaylistDetail(
    input: leafy.Plugin.RecommendPlaylistSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.RecommendPlaylistDetail> {
    const id = trimmed(input?.pluginPlaylistId)
    if (!id) throw new errors.BadRequest('缺少歌单标识')
    const disstid = Number(id)
    if (!Number.isInteger(disstid) || disstid <= 0) throw new errors.BadRequest('歌单标识不合法')

    let info: any = null
    const songs: leafy.Plugin.Song[] = []
    let offset = 0
    let total = 0

    for (let page = 0; page < MAX_DETAIL_PAGES; page++) {
        const res = await cgi('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
            disstid,
            dirid: 0,
            tag: true,
            song_begin: offset,
            song_num: PLAYLIST_DETAIL_PAGE_SIZE,
            userinfo: true,
            orderlist: true,
            // 0 = 带完整 dirinfo（1 只给曲目，dirinfo 字段全是空的）
            onlysonglist: 0,
        })
        if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐歌单详情接口请求失败')
        const body = res.body ?? {}
        if (!info) {
            info = body.dirinfo && typeof body.dirinfo === 'object' ? body.dirinfo : null
            total = Number(body.total_song_num ?? info?.songnum ?? 0) || 0
        }
        const raw: any[] = Array.isArray(body.songlist) ? body.songlist : []
        songs.push(...raw.filter((s: any) => s && trimmed(s.mid)).map((s: any) => toSong(s)))
        offset += raw.length

        if (raw.length === 0) break
        if (Number(body.hasmore) !== 1) break
        if (total > 0 && offset >= total) break
    }

    if (!info && songs.length === 0) throw new errors.UnavailableError('该歌单不存在或已下架')

    const detail: leafy.Plugin.RecommendPlaylistDetail = {
        pluginPlaylistId: String(info?.id ?? id),
        name: String(info?.title || input?.name || ''),
        songs,
    }
    const pic = toHttpsUrl(info?.picurl) ?? (typeof input?.pic === 'string' ? input.pic : undefined)
    if (pic) detail.pic = pic
    // 公开歌单的 dirinfo 里 host_nick / desc / vec_tagname 可能为空，用宿主回传的卡片摘要兜底
    const description = cleanRichText(info?.desc) || cleanRichText(input?.description)
    if (description) detail.description = description
    const creator = trimmed(info?.host_nick) || trimmed(info?.creator?.nick) || trimmed(input?.creator)
    if (creator) detail.creator = creator
    const avatar =
        toHttpsUrl(info?.headurl || info?.creator?.headurl) ??
        (typeof input?.creatorAvatar === 'string' ? toHttpsUrl(input.creatorAvatar) : undefined)
    if (avatar) detail.creatorAvatar = avatar
    const trackCount = Number(info?.songnum ?? total ?? 0)
    if (trackCount > 0) detail.trackCount = Math.round(trackCount)
    const playCount = Number(info?.listennum ?? 0)
    if (playCount > 0) detail.playCount = Math.round(playCount)

    const rawTags: unknown[] = Array.isArray(info?.vec_tagname) ? info.vec_tagname : []
    const tags: string[] = rawTags
        .map((t: any) => (typeof t === 'string' ? t.trim() : trimmed(t?.name)))
        .filter((t): t is string => Boolean(t))
    if (!tags.length && Array.isArray(input?.tags)) {
        for (const t of input.tags) {
            if (typeof t === 'string' && t.trim()) tags.push(t.trim())
        }
    }
    if (tags.length) detail.tags = tags
    return detail
}

async function fetchTopListDetail(
    input: leafy.Plugin.TopListSummary | undefined,
    errors: PluginErrors,
): Promise<leafy.Plugin.TopListDetail> {
    const id = trimmed(input?.pluginTopListId)
    if (!id) throw new errors.BadRequest('缺少榜单标识')
    const topId = Number(id)
    if (!Number.isInteger(topId) || topId <= 0) throw new errors.BadRequest('榜单标识不合法')

    let info: any = null
    const rawSongs: any[] = []
    let offset = 0
    let total = 0

    for (let page = 0; page < MAX_DETAIL_PAGES; page++) {
        const res = await cgi('music.musicToplist.Toplist', 'GetDetail', {
            topId,
            offset,
            num: TOP_DETAIL_PAGE_SIZE,
            withTags: false,
        })
        if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐排行榜详情接口请求失败')
        const body = res.body ?? {}
        if (!info) {
            info = body.data && typeof body.data === 'object' ? body.data : null
            total = Number(info?.totalNum ?? 0) || 0
        }
        const raw: any[] = Array.isArray(body.songInfoList) ? body.songInfoList : []
        rawSongs.push(...raw)
        offset += raw.length

        if (raw.length === 0) break
        if (total > 0 && offset >= total) break
        if (raw.length < TOP_DETAIL_PAGE_SIZE) break
    }

    if (!info) throw new errors.UnavailableError('该榜单不存在或已下架')

    const detail: leafy.Plugin.TopListDetail = {
        pluginTopListId: String(info.topId ?? id),
        name: String(info.title || input?.name || ''),
        songs: rawSongs.filter((s: any) => s && trimmed(s.mid)).map((s: any) => toSong(s)),
    }
    const pic = toHttpsUrl(info.frontPicUrl || info.headPicUrl || info.mbFrontPicUrl)
    if (pic) detail.pic = pic
    const intro = cleanRichText(info.intro)
    if (intro) detail.description = intro
    if (typeof input?.updateFrequency === 'string' && input.updateFrequency) {
        detail.updateFrequency = input.updateFrequency
    }
    if (typeof input?.group === 'string' && input.group) detail.group = input.group
    if (total > 0) detail.trackCount = total
    const topSongs = mapTopPreviews(info.song)
    if (topSongs.length) detail.topSongs = topSongs
    return detail
}


export function registerRecommendCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getRecommendDaily', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, DAILY_PAGE_SIZE, errors)
        return loadRecommendDailyPage(paging.page, paging.pageSize, errors)
    })

    ctx.registerCommand('getRecommendPlaylists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        return loadRecommendPlaylistsPage(paging.page, paging.pageSize, errors)
    })

    ctx.registerCommand(
        'getRecommendPlaylistDetail',
        async ({ playlist }: PlaylistDetailArgs = {}) => fetchRecommendPlaylistDetail(playlist, errors),
    )

    ctx.registerCommand('getRecommendNewSongs', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, NEWS_SONGS_PAGE_SIZE, errors)
        return slicePage(await loadNewSongs(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand('getTopLists', async ({ page, pageSize }: PagingArgs = {}) => {
        const paging = resolvePaging(page, pageSize, CARD_PAGE_SIZE, errors)
        return slicePage(await loadTopLists(errors), paging.page, paging.pageSize)
    })

    ctx.registerCommand(
        'getTopListDetail',
        async ({ topList }: TopListDetailArgs = {}) => fetchTopListDetail(topList, errors),
    )
}
