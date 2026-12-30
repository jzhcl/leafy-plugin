
import { getSearchId } from '../../utils/crypto.ts'
import type { RequestResult } from '../../utils/request.ts'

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
