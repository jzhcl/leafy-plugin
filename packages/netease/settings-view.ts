/**
 * 插件视图 action 注册层。
 *
 * 页面侧通过 sdk.request(action, payload) 调到这里注册的 handler，
 * Result 由宿主 ctx.view.handle 机制构造（handler 返回值即 Result.value）。
 * 后端主动推状态用 ctx.view.send（页面 sdk.on 订阅）。
 *
 * 这里只做薄封装：状态都在 session / playlist-import 里。
 */

import type { Session } from './session.ts'
import { fetchUserPlaylists, fetchPlaylistTracks } from './playlist-source.ts'
import type { PlaylistImporter, ImportTarget } from './playlist-import.ts'

const ALLOWED_EXTERNAL_URLS = [
    'https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced',
]

/** 注册登录 / 账号相关 action；返回取消注册函数（本 ctx 无 unhandle，故为空） */
export function registerSessionActions(ctx: PluginContext, session: Session): void {
    /** 首帧快照：账号 + 登录状态。未到期只确认定时器在排，不阻塞 */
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

    /** 外链白名单：只放行项目主页 */
    ctx.view.handle('ncm:openExternal', (event) => {
        const url = String((event.payload as { url?: unknown } | undefined)?.url ?? '')
        if (!ALLOWED_EXTERNAL_URLS.includes(url)) throw new Error('该链接不在允许范围内')
        return ctx.message.info(`请在浏览器打开：${url}`)
    })
}

/** 注册歌单相关 action：用户歌单、分页钻取、宿主歌单候选、导入 */
export function registerPlaylistActions(
    ctx: PluginContext,
    session: Session,
    importer: PlaylistImporter,
): void {
    /** 当前登录用户的歌单 */
    ctx.view.handle('ncm:playlists', async () => {
        const account = await session.getAccount()
        if (!account.loggedIn || !account.user) throw new Error('请先登录再导入歌单')
        return fetchUserPlaylists(account.user.uid)
    })

    /** 歌单歌曲分页（视图每次追加一页，避免大歌单一次全渲染） */
    ctx.view.handle('ncm:playlistTracks', (event) => {
        const payload = (event.payload ?? {}) as { id?: string; offset?: number; limit?: number }
        if (!payload.id) throw new Error('缺少歌单 ID')
        return fetchPlaylistTracks(payload.id, payload.offset ?? 0, payload.limit ?? 200)
    })

    /** 宿主已有歌单候选（含内置「我喜欢」，由 ctx.sdk.getAllPlaylists 提供） */
    ctx.view.handle('ncm:hostPlaylists', async () => {
        const r = await ctx.sdk.getAllPlaylists()
        if (!r.success) throw new Error(r.error)
        return r.value
    })

    /** 启动导入：立即返回（大歌单要跑几十秒，request 会超时），进度走 view.send */
    ctx.view.handle('ncm:importStart', (event) => {
        const payload = (event.payload ?? {}) as { songs?: leafy.Plugin.Song[]; target?: ImportTarget }
        void importer.importSongs(payload.songs ?? [], payload.target ?? {}).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    /** 整单导入：拉取 + 写入都在后端做 */
    ctx.view.handle('ncm:importPlaylist', (event) => {
        const payload = (event.payload ?? {}) as {
            id?: string; name?: string; coverUrl?: string
        }
        if (!payload.id) throw new Error('缺少歌单 ID')
        void importer.importWholePlaylist(payload.id, payload.name || '网易云歌单', payload.coverUrl).catch((err) => {
            ctx.message.error(`导入失败：${(err as Error)?.message ?? err}`)
        })
        return { started: true }
    })

    ctx.view.handle('ncm:importCancel', () => {
        importer.cancelImport()
        return { cancelled: true }
    })
}
