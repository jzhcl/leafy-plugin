
import { FALLBACK_SIP } from '../../utils/config.ts'
import type { RequestResult } from '../../utils/request.ts'
import { cookieToJson } from '../../utils/cookie.ts'

const TIER_MAP: Record<string, { prefix: string; ext: string; quality: string }> = {
    '128': { prefix: 'M500', ext: '.mp3', quality: 'Standard' },
    '320': { prefix: 'M800', ext: '.mp3', quality: 'HQ' },
    flac: { prefix: 'F000', ext: '.flac', quality: 'SQ' },
    master: { prefix: 'AI00', ext: '.flac', quality: 'Hi-Res' },
    try: { prefix: 'RS02', ext: '.mp3', quality: 'Standard' },
}

export default async function songUrl(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const mid = String(query.mid ?? query.id ?? '').trim()
    if (!mid) return { status: 400, body: { code: 400, msg: '缺少歌曲 mid' }, cookie: [] }

    const mediaMid = String(query.mediaMid || mid)
    const tierKeys = String(query.tiers || '128,320,flac,master')
        .split(',')
        .map((t) => t.trim())
        .filter((t) => TIER_MAP[t])

    if (tierKeys.length === 0) {
        return { status: 400, body: { code: 400, msg: '未指定有效的音质档位' }, cookie: [] }
    }

    const cookieObj = cookieToJson(query.cookie)
    const uin = query.uin || cookieObj.uin || cookieObj.qqmusic_uin || cookieObj.musicid || '0'
    const guid = query.guid || cookieObj.guid || ''

    const filenames = tierKeys.map((t) => `${TIER_MAP[t].prefix}${mediaMid}${TIER_MAP[t].ext}`)

    const res = await request(
        'music.vkey.GetVkey',
        'UrlGetVkey',
        {
            filename: filenames,
            guid,
            songmid: tierKeys.map(() => mid),
            songtype: tierKeys.map(() => 0),
            uin: String(uin),
            loginflag: 1,
            platform: '20',
            ctx: 0,
        },
        { cookie: query.cookie, guid, platform: 'web' }
    )

    const info: any[] = res.body?.midurlinfo || []
    const sips: string[] = Array.isArray(res.body?.sip) && res.body.sip.length ? res.body.sip : [FALLBACK_SIP]
    const sip = String(sips[0] || FALLBACK_SIP).replace(/^http:\/\//i, 'https://')

    const urls: Record<string, string> = {}
    const results: Record<string, { result: number; purlLen: number }> = {}

    for (let i = 0; i < tierKeys.length; i++) {
        const tier = tierKeys[i]
        const item = info[i] || {}
        const purl = String(item.purl || '')
        const resultCode = Number(item.result ?? -1)
        results[tier] = { result: resultCode, purlLen: purl.length }
        // purl 为空 = 无权限/无该档资源；RS02 是试听片段，只有显式要 try 时才保留
        if (!purl) continue
        if (tier !== 'try' && purl.includes('RS02')) continue
        urls[TIER_MAP[tier].quality] = `${sip}${purl}`
    }

    return {
        status: res.status,
        body: { code: 200, urls, results, tierKeys },
        cookie: res.cookie,
    }
}
