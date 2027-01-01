import { resolveRequest } from './modules/routes.ts'
import { useStorage } from './utils/storage.ts'
import { isLogin } from './utils/credential.ts'
import { PLUGIN_ID, TRIAL_MS, toLyricSnippet, toSong, type QQPluginMeta, type QQSongRaw } from './mapper.ts'
import { parseLyricPlain, stripKanaLines, stripNoTranslationLines } from './qrc.ts'
import { Session } from './session.ts'
import { registerSessionActions, registerPlaylistActions } from './settings-view.ts'
import { PlaylistImporter } from './playlist-import.ts'
import { registerRecommendCommands, clearRecommendCache } from './recommend.ts'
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
    song?: { pluginSongId?: string | number }
}

function requestOk(res: { status: number; body?: any }): boolean {
    if (res.status !== 200) return false
    const code = Number(res.body?.code)
    return code === 200 || code === 0
}

/**
 * 宿主 Quality → QQ 档位候选（按优先级）/ 实际交付档位。
 * QQ 无独立的 Hi-Res 文件前缀：Hi-Res 优先取源站最高档 master（AI00 臻品母带），
 * 拿不到再退回 flac（交付 SQ）。
 */
const TIER_BY_QUALITY: Record<string, { tiers: string[]; qualities: Quality[] }> = {
    Standard: { tiers: ['128'], qualities: ['Standard'] },
    HQ: { tiers: ['320'], qualities: ['HQ'] },
    SQ: { tiers: ['flac'], qualities: ['SQ'] },
    'Hi-Res': { tiers: ['master', 'flac'], qualities: ['Hi-Res', 'SQ'] },
}

function readQQMeta(meta: unknown): QQPluginMeta | undefined {
    const plugin = (meta as { plugin?: Record<string, unknown> } | undefined)?.plugin
    const qq = plugin?.[PLUGIN_ID]
    return qq && typeof qq === 'object' ? (qq as QQPluginMeta) : undefined
}

function pickUrl(urls: unknown, quality: Quality): string {
    if (!urls || typeof urls !== 'object') return ''
    const value = (urls as Record<string, unknown>)[quality]
    return typeof value === 'string' ? value : ''
}

export async function setup(ctx: PluginContext): Promise<{ dispose(): void }> {
    // ctx.storage 同步：绑定给 utils/storage，credential / cache 直接同步读写
    useStorage(ctx.storage)

    // 会话：扫码登录（QQ / 微信）+ 续期巡检；视图 action 在 settings-view.ts
    const session = new Session(ctx, clearRecommendCache)
    void session.startSession()
    const importer = new PlaylistImporter(ctx)
    const cancelAutoSync = importer.scheduleAutoSync()
    registerSessionActions(ctx, session)
    registerPlaylistActions(ctx, session, importer)
    registerRecommendCommands(ctx)
    registerCommentCommands(ctx)

    ctx.registerCommand('search', async (args: SearchArgs = {}) => {
        const keyword = String(args.keyword ?? '').trim()
        const page = Math.max(1, Number(args.page) || 1)
        const pageSize = Math.max(1, Number(args.pageSize) || 20)
        if (!keyword) return { items: [], total: 0, isEnd: true }

        const res = await resolveRequest(
            `/search?keywords=${encodeURIComponent(keyword)}&page=${page}&limit=${pageSize}`,
        )
        if (!requestOk(res)) throw new ctx.sdk.errors.NetworkError('QQ 音乐搜索接口请求失败')

        const rawSongs: QQSongRaw[] = Array.isArray(res.body?.songs) ? res.body.songs : []
        const items: leafy.Plugin.SearchItem[] = rawSongs
            .filter((s) => s && typeof s.mid === 'string' && s.mid.length > 0)
            .map((s) => {
                const song = toSong(s)
                // 按歌词命中时源站在 item.lyric 给高亮片段（<em> 高亮）；只有搜索项带，不进 Song
                const lyricSnippet = toLyricSnippet(s.lyric)
                return lyricSnippet ? { ...song, lyricSnippet } : song
            })
        const total = Number(res.body?.total) || items.length
        const isEnd = typeof res.body?.isEnd === 'boolean' ? res.body.isEnd : page * pageSize >= total
        return { items, total, isEnd }
    })

    ctx.registerCommand('searchSuggest', async (args: { keyword?: string } = {}) => {
        const keyword = String(args.keyword ?? '').trim()
        if (!keyword) return { items: [] }
        const res = await resolveRequest(`/search/suggest?keywords=${encodeURIComponent(keyword)}`)
        if (!requestOk(res)) throw new ctx.sdk.errors.NetworkError('QQ 音乐搜索建议接口请求失败')
        const items: string[] = Array.isArray(res.body?.items) ? res.body.items.map(String) : []
        return { items }
    })

    ctx.registerCommand('hotSearch', async () => {
        const res = await resolveRequest('/search/hot')
        if (!requestOk(res)) throw new ctx.sdk.errors.NetworkError('QQ 音乐热门搜索接口请求失败')
        const items: string[] = Array.isArray(res.body?.items) ? res.body.items.map(String) : []
        return { items }
    })

    ctx.registerCommand('getSongLink', async (args: LinkArgs = {}) => {
        const { BadRequest, NetworkError, UnavailableError, RequireLoginError, RequireVIPError } = ctx.sdk.errors
        const mid = String(args.song?.pluginSongId ?? '').trim()
        if (!mid) throw new BadRequest('缺少歌曲标识')

        const qq = readQQMeta(args.song?.meta)
        const mediaMid = String(qq?.mediaMid ?? '').trim() || mid
        const map = TIER_BY_QUALITY[String(args.quality ?? 'Standard')] ?? TIER_BY_QUALITY.Standard
        const base = `/song/url?mid=${encodeURIComponent(mid)}&mediaMid=${encodeURIComponent(mediaMid)}`

        const res = await resolveRequest(`${base}&tiers=${map.tiers.join(',')}`)
        if (res.status !== 200) throw new NetworkError('QQ 音乐播放链接接口请求失败')
        for (const quality of map.qualities) {
            const url = pickUrl(res.body?.urls, quality)
            if (url) return { isTrial: false, quality, url }
        }

        const trialRes = await resolveRequest(`${base}&tiers=try`)
        const trialUrl = trialRes.status === 200 ? pickUrl(trialRes.body?.urls, 'Standard') : ''
        if (trialUrl) {
            return { isTrial: true, trial: { startMs: 0, endMs: TRIAL_MS }, quality: 'Standard', url: trialUrl }
        }

        if (!isLogin()) throw new RequireLoginError('该歌曲需要登录 QQ 音乐后才能播放')
        if (Number(qq?.pay?.payPlay ?? 0) > 0) throw new RequireVIPError('该歌曲需要 QQ 音乐会员权限才能播放')
        throw new UnavailableError('该歌曲暂无可用播放链接')
    })

    ctx.registerCommand('getSongLyric', async (args: LyricArgs = {}) => {
        const { BadRequest, NetworkError } = ctx.sdk.errors
        const mid = String(args.song?.pluginSongId ?? '').trim()
        if (!mid) throw new BadRequest('缺少歌曲标识')
        const encoded = encodeURIComponent(mid)

        const lrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=0&roma=1`)
        if (lrcRes.status !== 200) throw new NetworkError('QQ 音乐歌词接口请求失败')

        const result: leafy.Plugin.SongLyric = { lyric: String(lrcRes.body?.lyric ?? '') }
        const trans = stripNoTranslationLines(stripKanaLines(String(lrcRes.body?.tlyric ?? ''))).trim()
        if (trans) result.tlyric = trans
        // 罗马音是 QRC XML（逐字），转成 LRC 文本再交给宿主；纯文本时原样给
        const romaRaw = String(lrcRes.body?.rlyric ?? '').trim()
        if (romaRaw) {
            const romaText = parseLyricPlain(romaRaw).lyric || romaRaw
            if (romaText.trim()) result.rlyric = romaText
        }

        const qrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=1`)
        if (qrcRes.status === 200) {
            const parsed = parseLyricPlain(String(qrcRes.body?.lyric ?? ''))
            if (parsed.klyric && parsed.klyric.length > 0) result.klyric = parsed.klyric
            // 没有普通 LRC 时用 QRC 反推（有些歌只给 XML）
            if (!result.lyric.trim() && parsed.lyric) result.lyric = parsed.lyric
        }

        return result
    })

    ctx.logger.info('QQ 音乐插件已初始化')

    return {
        dispose() {
            // 扫码轮询、续期巡检与自动同步定时器不能跨插件生命周期存活
            cancelAutoSync()
            session.dispose()
        },
    }
}
