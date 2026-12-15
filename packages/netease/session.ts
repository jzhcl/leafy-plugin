/**
 * 会话管理：扫码登录状态机、用户资料缓存、/login/refresh 换票刷新。
 *
 * 移植自参考插件，差异点：
 *  - 状态推送 lp.ui.send → ctx.view.send（leafy 单向推）
 *  - 用户可见提示 lp.ui.message.warning → ctx.message.warn
 *  - 凭据走 getCredentials()（cookie 对象化）
 *  - 用户缓存用 createCachedValue(ctx.storage, ...)
 *
 * 关键机制不变：
 *  - 轮询与定时器在后端（视图 iframe 里定时器不可靠）
 *  - /login/refresh 换票后立刻 merge 落盘，否则本机登录态会自己失效
 */

import { call } from './ncm.ts'
import type { Credentials } from './credential.ts'
import { createCachedValue, type CachedValue } from './cache.ts'

const POLL_INTERVAL_MS = 2000
/** unikey 有效期约 3 分钟；到点主动判定过期，否则接口一直回 801 无限轮询 */
const LOGIN_TTL_MS = 170 * 1000
/** 登录态刷新周期（向服务端换票） */
const SESSION_REFRESH_MS = 6 * 60 * 60 * 1000
/** 刷新失败（网络异常）后的重试间隔：不动登录态，半小时再试 */
const SESSION_RETRY_MS = 30 * 60 * 1000

const USER_CACHE_KEY = 'ncm_user_cache'
const SESSION_EXPIRY_KEY = 'ncm_session_expiry'

/** 视图推送 action（与页面 sdk.on 对齐） */
export const VIEW_ACTIONS = {
    loginState: 'ncm:loginState',
    accountUpdated: 'ncm:accountUpdated',
} as const

export interface AccountUser {
    uid: number | string
    nickname: string
    avatarUrl: string
    vipType: number
    vipLabel: string
    /** 会员到期时间（ms 时间戳）；0 / 缺失表示非会员或接口没给，页面据此决定是否显示 */
    vipExpireAt?: number
}
export interface AccountSnapshot {
    loggedIn: boolean
    user?: AccountUser
}
export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'expired' | 'success' | 'error'
export interface LoginState {
    phase: LoginPhase
    qrDataUrl?: string
    message?: string
}

interface UserCache {
    user: AccountUser
    refreshedAt: number
}

const errorText = (err: unknown): string => String((err as { message?: string })?.message ?? err)
const maskId = (id: string | number): string => {
    const text = String(id ?? '')
    if (!text) return '(未知)'
    if (text.length <= 6) return '****'
    return `${text.slice(0, 3)}***${text.slice(-3)}`
}
const formatTime = (ts: number): string => {
    const d = new Date(ts)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** vip/info 响应里的到期时间字段；不同套餐嵌在不同子对象，逐个试，取不到返回 0 */
export function extractVipExpire(body: any): number {
    const d = body?.data ?? body ?? {}
    const candidates = [
        d.vipExpireTime, d.expireTime, d.endTime,
        d.vipInfo?.vipExpireTime, d.vipInfo?.expireTime,
        d.associator?.expireTime, d.musicPackage?.expireTime,
        d.redplus?.expireTime, d.redPlus?.expireTime,
        d.familyVip?.expireTime,
    ]
    for (const raw of candidates) {
        const n = Number(raw ?? 0)
        if (!Number.isFinite(n) || n <= 0) continue
        return n < 1e11 ? n * 1000 : n // 秒时间戳补成毫秒
    }
    return 0
}

export class Session {
    private userStore: CachedValue<UserCache>
    private expiryStore: CachedValue<number>
    private loginState: LoginState = { phase: 'idle' }
    private pollTimer: ReturnType<typeof setInterval> | null = null
    private pollKey = ''
    private pollDeadline = 0
    private refreshTimer: ReturnType<typeof setTimeout> | null = null
    private refreshDueAt = 0
    private refreshing = false
    private startupReported = false
    private ctx: PluginContext
    private credentials: Credentials

    constructor(ctx: PluginContext, credentials: Credentials) {
        this.ctx = ctx
        this.credentials = credentials
        this.userStore = createCachedValue<UserCache>(ctx.storage, USER_CACHE_KEY)
        this.expiryStore = createCachedValue<number>(ctx.storage, SESSION_EXPIRY_KEY)
    }

    // ---------------------------------------------------------------- 推送
    private notifyLogin(state: LoginState, account?: AccountSnapshot): LoginState {
        this.loginState = state
        this.ctx.view.send(VIEW_ACTIONS.loginState, account ? { ...state, account } : state)
        return state
    }
    private notifyAccount(account: AccountSnapshot): void {
        this.ctx.view.send(VIEW_ACTIONS.accountUpdated, account)
    }

    getLoginState(): LoginState { return this.loginState }

    // ---------------------------------------------------------------- 用户缓存
    private readUserCache(): UserCache | null {
        const raw = this.userStore.get()
        if (!raw || typeof raw !== 'object') return null
        const user = raw.user
        if (!user || typeof user !== 'object') return null
        if (typeof user.uid !== 'number' && typeof user.uid !== 'string') return null
        if (typeof raw.refreshedAt !== 'number') return null
        return raw
    }
    private writeUserCache(snapshot: AccountSnapshot): void {
        if (!snapshot.loggedIn || !snapshot.user) return
        this.userStore.set({ user: snapshot.user, refreshedAt: Date.now() })
    }
    private clearUserCache(): void { this.userStore.clear() }
    private touchUserCache(): void {
        const cur = this.readUserCache()
        if (cur) this.userStore.set({ user: cur.user, refreshedAt: Date.now() })
    }

    // ---------------------------------------------------------------- 有效期
    private parseSessionExpiry(setCookies: string[]): number {
        const musicU = setCookies.find((sc) => /(?:^|;\s*)MUSIC_U=/.test(sc))
        if (!musicU) return 0
        const maxAge = Number(/;\s*Max-Age=(-?\d+)/i.exec(musicU)?.[1])
        if (Number.isFinite(maxAge) && maxAge > 0) return Date.now() + maxAge * 1000
        const expires = Date.parse(/;\s*Expires=([^;]+)/i.exec(musicU)?.[1] ?? '')
        return Number.isFinite(expires) && expires > Date.now() ? expires : 0
    }
    private rememberExpiry(setCookies: string[]): void {
        const expiresAt = this.parseSessionExpiry(setCookies)
        if (expiresAt > 0) this.expiryStore.set(expiresAt)
    }
    private expiryText(): string {
        const expiresAt = Number(this.expiryStore.get())
        return expiresAt > 0 ? formatTime(expiresAt) : '未知'
    }

    // ---------------------------------------------------------------- 定时器
    private stopPolling(): void {
        if (this.pollTimer !== null) { clearInterval(this.pollTimer); this.pollTimer = null }
        this.pollKey = ''
        this.pollDeadline = 0
    }
    private stopRefreshTimer(): void {
        if (this.refreshTimer !== null) { clearTimeout(this.refreshTimer); this.refreshTimer = null }
        this.refreshDueAt = 0
    }

    private reportStartup(user: AccountUser | null): void {
        if (this.startupReported) return
        this.startupReported = true
        if (!user) { this.ctx.logger.info('当前未登录'); return }
        this.ctx.logger.info(`已登录 uid=${maskId(user.uid)} 昵称=${user.nickname || '(未知)'}，有效期至 ${this.expiryText()}`)
    }

    private vipLabelOf(vipType: number): string {
        if (vipType >= 100) return '黑胶VIP'
        if (vipType > 0) return '音乐包'
        return ''
    }

    private async fetchStatus(): Promise<AccountSnapshot> {
        if (!this.credentials.getMUSIC_U()) return { loggedIn: false }
        const res = await call('login_status', {})
        const body: any = (res.body as any)?.data ?? {}
        const profile = body.profile
        if (!profile || !profile.userId) return { loggedIn: false }
        const vipType = Number(profile.vipType ?? 0) || 0

        // 会员到期时间：login_status 常不带，VIP 时额外查 vip/info；失败不影响主流程
        let expireMs = Number(profile.vipExpireTime ?? body.account?.vipExpireTime ?? 0) || 0
        if (vipType > 0 && expireMs <= 0) {
            try {
                const vipRes = await call('vip_info', { uid: profile.userId })
                if (vipRes?.status === 200 && Number(vipRes.body?.code) === 200) {
                    expireMs = extractVipExpire(vipRes.body)
                }
            } catch { /* 拿不到就不显示 */ }
        }

        return {
            loggedIn: true,
            user: {
                uid: profile.userId,
                nickname: typeof profile.nickname === 'string' ? profile.nickname : '',
                avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : '',
                vipType,
                vipLabel: this.vipLabelOf(vipType),
                ...(vipType > 0 && expireMs > 0 ? { vipExpireAt: expireMs } : {}),
            },
        }
    }

    private loseSession(): void {
        this.credentials.clearLogin()
        this.clearUserCache()
        this.expiryStore.clear()
        this.stopRefreshTimer()
        this.notifyLogin({ phase: 'idle' })
        this.notifyAccount({ loggedIn: false })
        this.ctx.message.warn('网易云音乐登录已失效，请重新扫码登录')
    }

    private scheduleSessionRefresh(delay: number): void {
        const dueAt = Date.now() + Math.max(1000, delay)
        const shouldLog = this.refreshDueAt === 0 || Math.abs(this.refreshDueAt - dueAt) > 1000
        this.stopRefreshTimer()
        this.refreshDueAt = dueAt
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null
            this.refreshDueAt = 0
            void this.refreshSession()
        }, Math.max(1000, delay))
        if (shouldLog) this.ctx.logger.info(`下次刷新登录态：${formatTime(dueAt)}`)
    }

    private async refreshSession(): Promise<void> {
        if (this.refreshing) return
        this.refreshing = true
        try { await this.runRefreshSession() } finally { this.refreshing = false }
    }

    private async runRefreshSession(): Promise<void> {
        if (!this.credentials.getMUSIC_U()) { this.stopRefreshTimer(); this.clearUserCache(); return }
        let res
        try {
            res = await call('login_refresh', {})
        } catch (err) {
            this.ctx.logger.warn(`刷新登录态失败：${errorText(err)}（30 分钟后重试）`)
            this.scheduleSessionRefresh(SESSION_RETRY_MS)
            return
        }
        const setCookies = Array.isArray(res.cookie) ? res.cookie : []
        const refreshed = res.status === 200 && Number(res.body?.code) === 200 && setCookies.length > 0
        if (!refreshed) { this.loseSession(); return }

        this.credentials.mergeSetCookies(setCookies)
        this.rememberExpiry(setCookies)
        this.ctx.logger.info(`登录态刷新成功，有效期至 ${this.expiryText()}`)
        try {
            const snapshot = await this.fetchStatus()
            if (snapshot.loggedIn && snapshot.user) {
                this.writeUserCache(snapshot)
                this.notifyAccount(snapshot)
                this.reportStartup(snapshot.user)
            } else {
                this.touchUserCache()
                this.reportStartup(null)
            }
        } catch { this.touchUserCache() }
        this.scheduleSessionRefresh(SESSION_REFRESH_MS)
    }

    /** 已登录时保证「缓存可用 + 定时器在排」，不阻塞 */
    ensureSessionRefresh(): void {
        if (!this.credentials.getMUSIC_U()) { this.reportStartup(null); this.stopRefreshTimer(); return }
        const cache = this.readUserCache()
        if (!cache) { void this.refreshSession(); return }
        this.reportStartup(cache.user)
        const dueAt = cache.refreshedAt + SESSION_REFRESH_MS
        const delay = dueAt - Date.now()
        if (delay <= 0) { void this.refreshSession(); return }
        if (this.refreshTimer !== null && Math.abs(this.refreshDueAt - dueAt) < 1000) return
        this.scheduleSessionRefresh(delay)
    }

    /** 优先返回缓存，没有缓存才请求一次 */
    async getAccount(): Promise<AccountSnapshot> {
        if (!this.credentials.getMUSIC_U()) { this.clearUserCache(); return { loggedIn: false } }
        const cache = this.readUserCache()
        if (cache) return { loggedIn: true, user: cache.user }
        const snapshot = await this.fetchStatus()
        this.writeUserCache(snapshot)
        if (snapshot.loggedIn) {
            this.reportStartup(snapshot.user ?? null)
            this.scheduleSessionRefresh(SESSION_REFRESH_MS)
        }
        return snapshot
    }

    /** 退出登录：先请求服务端注销（失败也要清本地） */
    async endSession(): Promise<AccountSnapshot> {
        this.stopPolling()
        this.stopRefreshTimer()
        try { await call('logout', {}) } catch { /* 仍清本地 */ }
        this.credentials.clearLogin()
        this.clearUserCache()
        this.expiryStore.clear()
        this.notifyLogin({ phase: 'idle' })
        this.ctx.logger.info('退出登录')
        return { loggedIn: false }
    }

    // ---------------------------------------------------------------- 扫码登录
    async startQrLogin(): Promise<LoginState> {
        this.stopPolling()
        this.ctx.logger.info('开始登录')
        try {
            const keyRes = await call('login_qr_key', {})
            const unikey: string | undefined = keyRes.body?.data?.unikey
            if (!unikey) throw new Error('获取登录二维码失败')

            const createRes = await call('login_qr_create', { key: unikey, qrimg: 1 })
            const qrDataUrl: string | undefined = createRes.body?.data?.qrimg
            if (!qrDataUrl) throw new Error('生成登录二维码失败')

            this.pollKey = unikey
            this.pollDeadline = Date.now() + LOGIN_TTL_MS
            this.pollTimer = setInterval(() => { void this.pollOnce() }, POLL_INTERVAL_MS)
            return this.notifyLogin({ phase: 'waiting', qrDataUrl })
        } catch (err) {
            this.ctx.logger.warn(`登录失败：${errorText(err)}`)
            return this.notifyLogin({ phase: 'error', message: errorText(err) })
        }
    }

    cancelQrLogin(): LoginState {
        this.stopPolling()
        return this.notifyLogin({ phase: 'idle' })
    }

    private async pollOnce(): Promise<void> {
        if (this.pollTimer === null) return
        if (Date.now() > this.pollDeadline) {
            this.stopPolling()
            this.notifyLogin({ phase: 'expired' })
            return
        }
        let res
        try { res = await call('login_qr_check', { key: this.pollKey }) }
        catch { return } // 单次网络失败不中断轮询

        const code = Number(res.body?.code)
        if (code === 800) { this.stopPolling(); this.notifyLogin({ phase: 'expired' }); return }
        if (code === 803) {
            this.stopPolling()
            const setCookies = Array.isArray(res.cookie) ? res.cookie : []
            this.credentials.mergeSetCookies(setCookies)
            this.rememberExpiry(setCookies)
            this.scheduleSessionRefresh(SESSION_REFRESH_MS)
            const account = await this.fetchStatus()
            this.writeUserCache(account)
            this.notifyLogin({ phase: 'success' }, account)
            return
        }
        if (code === 802 && this.loginState.phase !== 'scanned') {
            this.notifyLogin({ ...this.loginState, phase: 'scanned' })
        }
    }

    /** 插件停用时释放定时器 */
    dispose(): void {
        this.stopPolling()
        this.stopRefreshTimer()
    }
}
