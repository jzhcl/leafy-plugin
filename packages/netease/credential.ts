
import { createCachedValue, type CachedValue } from './cache.ts'

export interface CredentialUtil {
    generateDeviceId(): string
    generateRandomChineseIP(): string
    cookieToJson(cookie: string): Record<string, string>
}

const STORAGE_KEYS = {
    deviceId: 'ncm_device_id',
    anonymousToken: 'ncm_anonymous_token',
    cnIp: 'ncm_cn_ip',
    cookie: 'ncm_cookie',
    xeapiPublicKey: 'ncm_xeapi_public_key',
}

export type Cookie = Record<string, string>

export class Credentials {
    private deviceStore: CachedValue<string>
    private anonymousTokenStore: CachedValue<string>
    private cnIpStore: CachedValue<string>
    private cookieStore: CachedValue<Cookie>
    private xeapiKeyStore: CachedValue<unknown>

    private util: CredentialUtil

    constructor(storage: PluginStorage, util: CredentialUtil) {
        this.util = util
        this.deviceStore = createCachedValue<string>(storage, STORAGE_KEYS.deviceId)
        this.anonymousTokenStore = createCachedValue<string>(storage, STORAGE_KEYS.anonymousToken)
        this.cnIpStore = createCachedValue<string>(storage, STORAGE_KEYS.cnIp)
        this.cookieStore = createCachedValue<Cookie>(storage, STORAGE_KEYS.cookie)
        this.xeapiKeyStore = createCachedValue<unknown>(storage, STORAGE_KEYS.xeapiPublicKey)
    }

    getDeviceId(): string {
        const id = this.deviceStore.get()
        if (id) return id
        const next = this.util.generateDeviceId()
        this.deviceStore.set(next)
        return next
    }

    getAnonymousToken(): string {
        return this.anonymousTokenStore.get() ?? ''
    }
    setAnonymousToken(token: string): void {
        this.anonymousTokenStore.set(token)
    }

    getCnIp(): string {
        const ip = this.cnIpStore.get()
        if (ip) return ip
        const next = this.util.generateRandomChineseIP()
        this.cnIpStore.set(next)
        return next
    }

    getXeapiPublicKey(): unknown {
        return this.xeapiKeyStore.get() ?? null
    }
    setXeapiPublicKey(key: unknown): void {
        this.xeapiKeyStore.set(key)
    }

    /** 返回浅拷贝，避免调用方就地改污染镜像 */
    getCookie(): Cookie {
        const cur = this.cookieStore.get()
        return cur && typeof cur === 'object' ? { ...cur } : {}
    }
    setCookie(cookie: Cookie): void {
        this.cookieStore.set(cookie)
    }
    mergeCookieString(str: string): void {
        if (!str) return
        this.setCookie({ ...this.getCookie(), ...this.util.cookieToJson(str) })
    }
    mergeSetCookies(setCookies: string[]): void {
        const cur = this.getCookie()
        for (const sc of setCookies) {
            const cleaned = sc.replace(/\s*Domain=[^(;|$)]+;*/g, '')
            const pair = cleaned.split(';')[0]
            const idx = pair.indexOf('=')
            if (idx > 0) cur[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim()
        }
        this.setCookie(cur)
    }
    getMUSIC_U(): string | undefined {
        return this.getCookie().MUSIC_U
    }
    setMUSIC_U(value: string): void {
        const cur = this.getCookie()
        cur.MUSIC_U = value
        this.setCookie(cur)
    }
    clearLogin(): void {
        const cur = this.getCookie()
        delete cur.MUSIC_U
        this.setCookie(cur)
    }
}
