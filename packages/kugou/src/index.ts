
import {
    downloadLyric,
    ensureDfid,
    searchHot,
    searchLyric,
    searchLyricSongs,
    searchSuggest,
    searchSongs,
    songAuth,
    songUrl,
    songUrlAuth,
    songUrlNew,
} from './api.ts'
import { buildLyricSnippet } from './lyric-snippet.ts'
import { decodeKrc } from './utils/crypto.ts'
import { parseKrc } from './krc.ts'
import { readKugouMeta, toSong } from './mapper.ts'
import { isLogin } from './utils/credential.ts'
import { useStorage } from './utils/storage.ts'
import { Session } from './session.ts'
import { registerSessionActions, registerPlaylistActions } from './settings-view.ts'
import { PlaylistImporter } from './playlist-import.ts'
import { registerRecommendCommands } from './recommend.ts'
import { registerCommentCommands } from './comments.ts'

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

const QUALITY_PARAMS: Record<Quality, string[]> = {
    Standard: ['128'],
    HQ: ['320'],
    SQ: ['flac'],
    'Hi-Res': ['high', 'viper_clear', 'viper_atmos', 'viper_tape'],
}

type TierSizes = Partial<Record<Quality, number>>

function readQualitySizes(meta: unknown): TierSizes {
    const list = (meta as { qualityInfo?: unknown } | undefined)?.qualityInfo
    const out: TierSizes = {}
    if (!Array.isArray(list)) return out
    for (const item of list) {
        const type = String((item as any)?.type ?? '') as Quality
        const bytes = Number((item as any)?.bytes ?? 0)
        if (QUALITY_TIER.includes(type) && Number.isFinite(bytes) && bytes > 0) out[type] = bytes
    }
    return out
}

function pickUrl(body: any): string {
    if (!body || typeof body !== 'object') return ''
    for (const candidate of [body.url, body.backup_url, body.backupUrl, body.play_url, body.playUrl]) {
        if (typeof candidate === 'string' && candidate) return candidate
        if (Array.isArray(candidate)) {
            const found = candidate.find((x) => typeof x === 'string' && x)
            if (found) return found as string
        }
    }
    return ''
}

function bytesNear(actual: number, expected: number): boolean {
    if (!(actual > 0) || !(expected > 0)) return false
    return Math.abs(actual - expected) <= Math.max(1, Math.round(expected * 0.002))
}

function classifyDelivered(body: any, url: string, sizes: TierSizes, requestedParam: string): Quality {
    const ext =
        (typeof body?.extName === 'string' && body.extName.trim().toLowerCase()) ||
        (/\.([a-z0-9]+)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? '')
    const bytes = Number(body?.fileSize ?? 0)
    const bitRate = Number(body?.bitRate ?? 0)

    if (ext === 'flac' || ext === 'ape' || ext === 'wav') {
        const sq = sizes.SQ ?? 0
        const hi = sizes['Hi-Res'] ?? 0
        if (hi > 0 && (bytesNear(bytes, hi) || (sq > 0 && bytes > sq * 1.05))) return 'Hi-Res'
        if (sq > 0 && bytesNear(bytes, sq)) return 'SQ'
        // 元数据缺该档但响应确实是高解析文件（如 `high` 且响应自报体积 >= Hi-Res 已知体积的 95%）
        if (requestedParam === 'high' && hi > 0 && bytes >= hi * 0.95) return 'Hi-Res'
        return 'SQ'
    }
    if (ext === 'mp3' || ext === 'm4a' || ext === 'ogg' || ext === 'aac') {
        if (bitRate > 0) return bitRate >= 160000 ? 'HQ' : 'Standard'
        if (sizes.HQ && bytesNear(bytes, sizes.HQ)) return 'HQ'
        return 'Standard'
    }
    return 'Standard'
}

/** 解码歌词下载响应：lrc / contenttype!=0 是 base64 明文；krc 且 contenttype==0 是 KRC 二进制密文 */
function decodeLyricBody(body: any, fmt: 'krc' | 'lrc'): string {
    const content = typeof body?.content === 'string' ? body.content : ''
    if (!content) return ''
    if (fmt === 'lrc' || Number(body?.contenttype ?? 0) !== 0) {
        try {
            return Buffer.from(content, 'base64').toString('utf8')
        } catch {
            return ''
        }
    }
    return decodeKrc(content)
}

export async function setup(ctx: PluginContext): Promise<{ dispose(): void }> {
    useStorage(ctx.storage)

    const session = new Session(ctx)
    void session.startSession()
    const importer = new PlaylistImporter(ctx)
    registerSessionActions(ctx, session)
    registerPlaylistActions(ctx, session, importer)
    registerRecommendCommands(ctx)
    registerCommentCommands(ctx)

    /** 设备注册（拿 dfid）失败不阻断只读命令（搜索等不强依赖 dfid），日志记一次 */
    const prepareDevice = async (): Promise<void> => {
        try {
            await ensureDfid()
        } catch (err) {
            ctx.logger.warn(`酷狗设备注册失败（dfid 缺失）：${(err as Error)?.message ?? err}`)
        }
    }

    ctx.registerCommand('search', async (args: SearchArgs = {}) => {
        const keyword = String(args.keyword ?? '').trim()
        const page = Math.max(1, Number(args.page) || 1)
        const pageSize = Math.max(1, Number(args.pageSize) || 20)
        if (!keyword) return { items: [], total: 0, isEnd: true }

        await prepareDevice()
        const [songOutcome, lyricOutcome] = await Promise.allSettled([
            searchSongs(keyword, page, pageSize),
            searchLyricSongs(keyword, page, pageSize),
        ])
        if (songOutcome.status === 'rejected') {
            throw new ctx.sdk.errors.NetworkError('酷狗音乐搜索接口请求失败')
        }
        const res = songOutcome.value
        const lyricByHash = new Map<string, string>()
        if (lyricOutcome.status === 'fulfilled') {
            const lyricList: any[] = Array.isArray(lyricOutcome.value.body?.data?.lists)
                ? lyricOutcome.value.body.data.lists
                : []
            for (const item of lyricList) {
                const hash = String(item?.FileHash ?? '').trim().toUpperCase()
                const lyric = typeof item?.Lyric === 'string' ? item.Lyric : ''
                if (hash && lyric.trim()) lyricByHash.set(hash, lyric)
            }
        }
        const data = res.body?.data ?? {}
        const rawList: any[] = Array.isArray(data.lists) ? data.lists : []
        const items: leafy.Plugin.SearchItem[] = rawList
            .map((raw) => {
                const song = toSong(raw)
                if (!song) return null
                const lyric = lyricByHash.get(song.pluginSongId.toUpperCase())
                if (!lyric) return song
                const lyricSnippet = buildLyricSnippet(lyric, keyword)
                return lyricSnippet ? { ...song, lyricSnippet } : song
            })
            .filter((s): s is leafy.Plugin.SearchItem => s !== null)
        const total = Number(data.total) || items.length
        const isEnd = items.length === 0 || page * pageSize >= total
        return { items, total, isEnd }
    })

    ctx.registerCommand('searchSuggest', async (args: { keyword?: string } = {}) => {
        const keyword = String(args.keyword ?? '').trim()
        if (!keyword) return { items: [] }
        let res
        try {
            res = await searchSuggest(keyword)
        } catch {
            throw new ctx.sdk.errors.NetworkError('酷狗音乐搜索建议接口请求失败')
        }
        const groups: any[] = Array.isArray(res.body?.data) ? res.body.data : []
        const seen = new Set<string>()
        const items: string[] = []
        for (const g of groups) {
            const records: any[] = Array.isArray(g?.RecordDatas) ? g.RecordDatas : []
            for (const r of records) {
                const hint = String(r?.HintInfo ?? '').trim()
                if (!hint || seen.has(hint)) continue
                seen.add(hint)
                items.push(hint)
                if (items.length >= 10) return { items }
            }
        }
        return { items }
    })

    ctx.registerCommand('hotSearch', async () => {
        let res
        try {
            res = await searchHot()
        } catch {
            throw new ctx.sdk.errors.NetworkError('酷狗音乐热门搜索接口请求失败')
        }
        const lists: any[] = Array.isArray(res.body?.data?.list) ? res.body.data.list : []
        const seen = new Set<string>()
        const items: string[] = []
        for (const group of lists) {
            const keywords: any[] = Array.isArray(group?.keywords) ? group.keywords : []
            for (const k of keywords) {
                const word = String(k?.keyword ?? '').trim()
                if (!word || seen.has(word)) continue
                seen.add(word)
                items.push(word)
                if (items.length >= 50) return { items }
            }
        }
        return { items }
    })

    ctx.registerCommand('getSongLink', async (args: LinkArgs = {}) => {
        const { BadRequest, UnavailableError, RequireLoginError, RequireVIPError } = ctx.sdk.errors
        const meta = readKugouMeta(args.song?.meta)
        const hash = (meta?.hash || String(args.song?.pluginSongId ?? '')).trim()
        if (!hash) throw new BadRequest('缺少歌曲标识')
        const mixSongId = meta?.mixSongId ?? ''
        const albumId = meta?.albumId ?? ''
        const requestedRaw = String(args.quality ?? 'Standard')
        const requested: Quality = (QUALITY_TIER as readonly string[]).includes(requestedRaw)
            ? (requestedRaw as Quality)
            : 'Standard'
        const sizes = readQualitySizes(args.song?.meta)

        await prepareDevice()

        const loggedIn = isLogin()
        let authCache: { auth: string; openTime: number | string } | null | undefined
        const getAuth = async (): Promise<{ auth: string; openTime: number | string } | null> => {
            if (authCache !== undefined) return authCache
            try {
                const authRes = await songAuth({ hash: hash.toLowerCase(), albumAudioId: mixSongId })
                const data = authRes.body?.data ?? {}
                const auth = String(data.auth ?? '')
                authCache = auth ? { auth, openTime: data.open_time ?? 0 } : null
            } catch {
                authCache = null
            }
            return authCache
        }
        const tryFull = async (quality: string): Promise<{ url: string; body: any } | null> => {
            try {
                const res = await songUrl({ hash, albumId, albumAudioId: mixSongId, quality })
                const url = pickUrl(res.body)
                if (url) return { url, body: res.body ?? {} }
            } catch {
            }
            if (loggedIn) {
                const auth = await getAuth()
                if (auth) {
                    try {
                        const res = await songUrlAuth({
                            hash,
                            albumId,
                            albumAudioId: mixSongId,
                            quality,
                            auth: auth.auth,
                            openTime: auth.openTime,
                        })
                        const url = pickUrl(res.body)
                        if (url) return { url, body: res.body ?? {} }
                    } catch {
                    }
                }
            }
            return null
        }

        const knownTiers = QUALITY_TIER.filter((q) => (sizes[q] ?? 0) > 0)
        const targetFilter = (q: Quality) => rankQuality(q) <= rankQuality(requested) && (knownTiers.length === 0 || (sizes[q] ?? 0) > 0)
        const targets = QUALITY_TIER.filter(targetFilter).reverse()
        for (const target of targets) {
            let best: { url: string; quality: Quality } | null = null
            for (const param of QUALITY_PARAMS[target]) {
                const got = await tryFull(param)
                if (!got) continue
                const actual = classifyDelivered(got.body, got.url, sizes, param)
                if (!best || rankQuality(actual) > rankQuality(best.quality)) best = { url: got.url, quality: actual }
                if (rankQuality(actual) >= rankQuality(target)) break
            }
            if (best) return { isTrial: false, quality: best.quality, url: best.url }
        }

        try {
            const res = await songUrlNew({ hash, albumAudioId: mixSongId })
            const first = Array.isArray(res.body?.data) ? res.body.data[0] : null
            const climax = first?.info?.climax_info
            const clipUrl = pickUrl({ url: climax?.url })
            const offset = climax?.hash_offset
            const endMs = Number(offset?.end_ms)
            if (clipUrl && Number.isFinite(endMs) && endMs > 0) {
                return {
                    isTrial: true,
                    trial: { startMs: 0, endMs: Math.round(endMs) },
                    quality: 'Standard',
                    url: clipUrl,
                }
            }
        } catch {
        }

        if (!loggedIn) throw new RequireLoginError('该歌曲需要登录酷狗音乐后才能播放')
        if ((meta?.payType ?? 0) > 0) throw new RequireVIPError('该歌曲需要酷狗音乐会员权限才能播放')
        throw new UnavailableError('该歌曲暂无可用播放链接')
    })

    ctx.registerCommand('getSongLyric', async (args: LyricArgs = {}) => {
        const { BadRequest, NetworkError } = ctx.sdk.errors
        const meta = readKugouMeta(args.song?.meta)
        const hash = (meta?.hash || String(args.song?.pluginSongId ?? '')).trim()
        if (!hash) throw new BadRequest('缺少歌曲标识')

        await prepareDevice()

        let candidate: any = null
        try {
            const res = await searchLyric({ hash })
            const candidates: any[] = Array.isArray(res.body?.candidates) ? res.body.candidates : []
            candidate = candidates[0] ?? null
        } catch {
            throw new NetworkError('酷狗音乐歌词搜索接口请求失败')
        }
        if (!candidate?.id || !candidate?.accesskey) return { lyric: '' }

        const result: leafy.Plugin.SongLyric = { lyric: '' }
        const lyricId = String(candidate.id)
        const accesskey = String(candidate.accesskey)

        try {
            const krcRes = await downloadLyric({ id: lyricId, accesskey, fmt: 'krc' })
            const plain = decodeLyricBody(krcRes.body, 'krc')
            if (plain) {
                const parsed = parseKrc(plain)
                if (parsed.klyric.length > 0) result.klyric = parsed.klyric
                if (parsed.lyric) result.lyric = parsed.lyric
            }
        } catch {
        }

        // LRC：优先用它当行级 lyric（含歌曲元信息，比 KRC 合成的完整）
        try {
            const lrcRes = await downloadLyric({ id: lyricId, accesskey, fmt: 'lrc' })
            const plain = decodeLyricBody(lrcRes.body, 'lrc').trim()
            if (plain) result.lyric = plain
        } catch {
        }

        if (!result.lyric && !result.klyric) return { lyric: '' }
        return result
    })

    ctx.logger.info('酷狗音乐插件已初始化')

    return {
        dispose() {
            session.dispose()
        },
    }
}
