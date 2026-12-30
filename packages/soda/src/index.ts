
import { carSearch, carSuggest, hotWords, mediaPlayer, playInfo, seoTrack } from './api.ts'
import { closeAudioProxy, ensureAudioProxy } from './audio-proxy.ts'
import { readTrackId, toSong } from './mapper.ts'
import { parseSodaLyric } from './lyric.ts'
import { registerCommentCommands } from './comments.ts'
import { registerRecommendCommands } from './recommend.ts'
import { Session } from './session.ts'
import { registerPlaylistActions, registerSessionActions } from './settings-view.ts'
import { PlaylistImporter } from './playlist-import.ts'

interface SearchArgs {
    keyword?: string
    page?: number
    pageSize?: number
}

interface LinkArgs {
    song?: { pluginSongId?: string | number; meta?: unknown }
    quality?: string
}

interface LyricArgs {
    song?: { pluginSongId?: string | number; meta?: unknown }
}

const QUALITY_TIER: readonly Quality[] = ['Standard', 'HQ', 'SQ', 'Hi-Res']
const rankQuality = (q: Quality): number => QUALITY_TIER.indexOf(q)

interface VideoStream {
    url: string
    quality: string
    bitrate: number
}

interface ParsedVideoModel {
    videoDurationMs: number
    expireAt?: number
    streams: VideoStream[]
}

function num(value: unknown): number {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

function trimmed(value: unknown): string {
    return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()
}

function parseVideoModel(raw: unknown): ParsedVideoModel {
    const empty: ParsedVideoModel = { videoDurationMs: 0, streams: [] }
    if (typeof raw !== 'string' || !raw.trim()) return empty
    let vm: any
    try {
        vm = JSON.parse(raw)
    } catch {
        return empty
    }
    const list: any[] = Array.isArray(vm?.video_list) ? vm.video_list : []
    const streams: VideoStream[] = []
    for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const url = trimmed(item.main_url) || trimmed(item.backup_url)
        if (!url) continue
        const meta = item.video_meta && typeof item.video_meta === 'object' ? item.video_meta : {}
        streams.push({
            url,
            quality: trimmed(meta.quality).toLowerCase(),
            bitrate: num(meta.real_bitrate ?? meta.bitrate),
        })
    }
    const expireAt = num(vm?.url_expire) || undefined
    return { videoDurationMs: Math.round(num(vm?.video_duration) * 1000), ...(expireAt ? { expireAt } : {}), streams }
}

function classifyStream(stream: VideoStream): Quality {
    if (stream.quality === 'lossless' || stream.quality === 'flac') return 'SQ'
    return stream.bitrate >= 160_000 ? 'HQ' : 'Standard'
}

function pickStreamByTier(streams: VideoStream[], requested: Quality): VideoStream | null {
    if (streams.length === 0) return null
    const ranked = streams
        .map((stream) => ({ stream, tier: classifyStream(stream) }))
        .sort((a, b) => rankQuality(b.tier) - rankQuality(a.tier) || b.stream.bitrate - a.stream.bitrate)
    const within = ranked.find((item) => rankQuality(item.tier) <= rankQuality(requested))
    return (within ?? ranked[0]).stream
}

/** 试听区间（原曲时间轴毫秒）：`track.preview {start,duration}` → `audition_info` 兜底 */
function readTrialWindow(track: any, videoDurationMs: number): { startMs: number; endMs: number } | null {
    const preview = track?.preview && typeof track.preview === 'object' ? track.preview : null
    const pStart = num(preview?.start)
    const pDur = num(preview?.duration)
    if (pStart >= 0 && pDur > 0) return { startMs: Math.round(pStart), endMs: Math.round(pStart + pDur) }
    const audition = track?.audition_info && typeof track.audition_info === 'object' ? track.audition_info : null
    const aStart = num(audition?.start_time_ms)
    const aDur = num(audition?.duration_ms)
    if (aDur > 0) return { startMs: Math.round(aStart), endMs: Math.round(aStart + aDur) }
    if (videoDurationMs > 0) return { startMs: 0, endMs: Math.round(videoDurationMs) }
    return null
}

async function fetchLosslessStream(urlPlayerInfo: unknown, trackDurationMs: number): Promise<string> {
    const endpoint = trimmed(urlPlayerInfo)
    if (!endpoint) return ''
    let body: any
    try {
        body = await playInfo(endpoint)
    } catch {
        return ''
    }
    const data = body?.Result?.Data
    const list: any[] = Array.isArray(data?.PlayInfoList) ? data.PlayInfoList : []
    let best: { url: string; size: number } | null = null
    for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const format = trimmed(item.Format).toLowerCase()
        const codec = trimmed(item.Codec).toLowerCase()
        if (!format.includes('flac') && !codec.includes('flac')) continue
        const durationMs = num(item.Duration) * 1000
        // 只接受整曲流（试听流即使格式是 flac 也不要）
        if (trackDurationMs > 0 && durationMs > 0 && durationMs + 1500 < trackDurationMs) continue
        const url = trimmed(item.MainPlayUrl) || trimmed(item.BackupPlayUrl)
        if (!url) continue
        const size = num(item.Size)
        if (!best || size > best.size) best = { url, size }
    }
    return best?.url ?? ''
}

export async function setup(ctx: PluginContext): Promise<{ dispose(): void }> {
    const errors = ctx.sdk.errors
    const session = new Session(ctx)
    void session.startSession()
    const importer = new PlaylistImporter(ctx, () => session.getCookieHeader())
    registerSessionActions(ctx, session)
    registerPlaylistActions(ctx, session, importer)
    registerCommentCommands(ctx)
    registerRecommendCommands(ctx)

    ctx.registerCommand('search', async (args: SearchArgs = {}) => {
        const keyword = trimmed(args.keyword)
        const page = Number.isInteger(Number(args.page)) && Number(args.page) >= 1 ? Number(args.page) : 1
        const rawSize = args.pageSize === undefined ? 20 : Number(args.pageSize)
        const pageSize = Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, 50) : 20
        if (!keyword) return { items: [], total: 0, isEnd: true }

        const offset = (page - 1) * pageSize
        const collected: leafy.Plugin.SearchItem[] = []
        const seen = new Set<string>()
        let cursor = '0'
        let exhausted = false

        while (collected.length < offset + pageSize && !exhausted) {
            let data
            try {
                data = await carSearch('track', keyword, cursor)
            } catch {
                throw new errors.NetworkError('汽水音乐搜索接口请求失败')
            }
            const groups: any[] = Array.isArray(data.result_groups) ? data.result_groups : []
            if (groups.length === 0) {
                exhausted = true
                break
            }
            let nextCursor = ''
            let pageHasMore = false
            for (const group of groups) {
                const rows: any[] = Array.isArray(group?.data) ? group.data : []
                for (const row of rows) {
                    const song = toSong(row?.entity?.track)
                    if (!song || seen.has(song.pluginSongId)) continue
                    seen.add(song.pluginSongId)
                    collected.push(song)
                }
                if (group?.has_more === true || group?.has_more === 1 || group?.has_more === '1' || group?.has_more === 'true') {
                    pageHasMore = true
                }
                const nc = trimmed(group?.next_cursor)
                if (nc) nextCursor = nc
            }
            if (!pageHasMore || !nextCursor || nextCursor === cursor) {
                exhausted = true
            } else {
                cursor = nextCursor
            }
        }

        const items = collected.slice(offset, offset + pageSize)
        const isEnd = items.length === 0 || (exhausted && offset + items.length >= collected.length)
        return { items, isEnd }
    })

    ctx.registerCommand('searchSuggest', async (args: { keyword?: string } = {}) => {
        const keyword = trimmed(args.keyword)
        if (!keyword) return { items: [] }
        let sugs: any[]
        try {
            sugs = await carSuggest(keyword)
        } catch {
            throw new errors.NetworkError('汽水音乐搜索建议接口请求失败')
        }
        const seen = new Set<string>()
        const items: string[] = []
        for (const item of sugs) {
            const text = trimmed(item?.suggestion)
            if (!text || seen.has(text)) continue
            seen.add(text)
            items.push(text)
            if (items.length >= 10) break
        }
        return { items }
    })

    ctx.registerCommand('hotSearch', async () => {
        let words: any[]
        try {
            words = await hotWords()
        } catch {
            throw new errors.NetworkError('汽水音乐热门搜索接口请求失败')
        }
        const seen = new Set<string>()
        const items: string[] = []
        for (const word of words) {
            const text = trimmed(typeof word === 'string' ? word : word?.keyword)
            if (!text || seen.has(text)) continue
            seen.add(text)
            items.push(text)
            if (items.length >= 50) break
        }
        return { items }
    })

    ctx.registerCommand('getSongLink', async (args: LinkArgs = {}) => {
        const { BadRequest, UnavailableError, RequireVIPError } = errors
        const trackId = readTrackId(args.song)
        if (!trackId) throw new BadRequest('缺少歌曲标识')
        const requestedRaw = String(args.quality ?? 'Standard')
        // 本地代理：绕过 CDN 的 Referer 防盗链（WebView 的 <audio> 自动带页面 Referer 会被 403）
        const proxy = await ensureAudioProxy()
        const playUrl = (raw: string): string => (proxy ? proxy.wrap(raw) : raw)
        const requested: Quality = (QUALITY_TIER as readonly string[]).includes(requestedRaw)
            ? (requestedRaw as Quality)
            : 'Standard'

        let seo: any
        try {
            seo = await seoTrack(trackId)
        } catch {
            throw new errors.NetworkError('汽水音乐歌曲信息接口请求失败')
        }
        const track = seo?.seo_track?.track
        if (!track || String(track.id) !== trackId) throw new UnavailableError('该歌曲不存在或已下架')

        const trackDurationMs = num(track.duration)

        if (session.isLogin()) {
            try {
                const mp = await mediaPlayer(trackId, session.getCookieHeader())
                const infos: any[] = Array.isArray(mp?.player_infos) ? mp.player_infos : []
                const info = infos.find((it) => String(it?.media_id ?? "") === trackId) ?? infos[0]
                if (info) {
                    const mpVm = parseVideoModel(info.video_model)
                    const seoVm = parseVideoModel(seo?.track_player?.video_model)
                    if (mpVm.streams.length > 0 && mpVm.videoDurationMs > seoVm.videoDurationMs) {
                        seo = { ...seo, track_player: { ...(seo?.track_player ?? {}), ...info } }
                    }
                }
            } catch {
            }
        }

        const videoModel = parseVideoModel(seo?.track_player?.video_model)
        const fullStreams = videoModel.streams
        const videoDurationMs = videoModel.videoDurationMs
        const expireAt = videoModel.expireAt
        const expiresIn =
            expireAt && expireAt > Math.floor(Date.now() / 1000)
                ? Math.max(60, expireAt - Math.floor(Date.now() / 1000))
                : undefined

        const isTrial = videoDurationMs > 0 && trackDurationMs > 0 && videoDurationMs + 1500 < trackDurationMs

        if (isTrial) {
            const chosen = pickStreamByTier(fullStreams, requested)
            const trial = readTrialWindow(track, videoDurationMs)
            if (chosen && trial) {
                return {
                    isTrial: true,
                    trial,
                    quality: 'Standard',
                    ...(expiresIn ? { expiresIn } : {}),
                    url: playUrl(chosen.url),
                }
            }
            throw new UnavailableError('该歌曲暂无可用试听片段')
        }

        // 免费曲整曲：SQ / Hi-Res 先试无损（VOD PlayInfoList 的 flac），拿不到再退回 m4a 并实报档位
        if (requested === 'SQ' || requested === 'Hi-Res') {
            const lossless = await fetchLosslessStream(seo?.track_player?.url_player_info, trackDurationMs)
            if (lossless) return { isTrial: false, quality: 'SQ', url: playUrl(lossless) }
        }

        const chosen = pickStreamByTier(fullStreams, requested)
        if (chosen) {
            const quality = classifyStream(chosen)
            return {
                isTrial: false,
                quality: rankQuality(quality) > rankQuality(requested) ? requested : quality,
                ...(expiresIn ? { expiresIn } : {}),
                url: playUrl(chosen.url),
            }
        }

        if (track?.label_info?.only_vip_playable === true) {
            throw new RequireVIPError('该歌曲需要汽水音乐会员权限才能播放')
        }
        throw new UnavailableError('该歌曲暂无可用播放链接')
    })

    ctx.registerCommand('getSongLyric', async (args: LyricArgs = {}) => {
        const { BadRequest, NetworkError, UnavailableError } = errors
        const trackId = readTrackId(args.song)
        if (!trackId) throw new BadRequest('缺少歌曲标识')

        let seo: any
        try {
            seo = await seoTrack(trackId)
        } catch {
            throw new NetworkError('汽水音乐歌词接口请求失败')
        }
        const track = seo?.seo_track?.track
        if (!track || String(track.id) !== trackId) throw new UnavailableError('该歌曲不存在或已下架')

        const content = typeof seo?.lyric?.content === 'string' ? seo.lyric.content : ''
        if (!content.trim()) return { lyric: '' }
        const parsed = parseSodaLyric(content)
        if (!parsed.lyric && parsed.klyric.length === 0) return { lyric: '' }
        const result: leafy.Plugin.SongLyric = { lyric: parsed.lyric }
        if (parsed.klyric.length > 0) result.klyric = parsed.klyric
        return result
    })

    ctx.logger.info('汽水音乐插件已初始化')

    return {
        dispose() {
            session.dispose()
            closeAudioProxy()
        },
    }
}
