
import { cachedValue } from './cache.ts'
import { cookieToJson, parseSetCookie } from './cookie.ts'

const STORAGE_KEYS = {
    credential: 'qq_credential',
    deviceId: 'qq_device_id',
}

export interface Credential {
    /** 规范 uin：优先 str_musicid，其次 musicid（统一存字符串） */
    musicid: string
    musickey: string
    refreshToken: string
    refreshKey: string
    openid: string
    accessToken: string
    encryptUin: string
    loginType: number
    /** 凭证过期时刻（毫秒），0 = 未知 */
    expiredAt: number
    /** 签发时刻（毫秒），来自 musickeyCreateTime；0 = 未知 */
    createdAt: number
    keyExpiresIn: number
    expiresFrom: 'keyExpiresIn' | 'expired_at' | ''
}

const EMPTY: Credential = {
    musicid: '',
    musickey: '',
    refreshToken: '',
    refreshKey: '',
    openid: '',
    accessToken: '',
    encryptUin: '',
    loginType: 0,
    expiredAt: 0,
    createdAt: 0,
    keyExpiresIn: 0,
    expiresFrom: '',
}

const credStore = cachedValue<Credential>(STORAGE_KEYS.credential)
const deviceStore = cachedValue<string>(STORAGE_KEYS.deviceId)

export function getCredential(): Credential {
    const saved = credStore.get()
    return saved && typeof saved === 'object' ? { ...EMPTY, ...saved } : { ...EMPTY }
}

function readText(value: unknown): string {
    if (typeof value === 'string') return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    return ''
}

function readNumber(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    const n = Number(readText(value))
    return Number.isFinite(n) ? n : 0
}

/** 2001-09-09，小于这个数不可能是「绝对时间戳」（秒） */
const EPOCH_MIN_SECONDS = 1_000_000_000

function toEpochMs(raw: number): number {
    if (raw > 1e12) return raw
    if (raw >= EPOCH_MIN_SECONDS) return raw * 1000
    return 0
}

function normalizeUin(value: string): string {
    const text = value.trim()
    return /^o\d+$/.test(text) ? text.slice(1) : text
}

/**
 * 把登录/续期响应规范化成凭据。
 *
 * @param payload CGI 的 `req_0.data`（也可能是 `{code, data}` 包装）
 * @param setCookies 响应 Set-Cookie，仅作为字段缺失时的兜底
 */
export function credentialFromPayload(payload: unknown, setCookies: string[] = []): Credential {
    const record = (payload || {}) as Record<string, any>
    const source: Record<string, any> =
        record.data && typeof record.data === 'object' ? { ...record.data, ...record } : record
    const cookies = parseSetCookie(setCookies)

    const musicid = normalizeUin(
        readText(source.str_musicid) ||
            readText(source.musicid) ||
            readText(source.uin) ||
            readText(source.qqmusic_uin) ||
            cookies.uin ||
            cookies.qqmusic_uin ||
            ''
    )

    const musickey =
        readText(source.musickey) ||
        readText(source.qm_keyst) ||
        readText(source.qqmusic_key) ||
        cookies.qm_keyst ||
        cookies.qqmusic_key ||
        ''

    const keyExpiresIn = readNumber(source.keyExpiresIn)
    const createdAtMs = toEpochMs(readNumber(source.musickeyCreateTime))
    const expiredAtAbs = toEpochMs(readNumber(source.expired_at))

    let expiredAt = 0
    let expiresFrom: Credential['expiresFrom'] = ''
    if (keyExpiresIn > 0) {
        expiredAt = (createdAtMs || Date.now()) + keyExpiresIn * 1000
        expiresFrom = 'keyExpiresIn'
    } else if (expiredAtAbs > 0) {
        expiredAt = expiredAtAbs
        expiresFrom = 'expired_at'
    }

    return {
        musicid,
        musickey,
        refreshToken: readText(source.refresh_token),
        refreshKey: readText(source.refresh_key),
        openid: readText(source.openid),
        accessToken: readText(source.access_token),
        encryptUin: readText(source.encryptUin) || readText(source.euin),
        loginType: readNumber(source.tmeLoginType) || readNumber(source.loginType) || 0,
        expiredAt,
        createdAt: createdAtMs,
        keyExpiresIn,
        expiresFrom,
    }
}

export function saveCredential(next: Partial<Credential>): Credential {
    const merged: Credential = { ...getCredential(), ...stripEmpty(next) }
    credStore.set(merged)
    return merged
}

function stripEmpty(cred: Partial<Credential>): Partial<Credential> {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(cred)) {
        if (v === '' || v === 0 || v === undefined || v === null) continue
        out[k] = v
    }
    return out as Partial<Credential>
}

export function applyLoginResult(payload: unknown, setCookies: string[] = []): Credential {
    return saveCredential(credentialFromPayload(payload, setCookies))
}

export function getDeviceGuid(): string {
    const saved = deviceStore.get()
    if (saved) return saved
    const guid = 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
    })
    deviceStore.set(guid)
    return guid
}

export function setDeviceGuid(guid: string): void {
    if (guid) deviceStore.set(guid)
}

/** 当前 uin（字符串，避免大整数精度问题） */
export function getUin(): string {
    return getCredential().musicid
}

export function getMusickey(): string {
    return getCredential().musickey
}

export function isLogin(): boolean {
    const c = getCredential()
    return Boolean(c.musicid && c.musickey)
}

/** 凭证是否已过期（未知过期时间时按未过期处理） */
export function isCredentialExpired(): boolean {
    const c = getCredential()
    return c.expiredAt > 0 && Date.now() >= c.expiredAt
}

export function getCookie(): Record<string, string> {
    const c = getCredential()
    const cookie: Record<string, string> = { guid: getDeviceGuid() }
    if (c.musicid) {
        cookie.uin = c.musicid
        cookie.qqmusic_uin = c.musicid
    }
    if (c.musickey) {
        cookie.qm_keyst = c.musickey
        cookie.qqmusic_key = c.musickey
    }
    return cookie
}

export function getCookieString(): string {
    return Object.entries(getCookie())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ')
}

/** 退出登录：只清凭据，保留设备标识与设置 */
export function clearLogin(): void {
    credStore.clear()
}

export { cookieToJson, parseSetCookie }
