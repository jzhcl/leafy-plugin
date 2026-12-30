
import { APPID, CLIENTVER } from './constants.ts'
import { signKey, signatureAndroidParams, signatureWebParams } from './sign.ts'

export type KugouCookie = Record<string, string | number | undefined>

export interface RequestOptions {
    url: string
    /** 默认 https://gateway.kugou.com */
    baseURL?: string
    method?: 'GET' | 'POST'
    params?: Record<string, any>
    data?: unknown
    headers?: Record<string, string>
    encryptType?: 'android' | 'web'
    encryptKey?: boolean
    /** 只用调用方参数，不注入设备默认参数 */
    clearDefaultParams?: boolean
    cookie?: KugouCookie
    responseType?: 'json' | 'arraybuffer'
    timeoutMs?: number
}

export interface RequestResult {
    status: number
    body: any
    cookies: string[]
    headers: Record<string, string>
}

const DEFAULT_TIMEOUT_MS = 15_000
const USER_AGENT = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi'

function encodeQuery(params: Record<string, any>): string {
    const parts: string[] = []
    for (const key of Object.keys(params)) {
        const value = params[key]
        if (value === undefined || value === null) continue
        parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(typeof value === 'object' ? JSON.stringify(value) : String(value))}`)
    }
    return parts.join('&')
}

function fail(status: number, body: any, cookies: string[] = [], headers: Record<string, string> = {}): never {
    throw { status, body, cookies, headers } satisfies RequestResult
}

export async function createRequest(options: RequestOptions): Promise<RequestResult> {
    const cookie = options.cookie ?? {}
    const dfid = cookie.dfid !== undefined && `${cookie.dfid}` !== '' ? `${cookie.dfid}` : '-'
    const mid = cookie.KUGOU_API_MID !== undefined ? `${cookie.KUGOU_API_MID}` : ''
    const token = cookie.token !== undefined ? String(cookie.token) : ''
    const rawUserid = cookie.userid
    const hasUserid = rawUserid !== undefined && rawUserid !== null && `${rawUserid}` !== '' && `${rawUserid}` !== '0'
    const userid = hasUserid ? rawUserid : 0
    const clienttime = Math.floor(Date.now() / 1000)

    const defaultParams: Record<string, any> = {
        dfid,
        mid,
        uuid: '-',
        appid: APPID,
        clientver: CLIENTVER,
        clienttime,
    }
    if (token) defaultParams.token = token
    if (hasUserid) defaultParams.userid = userid

    const params: Record<string, any> = options.clearDefaultParams
        ? { ...(options.params ?? {}) }
        : { ...defaultParams, ...(options.params ?? {}) }

    if (options.encryptKey) {
        params.key = signKey(
            String(params.hash ?? ''),
            String(params.mid ?? mid),
            params.userid !== undefined ? params.userid : userid,
            params.appid !== undefined ? params.appid : APPID,
        )
    }

    const dataStr =
        typeof options.data === 'string'
            ? options.data
            : options.data === undefined || options.data === null
              ? ''
              : JSON.stringify(options.data)

    if (!params.signature) {
        switch (options.encryptType) {
            case 'web':
                params.signature = signatureWebParams(params, dataStr)
                break
            case 'android':
            default:
                params.signature = signatureAndroidParams(params, dataStr)
        }
    }

    const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        ...(options.headers ?? {}),
        dfid: String(params.dfid),
        clienttime: String(params.clienttime),
        mid: String(params.mid ?? mid),
        'kg-rc': '1',
        'kg-thash': '5d816a0',
        'kg-rec': '1',
        'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    }

    const method = (options.method ?? 'GET').toUpperCase()
    let body: string | undefined
    if (method === 'POST' && dataStr !== '') {
        headers['Content-Type'] = headers['Content-Type'] ?? (typeof options.data === 'string' ? 'text/plain;charset=UTF-8' : 'application/json;charset=UTF-8')
        body = dataStr
    }

    const query = encodeQuery(params)
    const base = options.baseURL ?? 'https://gateway.kugou.com'
    const url = `${base}${options.url}${query ? (options.url.includes('?') ? '&' : '?') + query : ''}`

    let res: Response
    try {
        res = await fetch(url, {
            method,
            headers,
            body,
            redirect: 'follow',
            signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        })
    } catch (err) {
        fail(502, { status: 0, error: err instanceof Error ? err.message : String(err) })
    }

    const raw = Buffer.from(await res.arrayBuffer())
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    const responseHeaders: Record<string, string> = {}
    const ssaCode = res.headers.get('ssa-code')
    if (ssaCode) responseHeaders['ssa-code'] = ssaCode
    const contentType = res.headers.get('content-type')
    if (contentType) responseHeaders['content-type'] = contentType

    let parsed: any
    if (options.responseType === 'arraybuffer') {
        parsed = raw
    } else {
        const text = raw.toString('utf8')
        try {
            parsed = JSON.parse(text)
        } catch {
            parsed = text
        }
    }

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !Buffer.isBuffer(parsed)) {
        const status = (parsed as any).status
        const errorCode = (parsed as any).error_code
        if (status === 0 || (errorCode && Number(errorCode) !== 0)) {
            fail(502, parsed, setCookies, responseHeaders)
        }
    }

    return { status: 200, body: parsed, cookies: setCookies, headers: responseHeaders }
}
