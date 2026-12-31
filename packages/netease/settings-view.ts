import type { Session } from './session.ts'
import {
    fetchUserPlaylistGroups,
    searchPlaylists,
    fetchPlaylistTracks,
    fetchAllPlaylistTracks,
    fetchPlaylistCategories,
    fetchDiscoverPlaylists,
    fetchPlaylistDetail,
    subscribePlaylist,
} from './playlist-source.ts'
import type { PlaylistImporter, ImportTarget, ImportSource, ImportPlaylistInfo } from './playlist-import.ts'

const ALLOWED_EXTERNAL_URLS = [
    'https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced',
]

export function registerSessionActions(ctx: PluginContext, session: Session): void {
    ctx.view.handle('ncm:getStatus', async () => {
        session.ensureSessionRefresh()
        return {
            account: await session.getAccount(),
            login: session.getLoginState(),
        }
    })

    ctx.view.handle('ncm:loginStart', () => session.startQrLogin())
    ctx.view.handle('ncm:loginCancel', () => session.cancelQrLogin())
    ctx.view.handle('ncm:logout', () => session.endSession())

    ctx.view.handle('ncm:openExternal', (event) => {
        const url = String((event.payload as { url?: unknown } | undefined)?.url ?? '')
        if (!ALLOWED_EXTERNAL_URLS.includes(url)) throw new Error('该链接不在允许范围内')
        return ctx.message.info(`请在浏览器打开：${url}`)
    })
}

export function registerPlaylistActions(
    ctx: PluginContext,
    session: Session,
    importer: PlaylistImporter,
): void {
    ctx.view.handle('ncm:playlists', async () => {
        const account = await session.getAccount()
        if (!account.loggedIn || !account.user) throw new Error('请先登录再导入歌单')
        return fetchUserPlaylistGroups(account.user.uid)
    })

    ctx.view.handle('ncm:searchPlaylists', (event) => {
        const payload = (event.payload ?? {}) as { keyword?: string; offset?: number; limit?: number }
        return searchPlaylists(payload.keyword ?? '', payload.offset ?? 0, payload.limit ?? 30)
    })

    ctx.view.handle('ncm:playlistTracks', (event) => {
        const payload = (event.payload ?? {}) as { id?: string; offset?: number; limit?: number }
        if (!payload.id) throw new Error('缺少歌单 ID')
        return fetchPlaylistTracks(payload.id, payload.offset ?? 0, payload.limit ?? 200)
    })

    ctx.view.handle('ncm:playlistAllTracks', (event) => {
        const payload = (event.payload ?? {}) as { id?: string }
        if (!payload.id) throw new Error('缺少歌单 ID')
        return fetchAllPlaylistTracks(payload.id)
    })

    ctx.view.handle('ncm:hostPlaylists', async () => {
        const r = await ctx.sdk.getAllPlaylists()
        if (!r.success) throw new Error(r.error)
        return r.value
    })

    ctx.view.handle('ncm:discoverCategories', () => fetchPlaylistCategories())

    ctx.view.handle('ncm:discoverPlaylists', (event) => {
        const payload = (event.payload ?? {}) as { cat?: string; offset?: number; limit?: number }
        return fetchDiscoverPlaylists(payload.cat, payload.offset, payload.limit)
    })

    ctx.view.handle('ncm:playlistDetail', (event) => {
        const payload = (event.payload ?? {}) as { input?: string }
        return fetchPlaylistDetail(payload.input ?? '')
    })

    ctx.view.handle('ncm:subscribePlaylist', async (event) => {
        const account = await session.getAccount()
        if (!account.loggedIn || !account.user) throw new Error('请先登录再收藏歌单')
        const payload = (event.payload ?? {}) as { input?: string }
        return subscribePlaylist(payload.input ?? '')
    })

    ctx.view.handle('ncm:importStart', (event) => {
        const payload = (event.payload ?? {}) as {
            songs?: leafy.Plugin.Song[]
            target?: ImportTarget
            sources?: ImportSource[]
            sourceId?: string
            sourceName?: string
        }
        const sources = payload.sources ?? (
            payload.sourceId || payload.sourceName
                ? [{ id: payload.sourceId, name: payload.sourceName }]
                : undefined
        )
        void importer.importSongs(
            payload.songs ?? [],
            payload.target ?? {},
            sources,
        ).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('ncm:importPlaylist', (event) => {
        const payload = (event.payload ?? {}) as { info?: ImportPlaylistInfo }
        if (!payload.info?.id) throw new Error('缺少歌单 ID')
        void importer.importWholePlaylist(payload.info).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('ncm:importCancel', () => {
        importer.cancelImport()
        return { cancelled: true }
    })

    ctx.view.handle('ncm:importHistory', () => importer.getHistory())

    ctx.view.handle('ncm:clearHistory', () => {
        importer.clearHistory()
        return { cleared: true }
    })

    ctx.view.handle('ncm:importRetry', (event) => {
        const payload = (event.payload ?? {}) as { historyId?: string }
        if (!payload.historyId) throw new Error('缺少导入记录 ID')
        void importer.importRetry(payload.historyId).catch((err) => {
            ctx.message.error(`重试失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('ncm:bindings', () => importer.getBindings())

    ctx.view.handle('ncm:bindSync', (event) => {
        const payload = (event.payload ?? {}) as {
            sourceId?: string; sourceName?: string; targetPlaylistId?: string; targetName?: string
        }
        return importer.bindSync(
            payload.sourceId ?? '',
            payload.sourceName ?? '',
            payload.targetPlaylistId ?? '',
            payload.targetName,
        )
    })

    ctx.view.handle('ncm:unbindSync', (event) => {
        const payload = (event.payload ?? {}) as { sourceId?: string }
        if (!payload.sourceId) throw new Error('缺少歌单 ID')
        return importer.unbindSync(payload.sourceId)
    })

    ctx.view.handle('ncm:syncNow', (event) => {
        const payload = (event.payload ?? {}) as { sourceId?: string }
        void (payload.sourceId
            ? importer.syncBinding(payload.sourceId)
            : importer.syncAll()
        ).catch((err) => {
            ctx.message.error(`同步失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })
}
