/**
 * 微信扫码登录 —— 生成二维码
 * ------------------------------------------------------------------
 * 走 y.qq.com 网页自己用的微信开放平台 qrconnect，返回一段 HTML，
 * 从里面抠出 `uuid`；二维码图片由开放平台按 uuid 直接给 JPEG：
 *   https://open.weixin.qq.com/connect/qrcode/<uuid>
 * 视图用 <img src> 直接加载该地址（视图是 iframe，加载远程图片不受 CORS 限制）。
 */

import { WX_QR_CONNECT } from '../../utils/config.ts'
import { getStableGuid } from '../../utils/crypto.ts'
import { parseSetCookie } from '../../utils/cookie.ts'
import type { RequestResult } from '../../utils/request.ts'

export default async function wxQrCreate(
    _query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const res = await request(WX_QR_CONNECT, {
        headers: {
            Referer: 'https://y.qq.com/',
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        timeout: 15_000,
    })

    const html = typeof res.body === 'string' ? res.body : ''
    const uuid = /uuid=([^"&]+)/.exec(html)?.[1] || ''
    if (!uuid) {
        return {
            status: res.status === 200 ? 500 : res.status,
            body: { code: 500, msg: '未取到微信二维码 uuid，接口可能已调整' },
            cookie: res.cookie,
        }
    }

    return {
        status: 200,
        body: {
            code: 200,
            type: 'wx',
            uuid,
            guid: getStableGuid(uuid),
            qrurl: `https://open.weixin.qq.com/connect/qrcode/${uuid}`,
            // 微信同样会把会话 Cookie 落在这一步，后续长轮询要带回去（否则状态机可能不前进）
            cookies: parseSetCookie(res.cookie),
        },
        cookie: res.cookie,
    }
}
