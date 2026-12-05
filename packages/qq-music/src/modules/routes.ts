/**
 * 路由表 + 统一分发
 * ------------------------------------------------------------------
 * 分层：modules/ 只做「参数构造 + 调 request」，client/ 负责把结果
 * 收敛成宿主契约（LP.Plugin.Song 等）。路由 key 用接口名（与参考项目路由风格一致），
 * 插件内部调用一律走 resolveRequest，不直接调模块函数（cookie 注入只在这一层做）。
 */

import type { RequestResult } from '../utils/request'
import { request as createRequest } from '../utils/request'
import { getCookieString, getDeviceGuid } from '../utils/credential'

import search from './search/search'
import hotkey from './search/hotkey'
import suggest from './search/suggest'
import songUrl from './song/song_url'
import lyric from './lyric/lyric'
import qqQrCreate from './login/qq_qr_create'
import qqQrCheck from './login/qq_qr_check'
import wxQrCreate from './login/wx_qr_create'
import wxQrCheck from './login/wx_qr_check'
import loginStatus from './login/login_status'
import loginRefresh from './login/login_refresh'
import userDetail from './user/user_detail'
import userPlaylist from './user/user_playlist'
import playlistTracks from './playlist/playlist_tracks'

export type ModuleFn = (query: Record<string, any>, request: typeof createRequest) => Promise<RequestResult>

/** 路由名 -> 模块默认导出。每移植一个接口在此登记一项。 */
export const routes: Record<string, ModuleFn> = {
    '/search': search,
    '/search/hot': hotkey,
    '/search/suggest': suggest,
    '/song/url': songUrl,
    '/lyric': lyric,
    '/login/qq/create': qqQrCreate,
    '/login/qq/check': qqQrCheck,
    '/login/wx/create': wxQrCreate,
    '/login/wx/check': wxQrCheck,
    '/login/status': loginStatus,
    '/login/refresh': loginRefresh,
    '/user/detail': userDetail,
    '/user/playlist': userPlaylist,
    '/playlist/tracks': playlistTracks,
}

/**
 * 把 `path?query` 解析成分发调用。
 * 未显式传 cookie 时自动注入当前登录态（游客时注入空对象，不影响匿名请求）。
 */
export async function resolveRequest(pathAndQuery: string): Promise<RequestResult> {
    const [path, queryString = ''] = pathAndQuery.split('?')
    const route = routes[path]
    if (!route) {
        return { status: 404, body: { code: 404, msg: `unknown route: ${path}` }, cookie: [] }
    }

    const query: Record<string, any> = {}
    for (const [k, v] of new URLSearchParams(queryString)) query[k] = v

    if (!query.cookie) {
        const cookie = getCookieString()
        if (cookie) query.cookie = cookie
    }
    // 设备 guid 必须稳定且非空：vkey 请求缺 guid 会拿不到 purl（实测空 guid → 无链接）
    if (!query.guid) query.guid = getDeviceGuid()

    try {
        return await route(query, createRequest)
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return { status: 500, body: { code: 500, msg }, cookie: [] }
    }
}
