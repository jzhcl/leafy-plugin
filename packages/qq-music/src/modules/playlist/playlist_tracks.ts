
import type { RequestResult } from '../../utils/request.ts'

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
