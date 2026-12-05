/**
 * 凭据（登录态）存取
 * ------------------------------------------------------------------
 * ⚠️ 关键口径（来自旧移植 E:\work\LightPlayerPlugin\qq-music：它的登录一直是通的）：
 *
 *   1. **凭据来自 CGI 响应体，不是 Set-Cookie**。`QQConnectLogin/QQLogin` 与
 *      `music.login.LoginServer/Login` 的 `req_0.data` 里直接给
 *      `musicid / str_musicid / musickey / refresh_token / refresh_key / openid /
 *      access_token / expired_at / keyExpiresIn / musickeyCreateTime / encryptUin / tmeLoginType`。
 *      Cookie 只是附带；把它当唯一来源，在部分账号上会什么都取不到。
 *
 *   2. **uin 用 `str_musicid`（字符串），不要用 `musicid`（数字）**。
 *      musicid 可能超出 2^53，JSON 解析会丢末位，拿错的 uin 去查主页就得到「别人的资料」。
 *
 *   3. 请求侧只需要四个 Cookie：`uin / qqmusic_uin / qm_keyst / qqmusic_key`（外加稳定 guid），
 *      全部由本模块从凭据派生，调用方不要再手拼。
 *
 * 存储只放**我们自己的凭据对象**，不持久化任何服务端 session（旧移植踩过
 * 「登录态失效后必须手删 session_uid 才能重新登录」的坑，根因就是把服务端 session 落库了）。
 */

import { cachedValue } from './cache'
import { cookieToJson, parseSetCookie } from './cookie'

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
    /** 1 = 微信，2 = QQ；续期时按这个值带 tmeLoginType */
    loginType: number
    /** 凭证过期时刻（毫秒），0 = 未知 */
    expiredAt: number
    /** 签发时刻（毫秒），来自 musickeyCreateTime；0 = 未知 */
    createdAt: number
    /** 服务端给的 key 寿命（秒），0 = 没给 */
    keyExpiresIn: number
    /** 到期时间的推算来源，诊断用：keyExpiresIn / expired_at / '' */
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

/**
 * 把服务端给的时间戳归一成毫秒。
 * 毫秒（>1e12）原样用；秒（>=1e9）乘 1000；其它（如 expired_in 回显 7776000）视为无效返回 0。
 */
function toEpochMs(raw: number): number {
    if (raw > 1e12) return raw
    if (raw >= EPOCH_MIN_SECONDS) return raw * 1000
    return 0
}

/**
 * ptlogin 体系里的 uin 会带 `o` 前缀（`uin=o0123456789`），QQ 音乐这边只认纯数字。
 * 只在「o + 全数字」时剥掉，避免误伤别的形态。
 */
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

    /**
     * 到期时间怎么算（实测两条路径给的字段不一样）：
     *   - 微信登录：keyExpiresIn=7200（2 小时），expired_at 为 0
     *   - 微信续期：keyExpiresIn=259200（72 小时）+ musickeyCreateTime
     *   - QQ 登录：expired_at 是绝对时间（几十天），keyExpiresIn 常为 0
     * 所以：有 keyExpiresIn 就用「签发时间 + 寿命」，否则用绝对 expired_at。
     * ⚠️ expired_at 也可能是**请求里 expired_in 的回显**（比如 7776000），
     * 那不是时间戳，`toEpochMs` 会把这种小数值判成无效直接忽略。
     */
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

/** 写入凭据（只覆盖非空字段，续期响应缺字段时不会把旧值抹掉） */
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

/** 登录成功的统一落地口 */
export function applyLoginResult(payload: unknown, setCookies: string[] = []): Credential {
    return saveCredential(credentialFromPayload(payload, setCookies))
}

/** 设备 guid：首次随机生成并持久化；登录时会覆盖成账号派生值 */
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

/** 请求侧 Cookie：由凭据派生，调用方不必再关心拼装 */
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
