
import { getSearchId } from '../../utils/crypto.ts'
import type { RequestResult } from '../../utils/request.ts'

const strip = (value: unknown): unknown =>
    typeof value === 'string' ? value.replace(/<[^>]+>/g, '').trim() : value

export default async function search(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const keyword = String(query.keywords ?? query.keyword ?? query.w ?? '').trim()
    if (!keyword) {
        return { status: 400, body: { code: 400, msg: '搜索关键词不能为空' }, cookie: [] }
    }

    const page = Math.max(Number(query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100)

    const res = await request(
        'music.search.SearchCgiService',
        'DoSearchForQQMusicMobile',
        {
            query: keyword,
            search_type: 0,
            num_per_page: limit,
            page_num: page,
            search_id: getSearchId(),
            highlight: 1,
        },
        { platform: 'desktop' },
    )

    const raw: any = res.body ?? {}
    const dataBody = raw.body ?? raw.data?.body ?? raw.data ?? raw
    const meta: any = raw.meta ?? dataBody.meta ?? raw.data?.meta
    const items: any[] = Array.isArray(dataBody.item_song)
        ? dataBody.item_song
        : (dataBody.song?.list ?? dataBody.songs ?? [])

    // 高亮标签会带进歌名/歌手名，先清掉再交给 mapper
    const songs = (Array.isArray(items) ? items : []).map((item) => {
        if (!item || typeof item !== 'object') return item
        const clean: any = { ...item }
        if (clean.name) clean.name = strip(clean.name)
        if (clean.title) clean.title = strip(clean.title)
        if (Array.isArray(clean.singer)) {
            clean.singer = clean.singer.map((s: any) =>
                s && typeof s === 'object' ? { ...s, name: strip(s.name), title: strip(s.title) } : s,
            )
        }
        if (clean.album?.name) clean.album = { ...clean.album, name: strip(clean.album.name) }
        return clean
    })

    const total = Number(meta?.sum ?? dataBody.song?.totalnum ?? 0) || songs.length
    const nextPage = Number(meta?.nextpage)

    return {
        status: res.status,
        body: {
            code: res.status === 200 ? 200 : (Number(raw.code) || 200),
            songs,
            total,
            isEnd: songs.length < limit || nextPage < 0 || page * limit >= total,
            keyword,
            raw: dataBody,
        },
        cookie: [],
    }
}
