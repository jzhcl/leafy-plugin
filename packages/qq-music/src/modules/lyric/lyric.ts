
import { qrcDecrypt } from '../../utils/crypto.ts'
import type { RequestResult } from '../../utils/request.ts'

/** 与 qrc.ts 保持单一真相：解密只在这里做 */
export function decryptMaybe(value: unknown): string {
    const raw = String(value ?? '').trim()
    if (!raw) return ''
    if (/^[0-9a-fA-F]+$/.test(raw) && raw.length % 2 === 0) {
        const plain = qrcDecrypt(raw)
        if (plain) return plain
    }
    return raw
}

export default async function lyric(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const mid = String(query.mid ?? query.id ?? '').trim()
    if (!mid) return { status: 400, body: { code: 400, msg: '缺少歌曲 mid' }, cookie: [] }

    const wantQrc = String(query.qrc ?? '1') !== '0'

    const numeric = /^\d+$/.test(mid)
    const param: Record<string, any> = {
        crypt: 1,
        lrc_t: 0,
        qrc: wantQrc ? 1 : 0,
        qrc_t: 0,
        roma: query.roma ? 1 : 0,
        roma_t: 0,
        trans: wantQrc ? 0 : 1,
        trans_t: 0,
        type: 1,
    }
    if (numeric) param.songId = Number(mid)
    else param.songMid = mid

    const res = await request('music.musichallSong.PlayLyricInfo', 'GetPlayLyricInfo', param, {
        cookie: query.cookie,
        platform: 'web',
    })

    return {
        status: res.status,
        body: {
            code: 200,
            lyric: decryptMaybe(res.body?.lyric),
            tlyric: decryptMaybe(res.body?.trans),
            rlyric: decryptMaybe(res.body?.roma),
            raw: { songName: res.body?.songName ?? '' },
        },
        cookie: res.cookie,
    }
}
