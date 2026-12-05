/**
 * 歌词（含 QRC 逐字）
 * ------------------------------------------------------------------
 * `music.musichallSong.PlayLyricInfo/GetPlayLyricInfo`（crypt=1）返回的
 * `lyric` / `trans` / `roma` 是 **hex 密文**，需要 3DES + zlib 解密。
 * 明文有两种形态（都实测到了）：
 *   ① `<QrcInfos><Lyric_1 LyricType="1" LyricContent="[ti:…]\n[0,4410]发(0,294)如(294,294)…">`
 *   ② 纯文本歌词，没有时间轴（冷门歌只有这种）
 * 形态 ① 解析成 LRC + klyric，形态 ② 只能原样当 lyric（宿主显示静态文本）。
 */

import { qrcDecrypt } from '../../utils/crypto'
import type { RequestResult } from '../../utils/request'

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

    // qrc=1 拿逐字（返回的是加密 XML），qrc=0 拿普通 LRC + 翻译/罗马音。
    // 实测两者内容不同，不能只发一次「都要」的请求：qrc=1 时 lyric 只有 XML，没有可读的 LRC 行。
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
