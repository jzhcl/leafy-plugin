/**
 * 统一请求层（QQ 音乐版）
 * ------------------------------------------------------------------
 * 与参考项目 util/request.ts 的行为口径一致；leafy 下传输直接用 axios（正式依赖）。
 *
 * 约定：**永不 throw**，任何异常都归一成
 * `{ status: 502, body: { code: 502, msg } }`，由 client 层决定怎么报错。
 */

import axios from 'axios'
import { MUSICU_URL, MUSICS_URL, DEFAULT_TIMEOUT } from './config'
import { cookieToString, parseSetCookie } from './cookie'
import { parseJsonLossless } from './json'
import { buildComm, createOption, type NormalizedOptions, type RequestOptions } from './option'
import { zzcSign } from './sign'

export interface RequestResult {
    status: number
    body: any
    cookie: string[]
}

export interface RawResult {
    status: number
    body: any
    text: string
    headers: Record<string, string>
    cookie: string[]
}

export interface RawOptions {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    /** 字符串原样发送；对象按 urlencoded 发送 */
    data?: string | Record<string, string> | null
    timeout?: number
    /** 0 = 不跟随重定向（登录换 code 需要读 Location） */
    maxRedirects?: number
    responseType?: 'text' | 'arraybuffer'
}

/** axios 的 headers 在 Node 下是普通对象，set-cookie 是数组 */
function toHeaderMap(headers: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!headers || typeof headers !== 'object') return out
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        if (v === undefined || v === null) continue
        out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
    }
    return out
}

/**
 * 原始请求：返回状态码、文本、headers、set-cookie 数组。
 * 不解析业务码、不做重试 —— 上层（requestCgi / 登录流程）自己决定语义。
 */
export async function requestRaw(url: string, options: RawOptions = {}): Promise<RawResult> {
    const method = options.method ?? 'GET'
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const responseType = options.responseType ?? 'text'

    let data: string | undefined
    const headers: Record<string, string> = { ...(options.headers || {}) }
    if (options.data !== undefined && options.data !== null) {
        if (typeof options.data === 'string') {
            data = options.data
        } else {
            data = Object.entries(options.data)
                .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
                .join('&')
            if (!headers['Content-Type'] && !headers['content-type']) {
                headers['Content-Type'] = 'application/x-www-form-urlencoded'
            }
        }
    }

    try {
        const res: any = await axios({
            method,
            url,
            headers,
            data,
            timeout,
            responseType,
            maxRedirects: options.maxRedirects,
            // 3xx / 4xx 都当正常响应返回，由调用方判断
            validateStatus: () => true,
            // 关掉 axios 的自动 JSON 解析，统一由这里决定
            transformResponse: [(d: any) => d],
            // 宿主环境若设置了 HTTP(S)_PROXY，QQ 接口会被代理以明文转发，返回
            // 400 "plain HTTP request was sent to HTTPS port"；这里始终直连。
            proxy: false,
        } as any)

        const rawHeaders: any = res?.headers || {}
        const headerMap = toHeaderMap(rawHeaders)
        // set-cookie 必须从原始值取数组，避免 join 后再拆
        const setCookieRaw = rawHeaders['set-cookie']
        const cookie = Array.isArray(setCookieRaw)
            ? setCookieRaw.map(String)
            : typeof setCookieRaw === 'string'
              ? [setCookieRaw]
              : []

        const isBinary = responseType === 'arraybuffer'
        const text = isBinary ? '' : typeof res?.data === 'string' ? res.data : ''

        let body: any = isBinary ? res?.data : text
        if (!isBinary && text) {
            const trimmed = text.trim()
            // JSONP 包装（部分老接口返回 callback(...)）
            const jsonStart = trimmed.indexOf('{')
            const jsonEnd = trimmed.lastIndexOf('}')
            // 大整数安全解析：musicid 这类 id 超过 2^53 时不能走裸 JSON.parse
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                try {
                    body = parseJsonLossless(trimmed)
                } catch {
                    body = text
                }
            } else if (jsonStart >= 0 && jsonEnd > jsonStart && /^[\w$.]+\(/.test(trimmed)) {
                try {
                    body = parseJsonLossless(trimmed.slice(jsonStart, jsonEnd + 1))
                } catch {
                    body = text
                }
            }
        }

        return {
            status: Number(res?.status) || 0,
            body,
            text,
            headers: headerMap,
            cookie,
        }
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return { status: 502, body: { code: 502, msg }, text: '', headers: {}, cookie: [] }
    }
}

/**
 * 执行 QQ 音乐 CGI 请求（musicu.fcg / musics.fcg）。
 * 响应里的 `req_0.data` 会被解包成 body —— 这与参考实现一致，
 * 这样业务模块拿到的就是「接口原本的 data」。
 */
export async function requestCgi(
    module: string,
    method: string,
    param: Record<string, any> = {},
    options: RequestOptions = {}
): Promise<RequestResult> {
    const opts: NormalizedOptions = createOption(options)
    const payload: Record<string, any> = {
        comm: buildComm(opts),
        req_0: { module, method, param },
    }
    const payloadStr = JSON.stringify(payload)

    let targetUrl = MUSICU_URL
    if (opts.sign) {
        const timestamp = Date.now()
        targetUrl = `${MUSICS_URL}?_=${timestamp}&sign=${zzcSign(payloadStr)}`
    }

    const cookieObj = { ...opts.cookie }
    if (opts.uin && opts.uin !== '0') {
        cookieObj.uin = opts.uin
        cookieObj.qqmusic_uin = opts.uin
    }
    if (opts.musickey) {
        cookieObj.qm_keyst = opts.musickey
        cookieObj.qqmusic_key = opts.musickey
    }
    if (opts.guid) cookieObj.guid = opts.guid

    const headers: Record<string, string> = {
        'Content-Type': 'application/json;charset=utf-8',
        ...opts.headers,
    }
    const cookieHeader = cookieToString(cookieObj)
    if (cookieHeader) headers.Cookie = cookieHeader

    const raw = await requestRaw(targetUrl, {
        method: 'POST',
        headers,
        data: payloadStr,
        timeout: opts.timeout,
    })

    if (raw.status === 502) return { status: 502, body: raw.body, cookie: [] }

    const json: any = raw.body
    const req0 = json?.req_0
    let resultBody: any = json
    if (req0) {
        // 顶层 code 是「整体请求」码，业务码在 req_0.code
        if (req0.data !== undefined && req0.data !== null && typeof req0.data === 'object') {
            resultBody = Array.isArray(req0.data) ? req0.data : { ...req0.data }
            if (!Array.isArray(resultBody) && resultBody.code === undefined && req0.code !== undefined) {
                resultBody.code = req0.code
            }
        } else if (req0.data !== undefined) {
            resultBody = req0.data
        } else {
            resultBody = req0
        }
    }

    return { status: raw.status, body: resultBody, cookie: raw.cookie }
}

/** 兼容参考实现签名的调度器：http(s) 开头走原始请求，否则当 CGI */
export async function request(
    arg1: string,
    arg2?: any,
    arg3?: any,
    arg4?: any
): Promise<RequestResult> {
    if (arg1.startsWith('http://') || arg1.startsWith('https://')) {
        const raw = await requestRaw(arg1, arg2 as RawOptions)
        return { status: raw.status, body: raw.body, cookie: raw.cookie }
    }
    return requestCgi(arg1, arg2, arg3, arg4)
}

export { parseSetCookie, cookieToString }
