
import type { LoginType, Session } from './session.ts'
import { getUin } from './utils/credential.ts'
import { fetchPlaylistTracks, fetchUserPlaylists } from './playlist-source.ts'
import type { ImportTarget, PlaylistImporter } from './playlist-import.ts'

interface ViewEventLike {
    payload?: unknown
}

export function registerSessionActions(ctx: PluginContext, session: Session): void {
    ctx.view.handle('qq:getStatus', () => session.getStatus())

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
        const list = await fetchUserPlaylists(uin)
        ctx.logger.info(`获取用户歌单：${list.length} 个`)
        return list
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
        const payload = (event?.payload ?? {}) as { songs?: leafy.Plugin.Song[]; target?: ImportTarget }
        void importer.importSongs(payload.songs ?? [], payload.target ?? {}).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('qq:importPlaylist', (event: ViewEventLike | undefined) => {
        const payload = (event?.payload ?? {}) as { id?: unknown; name?: unknown; coverUrl?: unknown }
        const id = String(payload.id ?? '').trim()
        if (!id) throw new Error('缺少歌单 ID')
        const name = String(payload.name ?? '').trim() || 'QQ音乐歌单'
        const coverUrl = typeof payload.coverUrl === 'string' && payload.coverUrl ? payload.coverUrl : undefined
        void importer.importWholePlaylist(id, name, coverUrl).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('qq:importCancel', () => {
        importer.cancelImport()
        return { cancelled: true }
    })
}
