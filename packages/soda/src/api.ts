
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { requestFull, requestJson } from './utils/http.ts'

const PC_HOST = 'https://api.qishui.com'
const LUNA_HOST = 'https://beta-luna.douyin.com'
const OPEN_HOST = 'https://open.douyin.com'

const UA_CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const UA_PC = 'LunaPC/3.3.0(359450208)'
const UA_CAR = 'com.luna.music.car/1.1.33'
const UA_APP = 'com.luna.music/100221030'

function carQuery(): Record<string, string> {
    return {
        aid: '765213',
        app_id: '765213',
        app_name: 'luna_music_car',
        version_code: '101035',
        version_name: '1.1.35',
        channel: 'byd',
        sdk_aid: '753999',
        caller_name: 'luna_open_sdk',
        luna_sdk_version_code: '101033',
        sdk_version_name: '1.1.33',
        sdk_channel: 'byd',
        device_platform: 'android',
        _timestamp: String(Math.floor(Date.now() / 1000)),
        _nonce: String(randomInt(0, 65535)),
    }
}

const CAR_HEADERS: Record<string, string> = {
    'User-Agent': UA_CAR,
    'Content-Type': 'application/json; charset=utf-8',
    'x-luna-teen-mode': '0',
    'x-luna-is-background-req': '0',
    'x-luna-background-type': '0',
}

const PC_DEVICE_ID = `7${String(Date.now()).slice(-8)}${String(randomInt(10_000_000, 99_999_999))}`
const PC_IID = `8${String(Date.now()).slice(-8)}${String(randomInt(10_000_000, 99_999_999))}`

function pcQuery(): Record<string, string> {
    return {
        aid: '386088',
        app_name: 'luna_pc',
        region: 'cn',
        geo_region: 'cn',
        os_region: 'cn',
        sim_region: '',
        device_id: PC_DEVICE_ID,
        cdid: '',
        iid: PC_IID,
        version_name: '3.3.0',
        version_code: '30030000',
        channel: 'official',
        build_mode: 'master',
        network_carrier: '',
        ac: 'wifi',
        tz_name: 'Asia/Shanghai',
        resolution: '',
        device_platform: 'windows',
        device_type: 'Windows',
        os_version: 'Windows 11',
        fp: PC_DEVICE_ID,
    }
}

function pcHeaders(): Record<string, string> {
    return {
        'User-Agent': UA_PC,
        'x-luna-background-type': 'foreground',
        'x-luna-is-background-req': '0',
        'x-luna-is-local-user': '1',
    }
}

function appHeaders(): Record<string, string> {
    return {
        'User-Agent': UA_APP,
        'X-SS-App-Version': '22.1.0',
        'X-SS-App-Version-Code': '100221030',
        'x-luna-api-version': '2023-01-04',
        'x-luna-is-background-req': '0',
        'x-luna-personal-recommend-status': '1',
        'x-luna-base-mode': '0',
        'x-luna-teen-mode': '0',
        'x-webcast-sdk-version': '4370',
        'x-luna-is-login': '0',
        'X-Luna-Is-Android-Pad': '0',
        'sdk-version': '2',
        'passport-sdk-version': '60651',
    }
}

interface CarSearchGroup {
    id?: string
    has_more?: boolean | number | string
    next_cursor?: string
    data?: any[]
}

interface CarSearchData {
    result_groups?: CarSearchGroup[]
    extra?: Record<string, unknown>
}

export async function carSearch(kind: 'track' | 'artist' | 'playlist' | 'all', q: string, cursor = '0'): Promise<CarSearchData> {
    const body = {
        common_params: { user_id: '' },
        q,
        search_type: kind === 'all' ? 'all' : kind,
        cursor: String(cursor || '0'),
        search_method: 'input',
        search_id: randomUUID(),
        from_search_id: '',
        search_scene: 'main',
        scene_name: 'search',
    }
    const res = await requestJson<any>(`${OPEN_HOST}/api/luna/v1/platform/search/`, {
        method: 'POST',
        query: carQuery(),
        headers: CAR_HEADERS,
        body,
    })
    if (Number(res?.err_no ?? -1) !== 0) throw new Error(`汽水搜索接口错误 err_no=${res?.err_no}`)
    return (res.data ?? {}) as CarSearchData
}

export async function carSuggest(q: string): Promise<any[]> {
    const body = {
        common_params: { user_id: '' },
        q,
        sug_scene: 'main',
        sug_search_id: randomUUID(),
    }
    const res = await requestJson<any>(`${OPEN_HOST}/api/luna/v1/platform/search/sug/`, {
        method: 'POST',
        query: carQuery(),
        headers: CAR_HEADERS,
        body,
    })
    if (Number(res?.err_no ?? -1) !== 0) throw new Error(`汽水搜索联想接口错误 err_no=${res?.err_no}`)
    const sugs = res.data?.sugs
    return Array.isArray(sugs) ? sugs : []
}

export async function hotWords(): Promise<any[]> {
    const res = await requestJson<any>(`${LUNA_HOST}/luna/suggest-words/default`, {
        headers: { 'User-Agent': UA_APP },
    })
    return Array.isArray(res?.suggest_words) ? res.suggest_words : []
}

export async function seoTrack(trackId: string): Promise<any> {
    const res = await requestJson<any>(`${LUNA_HOST}/luna/h5/seo_track`, {
        query: { track_id: trackId, device_platform: 'web' },
        headers: { 'User-Agent': UA_CHROME },
    })
    if (!res?.seo_track?.track) throw new Error('汽水曲目详情为空')
    return res
}

export async function comments(
    trackId: string,
    options: { cursor?: string; count: number; sortType?: 'time' | 'hot' },
): Promise<any> {
    return requestJson<any>(`${PC_HOST}/luna/pc/comments`, {
        query: {
            ...pcQuery(),
            group_id: trackId,
            group_type: '0',
            cursor: options.cursor ?? '',
            count: String(options.count),
            image_strategy: '2',
            ...(options.sortType ? { sort_type: options.sortType } : {}),
        },
        headers: pcHeaders(),
    })
}

/** 播放信息（VOD GetPlayInfo 签名 URL；免费曲返回整曲各档含 flac，VIP 曲只返回试听） */
export async function playInfo(url: string): Promise<any> {
    return requestJson<any>(url, { headers: { 'User-Agent': UA_CHROME } })
}

export async function feedSongTab(count = 10): Promise<any> {
    return requestJson<any>(`${LUNA_HOST}/luna/pc/feed/song-tab`, {
        method: 'POST',
        headers: appHeaders(),
        body: { is_first_request: true, count, played_media: [], common_params: {} },
    })
}

export async function discoverMix(subChannelId: number): Promise<any> {
    return requestJson<any>(`${PC_HOST}/luna/pc/discover/mix`, {
        method: 'POST',
        query: pcQuery(),
        headers: pcHeaders(),
        body: {
            block_type: 'discover_playlist_mix',
            feed_discover_extra: {},
            latest_douyin_liked_playlist_show_ts: 0,
            sub_channel_id: subChannelId,
        },
    })
}

/**
 * 歌单详情（PC GET，游标分页；media_resources[].entity.track_wrapper.track）。
 * 登录用户的歌单（含「我喜欢的音乐」）必须走 PC 端点 `api.qishui.com/luna/pc/playlist/detail` + Cookie：
 * beta-luna 的 App 版 `/luna/playlist/detail` 带登录态会回 ERR_REQUEST_FORBIDDEN。
 */
export async function playlistDetail(playlistId: string, cursor = '', count = 50, cookie = ''): Promise<any> {
    return requestJson<any>(`${PC_HOST}/luna/pc/playlist/detail`, {
        query: {
            ...pcQuery(),
            playlist_id: playlistId,
            cursor,
            count: String(count),
        },
        headers: pcCookieHeaders(cookie),
    })
}

/** 官方榜单详情（PC 接口优先，失败回退移动端接口） */
export async function chartDetail(chartId: string): Promise<any> {
    try {
        const res = await requestJson<any>(`${PC_HOST}/luna/pc/charts/${encodeURIComponent(chartId)}`, {
            query: pcQuery(),
            headers: pcHeaders(),
        })
        if (res?.chart && Array.isArray(res.chart.track_ranks)) return res
    } catch {
    }
    const fallback = await requestJson<any>(`https://api5-lf.qishui.com/luna/charts/${encodeURIComponent(chartId)}`, {
        query: { charge: '0' },
        headers: { 'User-Agent': UA_CHROME },
    })
    if (!fallback?.chart) throw new Error('汽水榜单接口为空')
    return fallback
}

const PASSPORT_AID = '386088'
const PASSPORT_API = 'https://api.qishui.com'
const PASSPORT_UA = 'LunaPC/3.0.0(290101097)'

export interface PassportDevice {
    deviceId: string
    installId: string
}

/** 一次扫码会话的身份（device/install 持久复用，msToken/portrait/trace 每次请求新生成） */
export interface PassportAttempt {
    device: PassportDevice
    msToken: string
    portraitId: string
}

const textOf = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()

function sortedQuery(values: Record<string, string>): string {
    const params = new URLSearchParams()
    for (const key of Object.keys(values).sort()) params.set(key, values[key])
    return params.toString()
}

function md5HexUpper(text: string): string {
    return createHash('md5').update(text, 'utf8').digest('hex').toUpperCase()
}

function passportQuery(attempt: PassportAttempt, traceId: string, extra: Record<string, string> = {}): string {
    const { device } = attempt
    return sortedQuery({
        aid: PASSPORT_AID,
        passport_jssdk_version: '2.4.13',
        passport_jssdk_type: 'normal',
        is_from_ttaccountsdk: '1',
        language: 'zh',
        account_sdk_source: 'web',
        p_js_v: '2.4.13',
        p_js_t: 'pro',
        p_zt: '3.3.5',
        p_ver: '1.0.29',
        request_host: 'app%3A%2F%2Fresources',
        p_bd: '1.0.0.41',
        is_new_login: '1',
        is_from_iesaccountsaas: '1',
        device_platform: 'PC',
        version_code: '3.5.2',
        account_sdk_source_info: '00',
        biz_trace_id: traceId,
        device_id: device.deviceId,
        did: device.deviceId,
        install_id: device.installId,
        iid: device.installId,
        msToken: attempt.msToken,
        ...extra,
    })
}

export interface QrCreateResult {
    token: string
    scanUrl: string
    /** 服务端同时下发的二维码图片（本地生成失败时兜底） */
    qrcode: string
    isFrontier: boolean
    setCookies: string[]
}

export async function createLoginQr(attempt: PassportAttempt, traceId: string): Promise<QrCreateResult> {
    const query = passportQuery(attempt, traceId, {
        next: PASSPORT_API,
        need_logo: 'false',
        need_short_url: 'false',
        is_new_login: '1',
    })
    const res = await requestFull<any>(`${PASSPORT_API}/passport/web/get_qrcode/?${query}`, {
        headers: {
            Accept: 'application/json, text/javascript',
            'User-Agent': PASSPORT_UA,
            'x-tt-passport-verify-portrait': attempt.portraitId,
            'x-tt-passport-trace-id': traceId,
        },
        timeoutMs: 15_000,
    })
    const payload = res.json ?? {}
    const data = payload.data ?? {}
    const token = textOf(data.token)
    const scanUrl = textOf(data.qrcode_index_url)
    const errorCode = Number(data.error_code ?? payload.error_code ?? 0) || 0
    if (!token || !scanUrl || errorCode !== 0) {
        const desc = textOf(data.description) || textOf(payload.message) || `HTTP ${res.status}`
        throw new Error(desc)
    }
    return {
        token,
        scanUrl,
        qrcode: typeof data.qrcode === 'string' ? data.qrcode : '',
        isFrontier: data.is_frontier === true,
        setCookies: res.setCookies,
    }
}

export interface QrMfaInfo {
    required: boolean
    smsAvailable: boolean
    encryptUid: string
    mobile: string
    verifyParams: Record<string, string>
    verifyWays: string[]
    /** mobile_sms_verify 方式项里的 act_type（浏览器按它拼 type 字段，缺省 22） */
    actType: string
    /** 决策里的 verify_ticket（短信请求要带回；没有则空串） */
    verifyTicket: string
    decisionUrl: string
    rawJson: string
}

export interface QrPollResult {
    status: string
    errorCode: number
    description: string
    redirectUrl: string
    sessionCookie: string
    setCookies: string[]
    mfa: QrMfaInfo
}

const VERIFY_PARAM_KEYS = [
    'passport_mfa_retry_tag',
    'std_verify_flow_id',
    'std_verify_scene',
    'std_verify_template',
    'std_verify_token',
    'std_verify_type',
    'std_verify_way',
] as const

const normalizeJsonKey = (key: string): string => key.trim().toLowerCase().replace(/[_-]/g, '')

function findJsonString(value: unknown, field: string, depth = 0): string {
    if (value === null || value === undefined || depth > 8) return ''
    if (typeof value === 'string') {
        const text = value.trim()
        if (!text || (text[0] !== '{' && text[0] !== '[')) return ''
        try {
            return findJsonString(JSON.parse(text), field, depth + 1)
        } catch {
            return ''
        }
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            const hit = findJsonString(item, field, depth + 1)
            if (hit) return hit
        }
        return ''
    }
    if (typeof value === 'object') {
        const want = normalizeJsonKey(field)
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            if (normalizeJsonKey(key) === want) {
                if (typeof child === 'string' && child.trim()) return child.trim()
                if (typeof child === 'number') return String(child)
            }
            const hit = findJsonString(child, field, depth + 1)
            if (hit) return hit
        }
    }
    return ''
}

/** 从决策里收集 std_verify_* / passport_mfa_retry_tag（对象、查询串、内嵌 JSON 都收） */
function collectVerifyParams(value: unknown, out: Record<string, string>, depth = 0): void {
    if (value === null || value === undefined || depth > 8) return
    if (typeof value === 'string') {
        const text = value.trim()
        if (!text) return
        if (/std_verify_|passport_mfa_retry_tag/.test(text)) {
            const raw = text.includes('?') ? text.slice(text.indexOf('?') + 1) : text
            if (!raw.startsWith('{')) {
                try {
                    const pairs = new URLSearchParams(raw)
                    for (const key of VERIFY_PARAM_KEYS) {
                        const hit = pairs.get(key)
                        if (hit) out[key] = hit
                    }
                } catch {
                }
            }
        }
        if (text[0] === '{' || text[0] === '[') {
            try {
                collectVerifyParams(JSON.parse(text), out, depth + 1)
            } catch {
            }
        }
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) collectVerifyParams(item, out, depth + 1)
        return
    }
    if (typeof value === 'object') {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            if ((VERIFY_PARAM_KEYS as readonly string[]).includes(key)) {
                if (typeof child === 'string' && child.trim()) out[key] = child.trim()
                else if (typeof child === 'number') out[key] = String(child)
            }
            collectVerifyParams(child, out, depth + 1)
        }
    }
}

function collectVerifyWays(value: unknown, out: string[], depth = 0): void {
    if (value === null || value === undefined || depth > 8) return
    if (typeof value === 'string') {
        const text = value.trim()
        if (!text || (text[0] !== '{' && text[0] !== '[')) return
        try {
            collectVerifyWays(JSON.parse(text), out, depth + 1)
        } catch {
        }
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) collectVerifyWays(item, out, depth + 1)
        return
    }
    if (typeof value === 'object') {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            if (normalizeJsonKey(key) === 'verifyway' && typeof child === 'string') {
                const way = child.trim()
                if (way && !out.includes(way)) out.push(way)
            }
            collectVerifyWays(child, out, depth + 1)
        }
    }
}

function findVerifyWayObject(value: unknown, way: string, depth = 0): Record<string, unknown> | null {
    if (value === null || value === undefined || depth > 8) return null
    if (typeof value === 'string') {
        const text = value.trim()
        if (!text || (text[0] !== '{' && text[0] !== '[')) return null
        try {
            return findVerifyWayObject(JSON.parse(text), way, depth + 1)
        } catch {
            return null
        }
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            const hit = findVerifyWayObject(item, way, depth + 1)
            if (hit) return hit
        }
        return null
    }
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>
        for (const [key, child] of Object.entries(obj)) {
            if (normalizeJsonKey(key) === 'verifyway' && typeof child === 'string' && child.trim() === way) {
                return obj
            }
        }
        for (const child of Object.values(obj)) {
            const hit = findVerifyWayObject(child, way, depth + 1)
            if (hit) return hit
        }
    }
    return null
}

export function parseQrMfa(data: any, errorCode: number): QrMfaInfo {
    const verifyWays: string[] = []
    collectVerifyWays(data, verifyWays)
    const encryptUid = findJsonString(data, 'encrypt_uid')
    // 决策里 std_verify_* 可能按验证方式各存一份：优先取 mobile_sms_verify 那一项自带的，缺失才用全局收集
    const smsWay = findVerifyWayObject(data, 'mobile_sms_verify')
    const wayParams: Record<string, string> = {}
    if (smsWay) collectVerifyParams(smsWay, wayParams)
    const globalParams: Record<string, string> = {}
    collectVerifyParams(data, globalParams)
    const verifyParams = Object.keys(wayParams).length > 0 ? wayParams : globalParams
    const mobile =
        (smsWay ? findJsonString(smsWay, 'mobile') : '') ||
        findJsonString(data, 'mobile') ||
        findJsonString(data, 'channel_mobile')
    const required =
        errorCode === 2046 || String(data?.account_flow ?? '').trim().toLowerCase() === 'verify'
    const smsAvailable = required && Boolean(encryptUid) && verifyWays.includes('mobile_sms_verify')
    const verifyTicket = findJsonString(data, 'verify_ticket')
    const decisionUrl = findJsonString(data, 'url')
    // 浏览器里短信组件取 verify_ways 中 mobile_sms_verify 项的 act_type 当 type（缺省 22），再经字段混淆得到 3737
    const actType = (smsWay ? findJsonString(smsWay, 'act_type') : '') || '22'
    let rawJson = ''
    try {
        rawJson = JSON.stringify(data ?? {}).slice(0, 4000)
    } catch {
        rawJson = ''
    }
    return {
        required,
        smsAvailable,
        encryptUid,
        mobile,
        verifyParams,
        verifyWays,
        actType,
        verifyTicket,
        decisionUrl,
        rawJson,
    }
}

export async function checkLoginQr(
    attempt: PassportAttempt,
    token: string,
    cookie: string,
    isFrontier: boolean,
    traceId: string,
    verifyParams?: Record<string, string>,
): Promise<QrPollResult> {
    const query = passportQuery(attempt, traceId)
    const fields: Record<string, string> = {
        need_logo: 'false',
        need_short_url: 'false',
        is_frontier: isFrontier ? 'true' : 'false',
        token,
        is_new_login: '1',
        next: PASSPORT_API,
    }
    if (verifyParams && Object.keys(verifyParams).length > 0) {
        Object.assign(fields, verifyParams)
        if (!('std_verify_way' in fields)) fields.std_verify_way = ''
    }
    const form = sortedQuery(fields)
    const res = await requestFull<any>(`${PASSPORT_API}/passport/web/check_qrconnect/?${query}`, {
        method: 'POST',
        headers: {
            Accept: 'application/json, text/javascript',
            'User-Agent': PASSPORT_UA,
            'x-tt-passport-verify-portrait': attempt.portraitId,
            'x-tt-passport-trace-id': traceId,
            'Content-Type': 'application/x-www-form-urlencoded',
            'x-ss-stub': md5HexUpper(form),
            ...(cookie ? { Cookie: cookie } : {}),
        },
        rawBody: form,
        timeoutMs: 15_000,
    })
    const payload = res.json ?? {}
    const data = payload.data ?? {}
    const errorCode = Number(data.error_code ?? payload.error_code ?? 0) || 0
    return {
        status: textOf(data.status),
        errorCode,
        description: textOf(data.description) || textOf(payload.message),
        redirectUrl: textOf(data.redirect_url),
        sessionCookie: textOf(data.session_cookie) || textOf(data.cookie),
        setCookies: res.setCookies,
        mfa: parseQrMfa(data, errorCode),
    }
}

export async function harvestLoginRedirect(url: string, cookie: string, maxHops = 5): Promise<string[]> {
    const out: string[] = []
    let current = url
    const cookieHeader = cookie
    for (let hop = 0; hop < maxHops; hop++) {
        if (!/^https:\/\//i.test(current)) break
        let host = ''
        try {
            host = new URL(current).hostname.toLowerCase()
        } catch {
            break
        }
        if (host !== 'qishui.com' && !host.endsWith('.qishui.com')) break
        const res = await requestFull<any>(current, {
            headers: {
                Accept: 'application/json, text/javascript',
                'User-Agent': PASSPORT_UA,
                ...(cookieHeader ? { Cookie: cookieHeader } : {}),
            },
            redirect: 'manual',
            timeoutMs: 15_000,
        })
        out.push(...res.setCookies)
        if (![301, 302, 303, 307, 308].includes(res.status) || !res.location) break
        try {
            current = new URL(res.location, current).href
        } catch {
            break
        }
    }
    return out
}


const MFA_TICKET_GUARD_HEADERS: Record<string, string> = {
    'bd-ticket-guard-version': '2',
    'bd-ticket-guard-iteration-version': '2',
    'bd-ticket-guard-ree-public-key':
        'BAnIxKL96Jby5x+Um9i7HZ2c8O6lfZJRxm6yk73Mqcr06l2qIw2iqu2Mtm3U/6OI98usukA9dqxUlsctVWK9rKA=',
    'bd-ticket-guard-server-cert-sn': '0',
}

const SEND_CODE_FORM_ORDER = [
    'mix_mode',
    'type',
    'encrypt_uid',
    'verify_ticket',
    'copywriting_key',
    'ies_safety_diversion_tag',
    'new_verify_flow',
    'std_verify_flow_id',
    'std_verify_scene',
    'std_verify_template',
    'std_verify_token',
    'std_verify_type',
    'std_verify_way',
    'is6Digits',
    'aid',
    'new_authn_sdk_version',
] as const

const VALIDATE_CODE_FORM_ORDER = [
    'mix_mode',
    'type',
    'encrypt_uid',
    'verify_ticket',
    'copywriting_key',
    'ies_safety_diversion_tag',
    'mfa',
    'new_verify_flow',
    'std_verify_flow_id',
    'std_verify_scene',
    'std_verify_template',
    'std_verify_token',
    'std_verify_type',
    'std_verify_way',
    'code',
    'aid',
    'new_authn_sdk_version',
] as const

/** 从 "a=1; b=2" 形式的 Cookie 头里取某个 cookie 的值（找不到返回空串） */
function cookieValue(cookieHeader: string, name: string): string {
    for (const part of String(cookieHeader || '').split(';')) {
        const piece = part.trim()
        const eq = piece.indexOf('=')
        if (eq <= 0) continue
        if (piece.slice(0, eq).trim() === name) return piece.slice(eq + 1).trim()
    }
    return ''
}

function passportLiteQuery(attempt: PassportAttempt, traceId: string): string {
    const { device } = attempt
    const entries: Array<[string, string]> = [
        ['passport_jssdk_version', '5.1.2'],
        ['passport_jssdk_type', 'lite'],
        ['is_from_ttaccountsdk', '1'],
        ['aid', PASSPORT_AID],
        ['language', 'zh'],
        ['account_app_language', 'en-US'],
        ['new_authn_sdk_version', '1.0.0.404-web'],
        ['is_new_login', '1'],
        ['is_from_iesaccountsaas', '1'],
        ['device_id', device.deviceId],
        ['install_id', device.installId],
        ['did', device.deviceId],
        ['iid', device.installId],
        ['device_platform', 'PC'],
        ['version_code', '3.3.0'],
        ['biz_trace_id', traceId],
        ['msToken', attempt.msToken],
    ]
    return entries.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
}

function orderedForm(values: Record<string, string>, order: readonly string[]): string {
    const parts: string[] = []
    const seen = new Set<string>()
    const push = (key: string): void => {
        if (seen.has(key) || !(key in values)) return
        seen.add(key)
        parts.push(`${key}=${encodeURIComponent(values[key])}`)
    }
    for (const key of order) push(key)
    for (const key of Object.keys(values).sort()) push(key)
    return parts.join('&')
}

export function encodeMfaField(value: string): string {
    let out = ''
    for (let i = 0; i < value.length; i++) out += ((5 ^ value.charCodeAt(i)) >>> 0).toString(16)
    return out
}

interface PassportMfaPost {
    payload: any
    /** 协议层原始 message（失败时可能是笼统的 "error"） */
    message: string
    /** 业务描述（失败时才是真正原因，如「验证码错误」「会话过期，请重新登录」） */
    description: string
    errorCode: number
    data: any
    setCookies: string[]
}

async function postPassportMfa(
    path: string,
    attempt: PassportAttempt,
    traceId: string,
    form: Record<string, string>,
    cookie: string,
    order: readonly string[],
): Promise<PassportMfaPost> {
    const query = passportLiteQuery(attempt, traceId)
    const csrf = cookieValue(cookie, 'passport_csrf_token') || cookieValue(cookie, 'passport_csrf_token_default')
    const headers: Record<string, string> = {
        Accept: 'application/json, text/javascript',
        'User-Agent': PASSPORT_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...MFA_TICKET_GUARD_HEADERS,
        Origin: 'https://www.qishui.com',
        Referer: 'https://www.qishui.com/',
        ...(csrf ? { 'x-tt-passport-csrf-token': csrf } : {}),
        'X-Tt-Passport-Trace-Id': traceId,
        ...(form.std_verify_flow_id ? { 'X-Tt-Passport-Verify-Portrait': form.std_verify_flow_id } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
    }
    const res = await requestFull<any>(`${PASSPORT_API}${path}?${query}`, {
        method: 'POST',
        headers,
        rawBody: orderedForm(form, order),
        timeoutMs: 20_000,
    })
    const payload = res.json ?? {}
    const data = payload.data ?? {}
    const errorCode = Number(data.error_code ?? payload.error_code ?? 0) || 0
    return {
        payload,
        message: textOf(payload.message),
        description: textOf(data.description) || textOf(payload.description),
        errorCode,
        data,
        setCookies: res.setCookies,
    }
}

function mfaMessageOk(message: string): boolean {
    const lower = message.trim().toLowerCase()
    return lower === '' || lower === 'success'
}

export interface SendCodeResult {
    ok: boolean
    message: string
    description: string
    errorCode: number
    mobile: string
    retryTime: number
    setCookies: string[]
}

export async function sendVerifyCode(
    attempt: PassportAttempt,
    cookie: string,
    mfa: QrMfaInfo,
    traceId: string,
): Promise<SendCodeResult> {
    if (!mfa.encryptUid) throw new Error('缺少二次验证参数（encrypt_uid）')
    const form: Record<string, string> = {
        ...mfa.verifyParams,
        mix_mode: '1',
        type: encodeMfaField(mfa.actType || '22'),
        encrypt_uid: mfa.encryptUid,
        verify_ticket: mfa.verifyTicket || '',
        copywriting_key: 'qr_connect',
        ies_safety_diversion_tag: 'mfa',
        new_verify_flow: '',
        std_verify_way: 'mobile_sms_verify',
        is6Digits: '1',
        aid: PASSPORT_AID,
        new_authn_sdk_version: '1.0.0.404-web',
    }
    const res = await postPassportMfa(
        '/passport/web/send_code/',
        attempt,
        traceId,
        form,
        cookie,
        SEND_CODE_FORM_ORDER,
    )
    const ok = res.errorCode === 0 && mfaMessageOk(res.message)
    return {
        ok,
        message: res.message,
        description: res.description,
        errorCode: res.errorCode,
        mobile: textOf(res.data.mobile) || mfa.mobile,
        retryTime: Math.max(0, Number(res.data.retry_time) || 0),
        setCookies: res.setCookies,
    }
}

export interface ValidateCodeResult {
    ok: boolean
    message: string
    description: string
    errorCode: number
    ticket: string
    setCookies: string[]
}

/**
 * 校验二次验证短信验证码：`type` 与 `code` 都要经 `encodeMfaField` 混淆（mix_mode=1）。
 * 返回的 ticket 由调用方作为 `verify_ticket` 带进后续 check_qrconnect。
 */
export async function validateVerifyCode(
    attempt: PassportAttempt,
    cookie: string,
    mfa: QrMfaInfo,
    code: string,
    traceId: string,
): Promise<ValidateCodeResult> {
    if (!mfa.encryptUid) throw new Error('缺少二次验证参数（encrypt_uid）')
    const digits = String(code ?? '').trim()
    const form: Record<string, string> = {
        ...mfa.verifyParams,
        mix_mode: '1',
        type: encodeMfaField(mfa.actType || '22'),
        encrypt_uid: mfa.encryptUid,
        verify_ticket: mfa.verifyTicket || '',
        copywriting_key: 'qr_connect',
        ies_safety_diversion_tag: 'mfa',
        new_verify_flow: '',
        std_verify_way: 'mobile_sms_verify',
        code: encodeMfaField(digits),
        aid: PASSPORT_AID,
        new_authn_sdk_version: '1.0.0.404-web',
    }
    const res = await postPassportMfa(
        '/passport/web/validate_code/',
        attempt,
        traceId,
        form,
        cookie,
        VALIDATE_CODE_FORM_ORDER,
    )
    const ticket = textOf(res.data.ticket)
    const ok = res.errorCode === 0 && (Boolean(ticket) || mfaMessageOk(res.message))
    return {
        ok,
        message: res.message,
        description: res.description,
        errorCode: res.errorCode,
        ticket,
        setCookies: res.setCookies,
    }
}

function pcCookieHeaders(cookie: string): Record<string, string> {
    return { ...pcHeaders(), ...(cookie ? { Cookie: cookie, 'x-luna-is-login': '1' } : {}) }
}

export interface AccountMeResult {
    payload: any
    setCookies: string[]
}

/** 当前登录账号资料（需 Cookie；未登录/失效时 status_code=1000016）；透出 Set-Cookie 供会话续期 */
export async function accountMe(cookie: string): Promise<AccountMeResult> {
    const res = await requestFull<any>(`${PC_HOST}/luna/pc/me`, {
        query: { aid: '386088' },
        headers: pcCookieHeaders(cookie),
    })
    return { payload: res.json ?? {}, setCookies: res.setCookies }
}

export interface LoginExpiry {
    issuedAt: number
    ttlSeconds: number
    expiresAt: number
}

/**
 * 从 Cookie 的 `sid_guard=<sid>|<签发秒>|<ttl 秒>|<GMT>` 读登录态到期时间。
 * 这是字节 passport 下发的会话滚动期限：服务端在后续响应里通过 Set-Cookie 续期，不是固定不变的上限。
 */
export function parseLoginExpiry(cookieHeader: string): LoginExpiry | null {
    const raw = cookieValue(cookieHeader, 'sid_guard')
    if (!raw) return null
    let value = raw
    try {
        value = decodeURIComponent(raw)
    } catch {
    }
    const parts = value.split('|')
    if (parts.length < 3) return null
    const issuedAt = Number(parts[1])
    const ttlSeconds = Number(parts[2])
    if (!Number.isFinite(issuedAt) || !Number.isFinite(ttlSeconds) || issuedAt <= 0 || ttlSeconds <= 0) return null
    return { issuedAt, ttlSeconds, expiresAt: issuedAt + ttlSeconds }
}

export async function accountPlaylists(cookie: string): Promise<any> {
    return requestJson<any>(`${PC_HOST}/luna/pc/me/playlist`, {
        query: { aid: '386088', iid: '27960026095955', version_code: '30020100' },
        headers: pcCookieHeaders(cookie),
    })
}

export async function mediaPlayer(trackId: string, cookie: string): Promise<any> {
    return requestJson<any>(`${PC_HOST}/luna/media-player`, {
        method: 'POST',
        query: pcQuery(),
        headers: { ...pcCookieHeaders(cookie), 'Content-Type': 'application/json; charset=utf-8' },
        body: { media_id: trackId, media_type: 'track', queue_type: '', enable_refresh_api: false, enable_dash: false },
    })
}
