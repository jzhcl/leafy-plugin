/**
 * 微信扫码登录 —— 轮询 + 换票
 * ------------------------------------------------------------------
 * 轮询 `lp.open.weixin.qq.com/connect/l/qrconnect`，响应是一段脚本：
 *   window.wx_errcode=408; window.wx_code=''
 * 错误码语义（与官方 qrconnect 一致）：
 *   408 未扫 / 404 已扫待确认 / 403 取消 / 402 过期 / 405 授权成功（带 wx_code）
 * 405 时把 code 交给 `music.login.LoginServer/Login`（tmeLoginType=1）换 QQ 音乐凭据。
 */

import { WX_QR_POLL } from '../../utils/config'
import { getStableGuid } from '../../utils/crypto'
import { cookieToString } from '../../utils/cookie'
import { credentialFromPayload } from '../../utils/credential'
import { requestCgi, requestRaw, type RequestResult } from '../../utils/request'

export default async function wxQrCheck(
    query: Record<string, any>,
    _request?: unknown
): Promise<RequestResult> {
    const uuid = String(query.uuid || '')
    if (!uuid) return { status: 400, body: { code: 400, msg: '缺少 uuid' }, cookie: [] }
    const guid = String(query.guid || getStableGuid(uuid))

    // 带上创建二维码那一步的会话 Cookie：微信把「已扫/已确认」状态绑在这个会话上
    const cookies = parseCookieMap(query.cookies)
    const headers: Record<string, string> = {
        Referer: 'https://open.weixin.qq.com/',
        'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    }
    if (Object.keys(cookies).length > 0) headers.Cookie = cookieToString(cookies)

    const poll = await requestRaw(`${WX_QR_POLL}?uuid=${uuid}&_=${Date.now()}`, {
        headers,
        // 微信这条是**长轮询**：请求会挂起直到用户操作或服务端 ~25s 超时。
        // 超时必须大于这个量级，否则每次都在「正常等待」里被判失败。
        timeout: 35_000,
    })

    const text = poll.text || ''
    const matched = /window\.wx_errcode=(\d+);window\.wx_code='([^']*)'/.exec(text)
    if (!matched) {
        log(`wx poll status=${poll.status} 未匹配 errcode，bodyLen=${text.length}`)
        return { status: 200, body: { code: 801, msg: '等待扫码' }, cookie: [] }
    }

    const errCode = Number(matched[1])
    const wxCode = matched[2] || ''
    log(`wx poll status=${poll.status} errcode=${errCode} hasCode=${Boolean(wxCode)}`)

    // 服务端在长轮询超时（~25s）时也回 408，这条不等于失败
    if (poll.status === 408) return { status: 200, body: { code: 801, msg: '等待扫码' }, cookie: [] }

    if (errCode === 408) return { status: 200, body: { code: 801, msg: '等待扫码' }, cookie: [] }
    if (errCode === 404) return { status: 200, body: { code: 802, msg: '已扫码，请在微信里确认' }, cookie: [] }
    if (errCode === 403) return { status: 200, body: { code: 803, msg: '已取消授权' }, cookie: [] }
    if (errCode === 402) return { status: 200, body: { code: 800, msg: '二维码已过期' }, cookie: [] }
    if (errCode !== 405 || !wxCode) {
        return { status: 200, body: { code: 801, msg: `等待扫码（${errCode}）` }, cookie: [] }
    }

    const login = await requestCgi(
        'music.login.LoginServer',
        'Login',
        { code: wxCode, strAppid: 'wx48db31d50e334801' },
        { guid, comm: { tmeLoginType: 1 } }
    )

    const credential = { ...credentialFromPayload(login.body, login.cookie), loginType: 1 }
    if (!credential.musickey || !credential.musicid) {
        return {
            status: 500,
            body: {
                code: 500,
                msg: '微信登录响应缺少 musickey 或 uin',
                step: 'wx_login',
                detail: { code: login.body?.code, bodyKeys: Object.keys(login.body || {}) },
            },
            cookie: login.cookie,
        }
    }

    return {
        status: 200,
        body: {
            code: 200,
            uin: credential.musicid,
            musickey: credential.musickey,
            guid,
            loginType: 1,
            credential,
            raw: login.body,
        },
        cookie: login.cookie,
    }
}

/** 会话层带回来的 Cookie（JSON 字符串或 "a=1; b=2"） */
function parseCookieMap(value: unknown): Record<string, string> {
    if (typeof value !== 'string' || !value) return {}
    try {
        const parsed = JSON.parse(value)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const out: Record<string, string> = {}
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) out[k] = String(v)
            return out
        }
    } catch {
        const out: Record<string, string> = {}
        for (const part of value.split(';')) {
            const item = part.trim()
            const idx = item.indexOf('=')
            if (idx > 0) out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim()
        }
        return out
    }
    return {}
}

function log(message: string): void {
    try {
        console.debug(`[qq] ${message}`)
    } catch {
        // ignore
    }
}
