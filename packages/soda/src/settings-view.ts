
import type { Session } from './session.ts'
import { fetchPlaylistTracks, fetchUserPlaylists } from './playlist-source.ts'
import type { ImportTarget, PlaylistImporter } from './playlist-import.ts'

interface ViewEventLike {
    payload?: unknown
}

export function registerSessionActions(ctx: PluginContext, session: Session): void {
    ctx.view.handle('soda:getStatus', () => session.getStatus())

    ctx.view.handle('soda:loginStart', () => session.startLogin())

    ctx.view.handle('soda:loginCancel', () => session.cancelLogin())

    ctx.view.handle('soda:sendVerifyCode', () => session.requestVerifyCode())

    ctx.view.handle('soda:submitVerifyCode', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { code?: unknown }
        return session.submitVerifyCode(String(payload.code ?? ''))
    })

    ctx.view.handle('soda:logout', async () => {
        await session.logout()
        return session.getStatus()
    })
}

export function registerPlaylistActions(ctx: PluginContext, session: Session, importer: PlaylistImporter): void {
    ctx.view.handle('soda:playlists', async () => {
        const cookie = session.getCookieHeader()
        if (!cookie) throw new Error('请先登录再导入歌单')
        const list = await fetchUserPlaylists(cookie)
        ctx.logger.info(`获取用户歌单：${list.length} 个`)
        return list
    })

    /** 歌单歌曲分页（视图每次追加一页，避免大歌单一次全渲染） */
    ctx.view.handle('soda:playlistTracks', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { id?: unknown; offset?: unknown; limit?: unknown }
        const id = String(payload.id ?? '').trim()
        if (!id) throw new Error('缺少歌单 ID')
        return fetchPlaylistTracks(id, Number(payload.offset) || 0, Number(payload.limit) || 300, session.getCookieHeader())
    })

    ctx.view.handle('soda:hostPlaylists', async () => {
        const r = await ctx.sdk.getAllPlaylists()
        if (!r.success) throw new Error(r.error)
        return r.value
    })

    ctx.view.handle('soda:importStart', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { songs?: leafy.Plugin.Song[]; target?: ImportTarget }
        void importer.importSongs(payload.songs ?? [], payload.target ?? {}).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('soda:importPlaylist', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { id?: unknown; name?: unknown; coverUrl?: unknown }
        const id = String(payload.id ?? '').trim()
        if (!id) throw new Error('缺少歌单 ID')
        const name = String(payload.name ?? '').trim() || '汽水歌单'
        const coverUrl = typeof payload.coverUrl === 'string' && payload.coverUrl ? payload.coverUrl : undefined
        void importer.importWholePlaylist(id, name, coverUrl).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('soda:importCancel', () => {
        importer.cancelImport()
        return { cancelled: true }
    })
}
