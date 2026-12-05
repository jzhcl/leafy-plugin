/**
 * 搜索建议（smartbox）
 * ------------------------------------------------------------------
 * CGI 口径来自 Python 参考项目（qqmusic_api/modules/search.py:68-87）。
 * 匿名态实测通过：`items[].hint` 带 `<em>` 高亮标签，需要去掉再加回给宿主。
 */

import { getSearchId } from '../../utils/crypto'
import type { RequestResult } from '../../utils/request'

function stripHighlight(text: unknown): string {
    return String(text ?? '')
        .replace(/<[^>]+>/g, '')
        .trim()
}

export default async function suggest(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const keyword = String(query.keywords ?? query.keyword ?? query.w ?? '').trim()
    if (!keyword) return { status: 200, body: { code: 200, items: [] }, cookie: [] }

    const res = await request(
        'music.smartboxCgi.SmartBoxCgi',
        'GetSmartBoxResult',
        {
            search_id: getSearchId(),
            query: keyword,
            num_per_page: 0,
            page_idx: 0,
        },
        { cookie: query.cookie }
    )

    const items: any[] = res.body?.items || []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of items) {
        const text = stripHighlight(item?.hint ?? item?.title ?? item?.query)
        if (!text || seen.has(text)) continue
        seen.add(text)
        out.push(text)
        if (out.length >= 10) break
    }

    return {
        status: res.status,
        body: { code: 200, items: out, raw: res.body },
        cookie: res.cookie,
    }
}
