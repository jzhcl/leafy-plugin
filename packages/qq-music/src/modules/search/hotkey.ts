/**
 * 热搜词
 * ------------------------------------------------------------------
 * CGI 口径来自 Python 参考项目（qqmusic_api/modules/search.py:55-66），
 * 匿名态实测通过：`vec_hotkey` 返回 30 条，取 `query` 字段。
 */

import { getSearchId } from '../../utils/crypto'
import type { RequestResult } from '../../utils/request'

export default async function hotkey(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const res = await request(
        'music.musicsearch.HotkeyService',
        'GetHotkeyForQQMusicMobile',
        { search_id: getSearchId() },
        { cookie: query.cookie }
    )

    const vec: any[] = res.body?.vec_hotkey || res.body?.hotkey || []
    const items = vec
        .map((item) => String(item?.query ?? item?.title ?? '').trim())
        .filter((s) => s.length > 0)

    return {
        status: res.status,
        body: { code: 200, items, raw: res.body },
        cookie: res.cookie,
    }
}
