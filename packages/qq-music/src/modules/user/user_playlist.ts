
import { toHttpsUrl } from '../../utils/url.ts'
import type { RequestResult } from '../../utils/request.ts'

export default async function userPlaylist(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const uin = String(query.uin || '').trim()
    if (!uin) return { status: 400, body: { code: 400, msg: '缺少用户 ID' }, cookie: [] }

    const res = await request(
        'music.musicasset.PlaylistBaseRead',
        'GetPlaylistByUin',
        { uin },
        { cookie: query.cookie, uin }
    )

    const raw: any[] = Array.isArray(res.body?.v_playlist) ? res.body.v_playlist : []
    const playlists = raw
        .filter((p) => p && p.tid != null)
        .map((p) => ({
            id: String(p.tid),
            name: String(p.dirName || ''),
            // 优先 picUrl（300px）：列表行只有 40px，bigpicUrl 是 600px 的白流量
            coverUrl: toHttpsUrl(p.picUrl || p.bigpicUrl) ?? '',
            trackCount: Number(p.songNum) || 0,
            liked: Number(p.opType) === 5,
            opType: Number(p.opType ?? 0) || 0,
        }))

    return {
        status: res.status,
        body: { code: 200, playlists, total: Number(res.body?.total) || playlists.length },
        cookie: res.cookie,
    }
}
