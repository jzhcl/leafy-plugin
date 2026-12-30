
import type { RequestResult } from '../utils/request.ts'
import { request as createRequest } from '../utils/request.ts'
import { getCookieString, getDeviceGuid } from '../utils/credential.ts'

import search from './search/search.ts'
import hotkey from './search/hotkey.ts'
import suggest from './search/suggest.ts'
import songUrl from './song/song_url.ts'
import lyric from './lyric/lyric.ts'
import qqQrCreate from './login/qq_qr_create.ts'
import qqQrCheck from './login/qq_qr_check.ts'
import wxQrCreate from './login/wx_qr_create.ts'
import wxQrCheck from './login/wx_qr_check.ts'
import loginStatus from './login/login_status.ts'
import loginRefresh from './login/login_refresh.ts'
import userDetail from './user/user_detail.ts'
import userPlaylist from './user/user_playlist.ts'
import playlistTracks from './playlist/playlist_tracks.ts'

export type ModuleFn = (query: Record<string, any>, request: typeof createRequest) => Promise<RequestResult>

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
    if (!query.guid) query.guid = getDeviceGuid()

    try {
        return await route(query, createRequest)
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return { status: 500, body: { code: 500, msg }, cookie: [] }
    }
}
