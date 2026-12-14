/**
 * 凭据 / 会话状态层（leafy 新 ctx 版）。
 *
 * 移植自参考插件，差异点：
 *  - `lp.storage` → 注入的 `ctx.storage`（同步）
 *  - `cachedValue(key)` → `createCachedValue(storage, key)`（显式注入 storage）
 *  - 工具函数（generateDeviceId / generateRandomChineseIP / cookieToJson）由 api-enhanced
 *    的 util/index.js 提供，经构造参数注入，避免重复移植 IP 段表。
 *
 * 状态用内存镜像 + storage 落盘；登录态 MUSIC_U 在 cookie 对象里粘滞。
 */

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

/** 凭据容器：所有函数闭包在注入的 storage / util 上 */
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

    // ---- api-enhanced 的 global.deviceId ----
    getDeviceId(): string {
        const id = this.deviceStore.get()
        if (id) return id
        const next = this.util.generateDeviceId()
        this.deviceStore.set(next)
        return next
    }

    // ---- os.tmpdir()/anonymous_token 文件 ----
    getAnonymousToken(): string {
        return this.anonymousTokenStore.get() ?? ''
    }
    setAnonymousToken(token: string): void {
        this.anonymousTokenStore.set(token)
    }

    // ---- global.cnIp ----
    getCnIp(): string {
        const ip = this.cnIpStore.get()
        if (ip) return ip
        const next = this.util.generateRandomChineseIP()
        this.cnIpStore.set(next)
        return next
    }

    // ---- xeapi 公钥 ----
    getXeapiPublicKey(): unknown {
        return this.xeapiKeyStore.get() ?? null
    }
    setXeapiPublicKey(key: unknown): void {
        this.xeapiKeyStore.set(key)
    }

    // ---- 会话 cookie ----
    /** 返回浅拷贝，避免调用方就地改污染镜像 */
    getCookie(): Cookie {
        const cur = this.cookieStore.get()
        return cur && typeof cur === 'object' ? { ...cur } : {}
    }
    setCookie(cookie: Cookie): void {
        this.cookieStore.set(cookie)
    }
    /** 合并单条 cookie 字符串（body.cookie） */
    mergeCookieString(str: string): void {
        if (!str) return
        this.setCookie({ ...this.getCookie(), ...this.util.cookieToJson(str) })
    }
    /** 合并 set-cookie 数组（登录态 MUSIC_U 粘滞到这里） */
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
    /** 清除登录态（保留 deviceId / anonymousToken / cnIp） */
    clearLogin(): void {
        const cur = this.getCookie()
        delete cur.MUSIC_U
        this.setCookie(cur)
    }
}
