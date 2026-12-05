/**
 * 搜索（musicu.fcg CGI）
 * ------------------------------------------------------------------
 * 迁移时修正：旧实现的 `c.y.qq.com/soso/fcgi-bin/client_search_cp` 在 2026-12
 * 实测连续返回 HTTP 500（空 body），匿名搜索已不可用。
 * 而 `music.search.SearchCgiService/DoSearchForQQMusicMobile` 现在返回完整结果，
 * 字段（mid / name / interval / singer / album / file.size_* / pay）与
 * client/mapper.ts 的 QQSongRaw 完全对齐，无需改映射层。
 *
 * 参考口径：qqmusic-api-enhanced 1.0.11 module/search.js（同名 CGI + 字段清理）。
 */

import { getSearchId } from '../../utils/crypto'
import type { RequestResult } from '../../utils/request'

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

    const total = Number(dataBody.meta?.sum ?? dataBody.song?.totalnum ?? 0) || songs.length

    return {
        status: res.status,
        body: {
            code: res.status === 200 ? 200 : (Number(raw.code) || 200),
            songs,
            total,
            isEnd: songs.length < limit || page * limit >= total,
            keyword,
            raw: dataBody,
        },
        cookie: [],
    }
}
