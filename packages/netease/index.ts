import { bootstrap, call, getCredentials, type NcmResponse } from './ncm.ts'
import { Session } from './session.ts'
import { PlaylistImporter } from './playlist-import.ts'
import { registerSessionActions, registerPlaylistActions } from './settings-view.ts'
import { registerRecommendCommands, clearRecommendCache } from './recommend.ts'
import { registerCommentCommands } from './comments.ts'
import { QUALITY_TO_LEVEL, LEVEL_TO_QUALITY, mergeDetail, toSong, toLyric } from './mapper.ts'
import { matchLyricLine, shouldComplete } from './lyricHint.ts'

const ok = (res: NcmResponse | undefined): boolean =>
    res?.status === 200 && res?.body?.code === 200

interface SetupCtx {
    storage: PluginStorage
    logger: { info(...args: unknown[]): void }
    registerCommand(command: string, handler: (args: any) => unknown): void
    view: PluginView
    sdk: { errors: PluginErrors }
}

interface SearchArgs {
    keyword?: string
    page?: number
    pageSize?: number
}

interface LinkArgs {
    song?: { pluginSongId?: string | number }
    quality?: string
}

interface LyricArgs {
    song?: { pluginSongId?: string | number }
}

const DETAIL_CHUNK = 100

async function fetchDetails(ids: string[]): Promise<Map<string, any>> {
    const out = new Map<string, any>()
    for (let i = 0; i < ids.length; i += DETAIL_CHUNK) {
        const chunk = ids.slice(i, i + DETAIL_CHUNK)
        if (!chunk.length) continue
        try {
            const res = await call('song_detail', { ids: chunk.join(',') })
            if (!ok(res)) continue
            for (const s of res.body?.songs ?? []) {
                if (s?.id != null) out.set(String(s.id), s)
            }
        } catch {
            // 单批失败不影响整页搜索
        }
    }
    return out
}

/** 歌词补全的并发上限：只在服务端摘要被裁时触发，通常只有个位数 */
const LYRIC_CONCURRENCY = 4

async function fillLyricHints(keyword: string, items: leafy.Plugin.SearchItem[]): Promise<void> {
    const targets = items.filter((s) => shouldComplete(keyword, s.lyricSnippet))
    for (let i = 0; i < targets.length; i += LYRIC_CONCURRENCY) {
        await Promise.all(
            targets.slice(i, i + LYRIC_CONCURRENCY).map(async (item) => {
                try {
                    const res = await call('lyric', { id: item.pluginSongId })
                    const text = ok(res) ? res.body?.lrc?.lyric : undefined
                    if (typeof text !== 'string' || !text) return
                    const line = matchLyricLine(keyword, text)
                    if (line) item.lyricSnippet = [line]
                } catch {
                }
            }),
        )
    }
}

export async function setup(ctx: SetupCtx): Promise<{ dispose(): void }> {
    await bootstrap(ctx)
    // 会话：扫码登录 + 定时换票。action 注册在视图侧，定时器生命周期跟随插件。
    const session = new Session(ctx as PluginContext, getCredentials(), clearRecommendCache)
    session.ensureSessionRefresh()
    registerSessionActions(ctx as PluginContext, session)
    const importer = new PlaylistImporter(ctx as PluginContext, session)
    const cancelAutoSync = importer.scheduleAutoSync()
    registerPlaylistActions(ctx as PluginContext, session, importer)
    registerRecommendCommands(ctx as PluginContext)
    registerCommentCommands(ctx as PluginContext)

    ctx.registerCommand('search', async ({ keyword = '', page = 1, pageSize = 20 }: SearchArgs = {}) => {
        const size = Math.max(1, Number(pageSize) || 20)
        const offset = (Math.max(1, Number(page) || 1) - 1) * size
        const res = await call('cloudsearch', {
            keywords: String(keyword).trim(),
            offset,
            limit: size,
        })
        if (!ok(res)) throw new ctx.sdk.errors.NetworkError('网易云搜索接口请求失败')
        const result = res.body.result ?? {}
        const rawSongs: any[] = result.songs ?? []

        const details = await fetchDetails(rawSongs.map((s) => String(s.id ?? '')).filter(Boolean))
        // 歌曲本身（`Song`）与搜索补充信息分开构造：`lyricSnippet` 只挂在搜索项上，
        // 不进 `Song` —— 后者是「添加这首歌」的必要数据，会被宿主落库。
        const items: leafy.Plugin.SearchItem[] = rawSongs.map((raw) => {
            const song = toSong(mergeDetail(raw, details.get(String(raw.id ?? ''))))
            const lyrics = raw.lyrics
            return Array.isArray(lyrics) && lyrics.length
                ? { ...song, lyricSnippet: lyrics.map((s) => String(s)) }
                : song
        })
        await fillLyricHints(String(keyword).trim(), items)

        return {
            items,
            total: Number(result.songCount ?? items.length),
            isEnd: items.length < size,
        }
    })

    ctx.registerCommand('searchSuggest', async ({ keyword = '' }: { keyword?: string } = {}) => {
        const res = await call('search_suggest', { keywords: String(keyword).trim() })
        if (!ok(res)) throw new ctx.sdk.errors.NetworkError('网易云搜索建议接口请求失败')
        const result = res.body.result ?? {}
        const names = ['songs', 'artists', 'albums'].flatMap((key) =>
            (result[key] ?? []).map((item: { name?: string }) => String(item?.name ?? '')).filter(Boolean),
        )
        return { items: [...new Set(names as string[])].slice(0, 10) }
    })

    ctx.registerCommand('hotSearch', async () => {
        const res = await call('search_hot', {})
        if (!ok(res)) throw new ctx.sdk.errors.NetworkError('网易云热门搜索接口请求失败')
        const hots: { first?: string }[] = res.body.result?.hots ?? []
        return { items: hots.map((item) => String(item?.first ?? '')).filter(Boolean) }
    })

    ctx.registerCommand('getSongLink', async ({ song, quality = 'Standard' }: LinkArgs = {}) => {
        const { BadRequest, NetworkError, UnavailableError, RequireLoginError, RequireVIPError } = ctx.sdk.errors
        const pluginSongId = song?.pluginSongId
        if (!pluginSongId) throw new BadRequest('缺少歌曲标识')
        const res = await call('song_url_v1', {
            id: pluginSongId,
            level: QUALITY_TO_LEVEL[quality] ?? 'standard',
        })
        if (!ok(res)) throw new NetworkError('网易云歌曲链接接口请求失败')
        const d = res.body.data?.[0]
        if (!d?.url) {
            if (d?.fee === 1) {
                throw getCredentials().getMUSIC_U()
                    ? new RequireVIPError('该歌曲需要网易云音乐会员才能播放')
                    : new RequireLoginError('该歌曲需要登录网易云音乐后才能播放')
            }
            throw new UnavailableError('该歌曲暂无可用播放链接')
        }
        const actual = LEVEL_TO_QUALITY[d.level]
        if (!actual) throw new UnavailableError(`未知的音质档位：${String(d.level)}`)
        const isTrial = d.freeTrialInfo != null
        return {
            isTrial,
            ...(isTrial
                ? {
                    trial: {
                        startMs: Number(d.freeTrialInfo.start ?? 0) * 1000,
                        endMs: Number(d.freeTrialInfo.end ?? 0) * 1000,
                    },
                }
                : {}),
            quality: actual,
            ...(typeof d.expi === 'number' ? { expiresIn: d.expi } : {}),
            url: d.url,
        }
    })

    ctx.registerCommand('getSongLyric', async ({ song }: LyricArgs = {}) => {
        const { BadRequest, NetworkError } = ctx.sdk.errors
        const pluginSongId = song?.pluginSongId
        if (!pluginSongId) throw new BadRequest('缺少歌曲标识')
        const res = await call('lyric_new', { id: pluginSongId })
        if (!ok(res)) throw new NetworkError('网易云歌词接口请求失败')
        return toLyric(res.body)
    })

    ctx.logger.info('网易云音乐插件已初始化')

    return {
        dispose() {
            // 扫码轮询、换票与自动同步定时器不能跨插件生命周期存活
            cancelAutoSync()
            session.dispose()
        },
    }
}
