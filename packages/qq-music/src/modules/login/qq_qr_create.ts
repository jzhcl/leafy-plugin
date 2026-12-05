/**
 * QQ 扫码登录 —— 生成二维码（手机 QQ 扫）
 * ------------------------------------------------------------------
 * ptqrshow 直接返回 PNG（实测 441 字节）+ `qrsig` Cookie。
 * 二维码图片以 base64 交给视图，视图不碰网络。
 *
 * 后续轮询用 `ptqrtoken = hash33(qrsig)`，见 qq_qr_check。
 */

import { PTLOGIN_QR_SHOW, PTLOGIN_U1 } from '../../utils/config'
import { hash33, getStableGuid } from '../../utils/crypto'
import { parseSetCookie } from '../../utils/cookie'
import type { RequestResult } from '../../utils/request'

export default async function qqQrCreate(
    _query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const url =
        `${PTLOGIN_QR_SHOW}?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}` +
        `&daid=383&pt_3rd_aid=100497308&u1=${encodeURIComponent(PTLOGIN_U1)}`

    const res = await request(url, {
        headers: {
            Referer: 'https://xui.ptlogin2.qq.com/',
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        responseType: 'arraybuffer',
        timeout: 15_000,
    })

    if (res.status !== 200) {
        return { status: res.status, body: { code: res.status, msg: '获取 QQ 二维码失败' }, cookie: [] }
    }

    const cookies = parseSetCookie(res.cookie)
    const qrsig = cookies.qrsig || ''
    if (!qrsig) {
        return { status: 500, body: { code: 500, msg: '未拿到 qrsig，二维码接口可能已变更' }, cookie: [] }
    }

    const buffer: Buffer | undefined = Buffer.isBuffer(res.body) ? res.body : undefined
    const qrimg = buffer ? `data:image/png;base64,${buffer.toString('base64')}` : ''

    return {
        status: 200,
        body: {
            code: 200,
            type: 'qq',
            qrsig,
            ptqrtoken: hash33(qrsig),
            // 同一二维码会话派生固定 guid，登录成功时写入 Cookie
            guid: getStableGuid(qrsig),
            qrimg,
            /**
             * ptqrshow 还会下发别的 Cookie（pt_login_sig 等），后续 check_sig 依赖这一套，
             * 只带 qrsig 可能会在换票步失败 —— 这里原样交给会话层带回去。
             */
            cookies,
        },
        cookie: res.cookie,
    }
}
