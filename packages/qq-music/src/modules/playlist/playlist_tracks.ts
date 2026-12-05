/**
 * 歌单曲目（分页）
 * ------------------------------------------------------------------
 * `music.srfDissInfo.DissInfo/CgiGetDiss`（实测）：
 *   param  { disstid: tid, song_begin, song_num, onlysonglist: 1, orderlist: 1 }
 *   resp   { songlist: [...], total_song_num, hasmore }
 *
 * 曲目结构与搜索一致（mid / name / interval / singer / album / file / pay），
 * 所以能直接复用 mapper.toLPSong。
 */

import type { RequestResult } from '../../utils/request'

/** 单次最多取多少：接口允许更多，但一次 300 已经足够详情页首屏 */
export const TRACK_PAGE_SIZE = 300

export default async function playlistTracks(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const disstid = Number(query.id ?? query.disstid)
    if (!disstid) return { status: 400, body: { code: 400, msg: '缺少合法的歌单 ID' }, cookie: [] }

    const limit = Math.min(Math.max(Number(query.limit) || TRACK_PAGE_SIZE, 1), 1000)
    const offset = Math.max(Number(query.offset) || 0, 0)

    const res = await request(
        'music.srfDissInfo.DissInfo',
        'CgiGetDiss',
        {
            disstid,
            dirid: 0,
            tag: 0,
            song_begin: offset,
            song_num: limit,
            userinfo: 0,
            orderlist: 1,
            onlysonglist: 1,
        },
        { cookie: query.cookie }
    )

    const songs: any[] = Array.isArray(res.body?.songlist) ? res.body.songlist : []
    const total = Number(res.body?.total_song_num) || songs.length
    const hasMore = Boolean(res.body?.hasmore) && offset + songs.length < total

    return {
        status: res.status,
        body: { code: 200, songs, total, hasMore: hasMore || offset + songs.length < total },
        cookie: res.cookie,
    }
}
