
import type { LoginType, Session } from './session.ts'
import { getUin } from './utils/credential.ts'
import { fetchPlaylistTracks } from './playlist-source.ts'
import {
    HOT_GENRES, fetchUserPlaylistGroups, searchPlaylists, resolvePlaylistInput,
} from './playlist-discover.ts'
import type {
    ImportTarget, ImportSource, ImportPlaylistInfo, PlaylistImporter,
} from './playlist-import.ts'

interface ViewEventLike {
    payload?: unknown
}

export function registerSessionActions(ctx: PluginContext, session: Session): void {
    ctx.view.handle('qq:getStatus', async () => {
        const s = await session.getStatus()
        return { account: { loggedIn: Boolean(s.account), user: s.account }, login: s.login }
    })

    ctx.view.handle('qq:loginStart', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { type?: unknown }
        const type: LoginType = payload.type === 'wx' ? 'wx' : 'qq'
        return session.startLogin(type)
    })

    ctx.view.handle('qq:loginCancel', () => session.cancelLogin())

    ctx.view.handle('qq:logout', async () => {
        await session.logout()
        return session.getStatus()
    })
}

export function registerPlaylistActions(ctx: PluginContext, _session: Session, importer: PlaylistImporter): void {
    ctx.view.handle('qq:playlists', async () => {
        const uin = getUin()
        if (!uin) throw new Error('请先登录再导入歌单')
        const groups = await fetchUserPlaylistGroups(uin)
        ctx.logger.info(`获取用户歌单：喜欢 ${groups.liked.length} / 创建 ${groups.created.length} / 收藏 ${groups.collected.length}`)
        return groups
    })

    ctx.view.handle('qq:discoverCategories', () => ({ groups: [], hot: [...HOT_GENRES] }))

    ctx.view.handle('qq:discoverPlaylists', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { cat?: string; offset?: number; limit?: number }
        return searchPlaylists(payload.cat ?? '', payload.offset ?? 0, payload.limit ?? 30)
    })

    ctx.view.handle('qq:searchPlaylists', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { keyword?: string; offset?: number; limit?: number }
        return searchPlaylists(payload.keyword ?? '', payload.offset ?? 0, payload.limit ?? 30)
    })

    ctx.view.handle('qq:playlistDetail', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { input?: string }
        return resolvePlaylistInput(payload.input ?? '')
    })

    /** 歌单歌曲分页（视图每次追加一页，避免大歌单一次全渲染） */
    ctx.view.handle('qq:playlistTracks', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { id?: unknown; offset?: unknown; limit?: unknown }
        const id = String(payload.id ?? '').trim()
        if (!id) throw new Error('缺少歌单 ID')
        return fetchPlaylistTracks(id, Number(payload.offset) || 0, Number(payload.limit) || 300)
    })

    ctx.view.handle('qq:hostPlaylists', async () => {
        const r = await ctx.sdk.getAllPlaylists()
        if (!r.success) throw new Error(r.error)
        return r.value
    })

    ctx.view.handle('qq:importStart', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as {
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
        void importer.importSongs(payload.songs ?? [], payload.target ?? {}, sources).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('qq:importPlaylist', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as {
            info?: ImportPlaylistInfo
            id?: unknown
            name?: unknown
            coverUrl?: unknown
            trackCount?: unknown
        }
        const info: ImportPlaylistInfo | undefined = payload.info ?? (
            payload.id != null
                ? {
                    id: String(payload.id),
                    name: String(payload.name ?? '').trim() || 'QQ音乐歌单',
                    ...(typeof payload.coverUrl === 'string' && payload.coverUrl ? { coverUrl: payload.coverUrl } : {}),
                    ...(Number(payload.trackCount) > 0 ? { trackCount: Number(payload.trackCount) } : {}),
                }
                : undefined
        )
        if (!info?.id) throw new Error('缺少歌单 ID')
        void importer.importWholePlaylist(info).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('qq:importCancel', () => {
        importer.cancelImport()
        return { cancelled: true }
    })

    ctx.view.handle('qq:importHistory', () => importer.getHistory())

    ctx.view.handle('qq:clearHistory', () => {
        importer.clearHistory()
        return { cleared: true }
    })

    ctx.view.handle('qq:importRetry', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { historyId?: string }
        if (!payload.historyId) throw new Error('缺少导入记录 ID')
        void importer.importRetry(payload.historyId).catch((err) => {
            ctx.message.error(`重试失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('qq:bindings', () => importer.getBindings())

    ctx.view.handle('qq:bindSync', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as {
            sourceId?: string; sourceName?: string; targetPlaylistId?: string; targetName?: string
        }
        return importer.bindSync(
            payload.sourceId ?? '',
            payload.sourceName ?? '',
            payload.targetPlaylistId ?? '',
            payload.targetName,
        )
    })

    ctx.view.handle('qq:unbindSync', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { sourceId?: string }
        if (!payload.sourceId) throw new Error('缺少歌单 ID')
        return importer.unbindSync(payload.sourceId)
    })

    ctx.view.handle('qq:syncNow', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { sourceId?: string }
        void (payload.sourceId
            ? importer.syncBinding(payload.sourceId)
            : importer.syncAll()
        ).catch((err) => {
            ctx.message.error(`同步失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })
}
