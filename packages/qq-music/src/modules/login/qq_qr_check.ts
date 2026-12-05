/**
 * QQ 扫码登录 —— 轮询 + 换票
 * ------------------------------------------------------------------
 * 状态码用 ptuiCB 的**第一个参数**判定（这是权威信号，别用中文文案匹配）：
 *   0 = 登录成功   66 = 未扫描   67 = 已扫待确认   65 = 已过期   68 = 拒绝登录
 * 依据：Python 参考实现 QRCodeLoginEvents（qqmusic_api/models/login.py:23-27）。
 *
 * 换票四步（两个独立实现口径一致，但这里按 Python 版写法做，更抗 URL 变化）：
 *   ① ptqrlogin 拿到 ptuiCB('0', …, '<check_sig url>')
 *   ② 从该 URL 里解析 uin / ptsigx，**自己重建** check_sig 请求（不直接跟随返回的 URL）
 *   ③ graph.qq.com/oauth2.0/authorize（POST 表单，不跟随跳转）→ Location 里的 code
 *   ④ QQConnectLogin.LoginServer/QQLogin { code }（comm.tmeLoginType=2）→ Cookie
 *
 * 失败时一定带 `step` 字段：视图/日志要能指出死在哪一步，而不是「待确认」卡死。
 */

import { GRAPH_AUTHORIZE, PTLOGIN_CHECK_SIG, PTLOGIN_QR_CHECK, PTLOGIN_U1 } from '../../utils/config'
import { getGtk, getStableGuid } from '../../utils/crypto'
import { cookieToString, parseSetCookie } from '../../utils/cookie'
import { credentialFromPayload } from '../../utils/credential'
import { requestCgi, requestRaw, type RequestResult } from '../../utils/request'

const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** ptuiCB('0','0','url','0','文案','') → 参数数组 */
const PTUI_ARGS = /'((?:\\.|[^'])*)'/g

function fail(step: string, msg: string, detail?: unknown): RequestResult {
    return { status: 500, body: { code: 500, msg, step, detail }, cookie: [] }
}

export default async function qqQrCheck(
    query: Record<string, any>,
    _request?: unknown
): Promise<RequestResult> {
    const qrsig = String(query.qrsig || '')
    const ptqrtoken = query.ptqrtoken
    if (!qrsig || ptqrtoken === undefined || ptqrtoken === '') {
        return { status: 400, body: { code: 400, msg: '缺少 qrsig 或 ptqrtoken' }, cookie: [] }
    }
    const guid = String(query.guid || getStableGuid(qrsig))

    // 会话层把 ptqrshow 下发的整套 Cookie 带回来了（只带 qrsig 会在换票步失败）
    let cookies: Record<string, string> = { ...parseCookieMap(query.cookies), qrsig }

    const checkUrl =
        `${PTLOGIN_QR_CHECK}?u1=${encodeURIComponent(PTLOGIN_U1)}` +
        `&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052` +
        `&action=0-0-${Date.now()}&js_ver=20102616&js_type=1&pt_uistyle=40` +
        `&aid=716027609&daid=383&pt_3rd_aid=100497308&has_onekey=1`

    const poll = await requestRaw(checkUrl, {
        headers: { Referer: 'https://xui.ptlogin2.qq.com/', Cookie: cookieToString(cookies), 'User-Agent': UA },
        timeout: 12_000,
    })
    cookies = { ...cookies, ...parseSetCookie(poll.cookie) }

    // 403 = qrsig 无效/被风控拦截（实测：伪造 qrsig 直接 403 空响应）。
    // 当成「二维码失效」让用户刷新，比报一个无法处理的错误更有用。
    if (poll.status === 403) {
        return { status: 200, body: { code: 800, msg: '二维码已失效，请刷新' }, cookie: [] }
    }
    if (poll.status !== 200) {
        return fail('poll', `扫码轮询失败（HTTP ${poll.status}）`)
    }

    const text = poll.text || ''
    const match = /ptuiCB\((.*?)\)/.exec(text)
    if (!match) {
        // 拿不到 ptuiCB：多半是请求被拦（风控/网络），别猜状态
        return fail('poll', '轮询响应无法解析（ptuiCB 缺失）', { status: poll.status, head: text.slice(0, 120) })
    }
    const args = [...match[1].matchAll(PTUI_ARGS)].map((m) => m[1])
    const code = Number(args[0])

    if (code === 66) return { status: 200, body: { code: 801, msg: '等待扫码' }, cookie: [] }
    if (code === 67) return { status: 200, body: { code: 802, msg: '已扫码，请在手机上确认' }, cookie: [] }
    if (code === 65) return { status: 200, body: { code: 800, msg: '二维码已失效，请刷新' }, cookie: [] }
    if (code === 68) return { status: 200, body: { code: 803, msg: '已拒绝登录' }, cookie: [] }
    if (code !== 0) {
        return fail('poll', `未知扫码状态（ptuiCB ${code || '?'}）`, { raws: args.slice(0, 5) })
    }

    // ---- ② 换 p_skey ----
    // ptuiCB 第 3 个参数就是服务端给的 check_sig 地址；它带的参数是最权威的。
    // 之前只按「自己重建」的地址打，实测拿不到 p_skey（换取 p_skey 失败）。
    // 现在先打原样地址，失败再退回重建地址（且不再带 ptlogin 的 Cookie），两次都失败才报错。
    const cbUrlRaw = args[2] || ''
    const cbUrl = cbUrlRaw.replace(/&amp;/g, '&')
    const uin = /(?:\?|&)uin=(.+?)&service/.exec(cbUrl)?.[1] || ''
    const ptsigx = /(?:\?|&)ptsigx=(.+?)&s_url/.exec(cbUrl)?.[1] || ''
    if (!uin || !ptsigx) {
        return fail('callback', '无法从回调地址解析 uin / ptsigx', { url: cbUrl.slice(0, 160) })
    }

    const sigParams = new URLSearchParams({
        uin,
        pttype: '1',
        service: 'ptqrlogin',
        nodirect: '0',
        ptsigx,
        s_url: PTLOGIN_U1,
        ptlang: '2052',
        ptredirect: '100',
        aid: '716027609',
        daid: '383',
        j_later: '0',
        low_login_hour: '0',
        regmaster: '0',
        pt_login_type: '3',
        pt_aid: '0',
        pt_aaid: '16',
        pt_light: '0',
        pt_3rd_aid: '100497308',
    })

    type Attempt = { name: string; url: string; withCookies: boolean }
    const attempts: Attempt[] = []
    if (/^https?:\/\//.test(cbUrl)) {
        attempts.push({ name: 'callback-verbatim', url: cbUrl, withCookies: true })
    }
    attempts.push({ name: 'rebuilt+ck', url: `${PTLOGIN_CHECK_SIG}?${sigParams.toString()}`, withCookies: true })
    attempts.push({ name: 'rebuilt', url: `${PTLOGIN_CHECK_SIG}?${sigParams.toString()}`, withCookies: false })

    const pSkeyDiag: Record<string, unknown>[] = []
    let pSkey = ''
    let redirectTo = ''
    for (const attempt of attempts) {
        const headers: Record<string, string> = {
            Referer: 'https://xui.ptlogin2.qq.com/',
            'User-Agent': UA,
        }
        if (attempt.withCookies) headers.Cookie = cookieToString(cookies)

        // 不跟随跳转：既可能是 set-cookie 里的 p_skey，也可能直接把 Location 指向 login_jump
        const sig = await requestRaw(attempt.url, { maxRedirects: 0, headers, timeout: 12_000 })
        const sigCookies = parseSetCookie(sig.cookie)
        cookies = { ...cookies, ...sigCookies }
        pSkey = cookies.p_skey || ''
        if (!redirectTo && sig.status >= 300 && sig.status < 400 && sig.headers.location) {
            redirectTo = sig.headers.location
        }
        pSkeyDiag.push({
            step: attempt.name,
            status: sig.status,
            setCookieKeys: Object.keys(sigCookies),
            pSkeyLen: pSkey.length,
            location: (sig.headers.location || '').slice(0, 90),
            bodyHead: sig.text.slice(0, 120),
        })
        // 把 set-cookie 的 key 与值长度打出来：p_skey 是否为空一眼可见，
        // 且能看出是不是「有值那条被空值覆盖」的老问题
        const cookieSummary = Object.entries(sigCookies)
            .map(([k, v]) => `${k}:${v.length}`)
            .join(',')
        log(
            `check_sig[${attempt.name}] status=${sig.status} pSkeyLen=${pSkey.length} ` +
                `cookies={${cookieSummary}} location=${(sig.headers.location || '').slice(0, 70)}`
        )
        if (pSkey) break
    }

    // 新流程：check_sig 直接 302 到 login_jump，p_skey 为空值、改为下发 pt4_token / pt_oauth_token。
    // 先试着顺跳转链找 code（有的账号在这一步就给了），拿不到**不能直接失败** ——
    // 实测 login_jump 会返回 200 且没有 Location，此时必须继续走 authorize。
    // （上一轮就是在这里提前 return 了，导致 authorize 那段根本没执行、日志里一行都没有。）
    let oauthCode = ''
    let hops: { status: number; url: string; location: string; bodyHead: string }[] = []
    if (!pSkey && redirectTo) {
        const followed = await followForCode(redirectTo, cookies)
        oauthCode = followed.code
        hops = followed.hops
        if (!oauthCode) log('跳转链没给 code（login_jump 常见返回 200 无 Location），改走 authorize')
    }

    // ---- ③ 换 code ----
    // 实测新流程：check_sig 302 出的 login_jump 直接返回 200（没有 Location），
    // 所以 code 不在跳转链上，仍要打 authorize。区别只是 p_skey 常常为空，
    // 不能再用 g_tk=hash33(p_skey) —— 依次试「带 g_tk / 不带 g_tk / GET」三种。
    if (!oauthCode) {
        const baseParams: Record<string, string> = {
            response_type: 'code',
            client_id: '100497308',
            redirect_uri: 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/',
            scope: 'get_user_info,get_app_friends',
            state: 'state',
            switch: '',
            from_ptlogin: '1',
            src: '1',
            update_auth: '1',
            openapi: '1010_1030',
            auth_time: String(Date.now()),
            ui: guid,
        }

        const variants: { name: string; method: 'POST' | 'GET'; params: Record<string, string> }[] = []
        if (pSkey) variants.push({ name: 'post+g_tk', method: 'POST', params: { ...baseParams, g_tk: String(getGtk(pSkey)) } })
        variants.push({ name: 'post', method: 'POST', params: baseParams })
        variants.push({ name: 'get', method: 'GET', params: baseParams })

        const authDiag: Record<string, unknown>[] = []
        for (const variant of variants) {
            const headers: Record<string, string> = {
                Cookie: cookieToString(cookies),
                'User-Agent': UA,
                Referer: 'https://graph.qq.com/',
            }
            if (variant.method === 'POST') headers.Origin = 'https://graph.qq.com'
            const res =
                variant.method === 'POST'
                    ? await requestRaw(GRAPH_AUTHORIZE, {
                          method: 'POST',
                          maxRedirects: 0,
                          headers,
                          data: variant.params,
                          timeout: 12_000,
                      })
                    : await requestRaw(`${GRAPH_AUTHORIZE}?${new URLSearchParams(variant.params).toString()}`, {
                          maxRedirects: 0,
                          headers,
                          timeout: 12_000,
                      })

            Object.assign(cookies, parseSetCookie(res.cookie))
            const location = res.headers.location || ''
            oauthCode = /[?&]code=([^&]+)/.exec(location)?.[1] || ''

            // 未登录时 authorize 会 302 到 oauth2.0/show?which=Login（实测），
            // 带着登录 Cookie 时这一跳会继续往下走到 redirect_uri?code=…
            // 所以没拿到 code 就顺着 Location 再走一段。
            if (!oauthCode && /^https?:/i.test(location)) {
                const followed = await followForCode(location, cookies)
                oauthCode = followed.code
                hops = hops.concat(followed.hops)
            }

            authDiag.push({
                step: variant.name,
                status: res.status,
                hasCode: Boolean(oauthCode),
                location: location.slice(0, 120),
                bodyHead: (res.text || '').replace(/\s+/g, ' ').slice(0, 120),
            })
            log(
                `authorize[${variant.name}] status=${res.status} code=${oauthCode ? 'ok' : 'missing'} ` +
                    `location=${location.slice(0, 70)} body=${(res.text || '').replace(/\s+/g, ' ').slice(0, 80)}`
            )
            if (oauthCode) break
        }

        if (!oauthCode) {
            return fail('authorize', 'OAuth 授权换码失败', {
                hasPSkey: Boolean(pSkey),
                uin,
                authorize: authDiag,
                hops,
                checkSig: pSkeyDiag,
            })
        }
    }

    // ---- ④ 换 QQ 音乐凭据 ----
    const login = await requestCgi(
        'QQConnectLogin.LoginServer',
        'QQLogin',
        { code: oauthCode },
        {
            cookie: cookies,
            guid,
            headers: { Cookie: cookieToString(cookies) },
            comm: { tmeLoginType: 2 },
        }
    )

    // 凭据以**响应体**为准（旧移植口径）：body 里有 musicid/str_musicid/musickey/refresh_*；
    // Cookie 只当兜底。uin 一定取字符串，避免大整数丢精度。
    const credential = { ...credentialFromPayload(login.body, login.cookie), loginType: 2 }
    if (!credential.musickey || !credential.musicid) {
        return fail('qq_login', '登录响应缺少 musickey 或 uin', {
            code: login.body?.code,
            bodyKeys: Object.keys(login.body || {}),
            cookieKeys: Object.keys(parseSetCookie(login.cookie)),
        })
    }

    return {
        status: 200,
        body: {
            code: 200,
            uin: credential.musicid,
            musickey: credential.musickey,
            guid,
            loginType: 2,
            credential,
            raw: login.body,
        },
        cookie: login.cookie,
    }
}

function log(message: string): void {
    try {
        console.debug(`[qq] ${message}`)
    } catch {
        // console 不可用时静默
    }
}

/**
 * 跟随 302 链拿 OAuth code。
 *
 * 新版 check_sig 直接 302 到 graph.qq.com/oauth2.0/login_jump，p_skey 常常是空值，
 * 但会下发 pt4_token / pt_oauth_token。用这些 Cookie 顺着跳转走，code 会出现在某一跳的
 * Location 里（`?code=...`）——比自己去拼 authorize 参数可靠。
 */
async function followForCode(
    startUrl: string,
    cookies: Record<string, string>
): Promise<{ code: string; hops: { status: number; url: string; location: string; bodyHead: string }[] }> {
    const hops: { status: number; url: string; location: string; bodyHead: string }[] = []
    let url = startUrl

    for (let hop = 0; hop < 6 && url; hop++) {
        const res = await requestRaw(url, {
            maxRedirects: 0,
            headers: { Cookie: cookieToString(cookies), 'User-Agent': UA },
            timeout: 12_000,
        })
        Object.assign(cookies, parseSetCookie(res.cookie))
        const location = res.headers.location || ''
        hops.push({
            status: res.status,
            url: url.slice(0, 90),
            location: location.slice(0, 120),
            bodyHead: (res.text || '').replace(/\s+/g, ' ').slice(0, 120),
        })
        log(`hop${hop} status=${res.status} url=${url.slice(0, 60)} -> ${location.slice(0, 70)}`)

        const code = /[?&]code=([^&]+)/.exec(location)?.[1]
        if (code) return { code, hops }
        if (!location) return { code: '', hops }

        url = /^https?:/i.test(location) ? location : new URL(location, url).toString()
    }

    return { code: '', hops }
}

/** 会话层带回来的 Cookie 映射（JSON 字符串） */
function parseCookieMap(value: unknown): Record<string, string> {
    if (typeof value !== 'string' || !value) return {}
    try {
        const parsed = JSON.parse(value)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const out: Record<string, string> = {}
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
                out[k] = String(v)
            }
            return out
        }
    } catch {
        // 兼容 "a=1; b=2" 形态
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
