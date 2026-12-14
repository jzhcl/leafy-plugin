/**
 * leafy 插件入口 —— 网易云音乐音源。
 *
 * 契约：导出 setup(ctx)，在 setup 里用 ctx.registerCommand 注册命令；
 * 宿主按 plugin.json 的 contributions 声明取用。命令 handler 收一个 args 对象。
 *
 * 命令入参形状由宿主决定：`{ pluginId, pluginSongId, meta, quality }`。
 * 插件侧主键在**顶层 `pluginSongId`**，`meta` 里没有它（`meta` 是 `SongMeta`）。
 * 写插件时按这个形状取值，不要假定主键在 `meta` 里。
 */
import { bootstrap, call, getCredentials, type NcmResponse } from './ncm.ts'
import { Session } from './session.ts'
import { PlaylistImporter } from './playlist-import.ts'
import { registerSessionActions, registerPlaylistActions } from './settings-view.ts'
import { QUALITY_TO_LEVEL, mergeDetail, toSong, toLyric } from './mapper.ts'
import { matchLyricLine, shouldComplete } from './lyricHint.ts'

const ok = (res: NcmResponse | undefined): boolean =>
    res?.status === 200 && res?.body?.code === 200

/** 宿主传入的注册入参形状（与 lp.d.ts 的 PluginContext 对齐，这里只取用到的部分） */
interface SetupCtx {
    storage: PluginStorage
    logger: { info(...args: unknown[]): void }
    registerCommand(command: string, handler: (args: any) => unknown): void
    view: PluginView
}

interface SearchArgs {
    keyword?: string
    page?: number
    pageSize?: number
}

interface LinkArgs {
    pluginSongId?: string | number
    quality?: string
}

interface LyricArgs {
    pluginSongId?: string | number
}

/** 网易云 song_detail 一次最多传这么多 id，分片兜底 */
const DETAIL_CHUNK = 100

/**
 * 批量补 song_detail 字段。
 *
 * 为什么要补：cloudsearch 不返回 `mainTitle` / `additionalTitle`（网易云官方已拆好的标题），
 * 也不返回 `hr` / `a` 两档音质。实测括号形态的歌 12/13 能靠官方拆分拿到干净标题，
 * 自己写正则远不如它稳。
 *
 * 失败不致命：detail 挂了就退回 cloudsearch 原字段，解析层还有 L1/L2 兜底。
 */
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

/**
 * 补全歌词命中片段。
 *
 * 服务端在「错字」查询时会把没匹配的前缀裁掉（`你有一朵花的名字` → 只剩 `花的名字`），
 * 这时拉整首歌词、按 LCS 重新对齐，才能像源站客户端那样把整句显示出来。
 * 只在 `shouldComplete` 判定被裁时才请求，正常查询零额外开销。
 *
 * 单首失败就保留服务端原摘要 —— 补全只是锦上添花，不能让整页搜索失败。
 */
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
                    // 保留原摘要
                }
            }),
        )
    }
}

/** 宿主加载入口：setup 只调一次，5 个命令按清单声明注册。 */
export async function setup(ctx: SetupCtx): Promise<{ dispose(): void }> {
    await bootstrap(ctx)
    // 会话：扫码登录 + 定时换票。action 注册在视图侧，定时器生命周期跟随插件。
    const session = new Session(ctx as PluginContext, getCredentials())
    session.ensureSessionRefresh()
    registerSessionActions(ctx as PluginContext, session)
    const importer = new PlaylistImporter(ctx as PluginContext, session)
    registerPlaylistActions(ctx as PluginContext, session, importer)

    ctx.registerCommand('search', async ({ keyword = '', page = 1, pageSize = 20 }: SearchArgs = {}) => {
        const size = Math.max(1, Number(pageSize) || 20)
        const offset = (Math.max(1, Number(page) || 1) - 1) * size
        const res = await call('cloudsearch', {
            keywords: String(keyword).trim(),
            offset,
            limit: size,
        })
        const result = ok(res) ? (res.body.result ?? {}) : {}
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
        const result = ok(res) ? (res.body.result ?? {}) : {}
        const names = ['songs', 'artists', 'albums'].flatMap((key) =>
            (result[key] ?? []).map((item: { name?: string }) => String(item?.name ?? '')).filter(Boolean),
        )
        return { items: [...new Set(names as string[])].slice(0, 10) }
    })

    ctx.registerCommand('hotSearch', async () => {
        const res = await call('search_hot', {})
        const hots: { first?: string }[] = ok(res) ? (res.body.result?.hots ?? []) : []
        return { items: hots.map((item) => String(item?.first ?? '')).filter(Boolean) }
    })

    ctx.registerCommand('getSongLink', async ({ pluginSongId, quality = 'Standard' }: LinkArgs = {}) => {
        if (!pluginSongId) return null
        const res = await call('song_url_v1', {
            id: pluginSongId,
            level: QUALITY_TO_LEVEL[quality] ?? 'standard',
        })
        return ok(res) ? (res.body.data?.[0]?.url ?? null) : null
    })

    ctx.registerCommand('getSongLyric', async ({ pluginSongId }: LyricArgs = {}) => {
        if (!pluginSongId) return { success: false }
        // /lyric/new 一次返回 lrc / tlyric / romalrc / yrc（逐字），无需再请求旧 /lyric
        const res = await call('lyric_new', { id: pluginSongId })
        return ok(res) ? toLyric(res.body) : { success: false }
    })

    ctx.logger.info('网易云音乐插件已初始化')

    return {
        dispose() {
            // 扫码轮询与换票定时器不能跨插件生命周期存活
            session.dispose()
        },
    }
}
