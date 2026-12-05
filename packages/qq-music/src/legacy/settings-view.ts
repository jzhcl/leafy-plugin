/**
 * 设置视图后端（lp.ui.handle / on）
 * ------------------------------------------------------------------
 * 视图只发消息 + 渲染，所有网络与存储都在这里。
 * action 统一带 `qq:` 前缀；返回值即响应体，throw 即失败（宿主包装成 Result）。
 *
 * ⚠️ handle 的回调收到的是 **ViewEvent 对象**（`{action, payload, pluginId, viewId, timestamp}`），
 * 不是裸 payload —— 宿主 host.ts:597-607 直接 `handler(event)`。读参数一律 `event.payload`。
 */

import { ACTION_PREFIX } from './constants'
import { fetchPlaylistTracks, fetchUserPlaylists } from './playlist-source'
import {
    cancelImport,
    importSongs,
    type ImportSource,
    type ImportTarget,
} from './playlist-import'
import { getUin } from '../utils/credential'
import { getSettings, updateSettings } from './settings-store'
import {
    cancelLogin,
    getCachedAccount,
    getLoginState,
    logout,
    refreshAccount,
    startLogin,
    type LoginState,
    type LoginType,
} from './session'

const a = (name: string): string => `${ACTION_PREFIX}${name}`

interface StatusSnapshot {
    settings: ReturnType<typeof getSettings>
    account: ReturnType<typeof getCachedAccount>
    login: LoginState
}

interface ViewEventLike {
    payload?: unknown
}

function readPayload(event: ViewEventLike | undefined): Record<string, unknown> {
    const payload = event?.payload
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
}

function snapshot(): StatusSnapshot {
    return { settings: getSettings(), account: getCachedAccount(), login: getLoginState() }
}

export function registerSettingsView(): void {
    lp.ui.handle(a('getStatus'), async (): Promise<StatusSnapshot> => {
        // 有登录态但没缓存账号（换设备/清缓存）→ 补拉一次
        let account = getCachedAccount()
        if (!account) account = await refreshAccount()
        return { settings: getSettings(), account, login: getLoginState() }
    })

    lp.ui.handle(a('loginStart'), async (event: ViewEventLike): Promise<LoginState> => {
        const type: LoginType = readPayload(event).type === 'wx' ? 'wx' : 'qq'
        return startLogin(type)
    })

    lp.ui.handle(a('loginCancel'), async (): Promise<StatusSnapshot> => {
        cancelLogin()
        return snapshot()
    })

    lp.ui.handle(a('logout'), async (): Promise<StatusSnapshot> => {
        await logout()
        return { settings: getSettings(), account: null, login: getLoginState() }
    })

    lp.ui.handle(a('setSettings'), async (event: ViewEventLike): Promise<ReturnType<typeof updateSettings>> => {
        const patch = readPayload(event)
        return updateSettings({ allowTrial: patch.allowTrial as boolean | undefined })
    })

    lp.ui.handle(a('refreshAccount'), async (): Promise<ReturnType<typeof getCachedAccount>> => {
        return refreshAccount()
    })

    /** 用系统浏览器打开外链（视图在沙箱 iframe 里，自己开窗口会被拦） */
    lp.ui.handle(a('openExternal'), async (event: ViewEventLike): Promise<{ ok: true }> => {
        const url = String(readPayload(event).url || '').trim()
        if (!/^https?:\/\//i.test(url)) throw new Error('只允许打开 http/https 链接')
        const res = await lp.utils.openExternal(url)
        if (!res?.success) throw new Error(res?.error || '打开链接失败')
        return { ok: true }
    })

    // ---- 歌单 ----
    lp.ui.handle(a('playlists'), async () => {
        const uin = getUin()
        if (!uin) throw new Error('未登录，无法获取歌单')
        return fetchUserPlaylists(uin)
    })

    lp.ui.handle(a('playlistTracks'), async (event: ViewEventLike) => {
        const payload = readPayload(event)
        const id = String(payload.id || '')
        const offset = Number(payload.offset) || 0
        const limit = Number(payload.limit) || 300
        return fetchPlaylistTracks(id, offset, limit)
    })

    lp.ui.handle(a('hostPlaylists'), async () => {
        const list = await lp.playlist.getAll()
        return list.map((p) => ({ id: p.id, name: p.name }))
    })

    lp.ui.handle(a('importStart'), async (event: ViewEventLike) => {
        const payload = readPayload(event)
        const songs = Array.isArray(payload.songs) ? (payload.songs as LP.Plugin.Song[]) : []
        const target: ImportTarget = {
            playlistId: typeof payload.playlistId === 'string' ? payload.playlistId : undefined,
            name: typeof payload.name === 'string' ? payload.name : undefined,
            pic: typeof payload.pic === 'string' ? payload.pic : undefined,
        }
        const source = payload.source as ImportSource | undefined
        return importSongs(songs, target, { source, whole: payload.whole === true })
    })

    lp.ui.handle(a('importCancel'), async () => {
        cancelImport()
        return { cancelled: true }
    })

    // 视图卸载时停轮询，避免后台一直打接口
    lp.ui.on('@closed', () => {
        cancelLogin()
        cancelImport()
    })
}
