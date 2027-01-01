
import { resolveRequest } from './modules/routes.ts'
import type { AccountInfo } from './modules/login/login_status.ts'
import { cachedValue, type CachedValue } from './utils/cache.ts'
import {
    clearLogin,
    getCredential,
    isLogin,
    saveCredential,
    setDeviceGuid,
    type Credential,
} from './utils/credential.ts'

export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'success' | 'expired' | 'rejected' | 'error'
export type LoginType = 'qq' | 'wx'

export interface LoginState {
    phase: LoginPhase
    type: LoginType | ''
    qrImage?: string
    qrUrl?: string
    message?: string
    error?: string
    /** 登录成功后带回的账号 id（账号资料拉取失败时界面用它兜底） */
    uin?: string
}

export interface AccountPush {
    account: AccountInfo | null
    uin: string
    /** 账号资料拉取失败时的提示；成功为空串 */
    accountError: string
}

export const VIEW_ACTIONS = {
    loginState: 'qq:loginState',
    accountUpdated: 'qq:accountUpdated',
} as const

const POLL_INTERVAL = 2000
const POLL_TIMEOUT = 120_000
const CHECK_INTERVAL = 6 * 60 * 60 * 1000
const REFRESH_MARGIN = 30 * 60 * 1000
const RETRY_INTERVAL = 30 * 60 * 1000
const USER_CACHE_KEY = 'qq_user_cache'

const TERMINAL_PHASES: LoginPhase[] = ['success', 'error', 'expired', 'rejected', 'idle']

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const errorText = (err: unknown): string => String((err as { message?: string })?.message ?? err)
const maskId = (id: string): string => {
    if (!id) return '(未知)'
    if (id.length <= 6) return '****'
    return `${id.slice(0, 3)}***${id.slice(-3)}`
}
const formatTime = (ts: number): string => {
    const d = new Date(ts)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export class Session {
    private ctx: PluginContext
    private accountStore: CachedValue<AccountInfo>
    private loginState: LoginState = { phase: 'idle', type: '' }
    private pollStartedAt = 0
    private session: { type: LoginType; guid?: string; extra: Record<string, string> } | null = null
    /** 连续换票失败计数：容忍两次网络抖动 */
    private failures = 0
    private generation = 0
    private refreshTimer: ReturnType<typeof setTimeout> | null = null
    private disposed = false
    private onAuthChange?: () => void

    constructor(ctx: PluginContext, onAuthChange?: () => void) {
        this.ctx = ctx
        this.onAuthChange = onAuthChange
        this.accountStore = cachedValue<AccountInfo>(USER_CACHE_KEY)
    }

    private setState(next: Partial<LoginState>): void {
        const prevPhase = this.loginState.phase
        this.loginState = { ...this.loginState, ...next }
        if (this.loginState.phase !== prevPhase) {
            if (this.loginState.phase === 'error') {
                this.ctx.logger.warn(`登录失败：${this.loginState.error || this.loginState.message || '未知原因'}`)
            } else if (this.loginState.phase === 'expired') {
                this.ctx.logger.info(`二维码已过期：${this.loginState.message || '请重新生成'}`)
            } else if (this.loginState.phase === 'rejected') {
                this.ctx.logger.info(`已取消授权：${this.loginState.message || '用户拒绝'}`)
            }
        }
        this.ctx.view.send(VIEW_ACTIONS.loginState, { ...this.loginState })
    }

    getLoginState(): LoginState {
        return { ...this.loginState }
    }

    getCachedAccount(): AccountInfo | null {
        const cur = this.accountStore.get()
        return cur && typeof cur === 'object' ? cur : null
    }

    async refreshAccount(): Promise<AccountInfo | null> {
        if (!isLogin()) {
            this.accountStore.clear()
            return null
        }
        const res = await resolveRequest('/login/status')
        if (res.status === 200 && res.body?.isLogin && res.body?.account) {
            const account = res.body.account as AccountInfo
            this.accountStore.set(account)
            return account
        }
        return null
    }

    async getStatus(): Promise<{ account: AccountInfo | null; login: LoginState }> {
        let account = this.getCachedAccount()
        if (!account) {
            try { account = await this.refreshAccount() } catch { /* 快照失败不阻塞视图 */ }
        }
        return { account, login: this.getLoginState() }
    }

    async startLogin(type: LoginType): Promise<LoginState> {
        this.cancelLogin()
        const gen = ++this.generation
        this.ctx.logger.info(`开始登录（${type === 'wx' ? '微信扫码' : 'QQ 扫码'}）`)
        this.setState({
            phase: 'waiting', type, qrImage: undefined, qrUrl: undefined,
            error: undefined, message: '正在生成二维码…', uin: undefined,
        })

        const res = await resolveRequest(type === 'qq' ? '/login/qq/create' : '/login/wx/create')
        // 等待二维码期间被取消/重开：丢弃这次结果
        if (gen !== this.generation) return this.getLoginState()
        if (res.status !== 200 || res.body?.code !== 200) {
            this.setState({ phase: 'error', error: String(res.body?.msg || '获取二维码失败') })
            return this.getLoginState()
        }

        this.session = {
            type,
            guid: res.body.guid,
            extra: {
                qrsig: String(res.body.qrsig || ''),
                ptqrtoken: String(res.body.ptqrtoken ?? ''),
                uuid: String(res.body.uuid || ''),
                /** ptqrshow 下发的整套 Cookie，换票时要用（只带 qrsig 会在 check_sig 失败） */
                cookies: res.body.cookies ? JSON.stringify(res.body.cookies) : '',
                guid: String(res.body.guid || ''),
            },
        }
        this.pollStartedAt = Date.now()
        this.failures = 0

        this.setState({
            phase: 'waiting',
            qrImage: type === 'qq' ? String(res.body.qrimg || '') : undefined,
            qrUrl: type === 'wx' ? String(res.body.qrurl || '') : undefined,
            message: type === 'qq' ? '请用手机 QQ 扫码' : '请用微信扫一扫',
        })

        void this.runPollLoop(gen)
        return this.getLoginState()
    }

    private async runPollLoop(gen: number): Promise<void> {
        while (gen === this.generation && this.session && !this.disposed) {
            if (Date.now() - this.pollStartedAt > POLL_TIMEOUT) {
                this.setState({ phase: 'expired', message: '二维码已过期，请刷新' })
                return
            }

            const started = Date.now()
            await this.pollBody(gen)

            if (gen !== this.generation || !this.session || this.disposed) return
            if (TERMINAL_PHASES.includes(this.loginState.phase)) return

            if (this.session.type === 'qq') {
                const wait = POLL_INTERVAL - (Date.now() - started)
                if (wait > 0) await sleep(wait)
            } else {
                const elapsed = Date.now() - started
                await sleep(elapsed < 1200 ? 1500 : 200)
            }
        }
    }

    private applyState(gen: number, next: Partial<LoginState>): void {
        // 只看代次：终态分支会先清 session 再落状态（803 拒绝就是这种）
        if (gen !== this.generation) return
        this.setState(next)
    }

    private async pollBody(gen: number): Promise<void> {
        const current = this.session
        if (!current) return
        const extra = current.extra
        const query =
            current.type === 'qq'
                ? `qrsig=${encodeURIComponent(extra.qrsig)}&ptqrtoken=${encodeURIComponent(extra.ptqrtoken)}` +
                  `&guid=${encodeURIComponent(current.guid || '')}` +
                  `&cookies=${encodeURIComponent(extra.cookies || '')}`
                : `uuid=${encodeURIComponent(extra.uuid)}&guid=${encodeURIComponent(current.guid || '')}` +
                  `&cookies=${encodeURIComponent(extra.cookies || '')}`

        const res = await resolveRequest(`${current.type === 'qq' ? '/login/qq/check' : '/login/wx/check'}?${query}`)
        if (gen !== this.generation) return

        // 微信长轮询超时（axios timeout → 502）代表「用户还没操作」，不是错误
        if (res.status === 502 && current.type === 'wx') {
            if (this.loginState.phase !== 'waiting') this.applyState(gen, { phase: 'waiting', message: '等待扫码…' })
            return
        }

        if (res.status !== 200) {
            const step = String(res.body?.step || '')
            const msg = String(res.body?.msg || `登录换票失败（HTTP ${res.status}）`)

            // 换票链路自己报的错（带 step）重试也不会变，直接终止；
            // 只有网络层异常（502 无 step）才按抖动处理
            if (step) {
                this.applyState(gen, { phase: 'error', error: `${msg}（${step}）` })
                return
            }

            this.failures++
            if (this.failures >= 3) {
                this.applyState(gen, { phase: 'error', error: msg })
            } else {
                this.applyState(gen, { message: `重试中：${msg}` })
            }
            return
        }
        this.failures = 0

        const code = Number(res.body?.code)
        this.ctx.logger.debug(`扫码轮询：type=${current.type} code=${code}`)

        if (code === 801) {
            if (this.loginState.phase !== 'waiting') this.applyState(gen, { phase: 'waiting', message: '等待扫码…' })
            return
        }
        if (code === 802) {
            this.applyState(gen, { phase: 'scanned', message: String(res.body?.msg || '已扫码，请在手机上确认') })
            return
        }
        if (code === 803) {
            this.session = null
            this.applyState(gen, { phase: 'rejected', type: '', message: '你已取消授权' })
            return
        }
        if (code === 800) {
            this.applyState(gen, { phase: 'expired', message: '二维码已失效，请刷新' })
            return
        }
        if (code !== 200) {
            const step = String(res.body?.step || '')
            const msg = String(res.body?.msg || `登录失败（${code}）`)
            this.applyState(gen, { phase: 'error', error: step ? `${msg}（${step}）` : msg })
            return
        }

        const credential = res.body?.credential
        const guid = current.guid
        this.session = null

        if (credential && typeof credential === 'object') saveCredential(credential)
        if (guid) setDeviceGuid(guid)
        this.accountStore.clear()
        this.onAuthChange?.()

        const next = getCredential()
        this.ctx.logger.info(`登录成功，有效期至 ${this.expiryText(next)}`)
        this.scheduleCheck(this.delayUntilCheck(next))

        // 账号信息是「展示增强」：拉失败也不能把已登录状态退回扫码态
        let account: AccountInfo | null = null
        try { account = await this.refreshAccount() } catch (err) {
            this.ctx.logger.warn(`读取账号资料失败：${errorText(err)}`)
        }
        const uin = String(res.body?.uin || '')
        this.setState({ phase: 'success', message: '登录成功', qrImage: undefined, qrUrl: undefined, uin })
        const push: AccountPush = { account, uin, accountError: account ? '' : '已登录，但账号资料读取失败' }
        this.ctx.view.send(VIEW_ACTIONS.accountUpdated, push)
    }

    cancelLogin(): LoginState {
        this.session = null
        this.generation++
        if (['waiting', 'scanned', 'expired', 'rejected'].includes(this.loginState.phase)) {
            this.setState({ phase: 'idle', type: '', qrImage: undefined, qrUrl: undefined, message: undefined })
        }
        return this.getLoginState()
    }

    async logout(): Promise<LoginState> {
        this.cancelLogin()
        clearLogin()
        this.accountStore.clear()
        this.clearRefreshTimer()
        this.onAuthChange?.()
        this.setState({ phase: 'idle', type: '', qrImage: undefined, qrUrl: undefined, message: '已退出登录', uin: undefined, error: undefined })
        this.ctx.logger.info('退出登录')
        return this.getLoginState()
    }

    hasSession(): boolean {
        return isLogin()
    }

    private expiryText(cred: Credential): string {
        return cred.expiredAt ? formatTime(cred.expiredAt) : '未知'
    }

    private clearRefreshTimer(): void {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer)
            this.refreshTimer = null
        }
    }

    private dropSession(): void {
        clearLogin()
        this.accountStore.clear()
        this.onAuthChange?.()
        this.ctx.logger.warn('登录已失效，请重新扫码登录')
        this.ctx.message.warn('QQ 音乐登录已失效，请重新扫码登录')
        this.setState({ phase: 'idle', type: '', qrImage: undefined, qrUrl: undefined, message: undefined, uin: undefined, error: undefined })
        const push: AccountPush = { account: null, uin: '', accountError: '' }
        this.ctx.view.send(VIEW_ACTIONS.accountUpdated, push)
    }

    private delayUntilCheck(cred: Credential): number {
        if (!cred.expiredAt) return CHECK_INTERVAL
        const remaining = cred.expiredAt - Date.now()
        if (remaining <= REFRESH_MARGIN) return 0
        return Math.min(CHECK_INTERVAL, remaining - REFRESH_MARGIN)
    }

    private scheduleCheck(delay: number): void {
        if (this.disposed) return
        this.clearRefreshTimer()
        this.refreshTimer = setTimeout(() => { void this.runCheck() }, delay)
        this.ctx.logger.info(`下次刷新登录态：${formatTime(Date.now() + delay)}`)
    }

    private async refreshCredential(): Promise<boolean> {
        let res
        try { res = await resolveRequest('/login/refresh') } catch (err) {
            this.ctx.logger.debug(`续期请求异常：${errorText(err)}`)
            return false
        }
        if (res.status === 200 && res.body?.credential) {
            saveCredential(res.body.credential)
            this.accountStore.clear()
            this.ctx.logger.info(`登录态刷新成功，有效期至 ${this.expiryText(getCredential())}`)
            return true
        }
        this.ctx.logger.debug(`续期未成功：${res.body?.msg || `HTTP ${res.status}`}`)
        return false
    }

    /** 定时巡检：到了续期窗口就续，续不动再看凭证是否真的过期 */
    private async runCheck(): Promise<void> {
        if (this.disposed || !isLogin()) return
        const cred = getCredential()
        const remaining = cred.expiredAt ? cred.expiredAt - Date.now() : Number.POSITIVE_INFINITY

        if (remaining > REFRESH_MARGIN) {
            this.scheduleCheck(this.delayUntilCheck(cred))
            return
        }

        const ok = await this.refreshCredential()
        if (ok) {
            this.scheduleCheck(this.delayUntilCheck(getCredential()))
            return
        }

        // 续期失败不等于掉登录：只要凭证还没到期就留着，过一会儿再试
        const nowExpired = Boolean(cred.expiredAt) && Date.now() >= cred.expiredAt
        if (nowExpired) {
            this.dropSession()
            return
        }
        this.scheduleCheck(RETRY_INTERVAL)
    }

    /**
     * 插件激活时的会话入口：检查登录态 → 必要时续期 → 挂上巡检定时器。
     * 登录态只在激活时输出一次（进设置页不重复打）。
     */
    async startSession(): Promise<void> {
        if (!isLogin()) {
            this.ctx.logger.info('当前未登录')
            return
        }

        const cred = getCredential()
        if (cred.expiredAt && Date.now() >= cred.expiredAt) {
            const ok = await this.refreshCredential()
            if (!ok) {
                this.dropSession()
                return
            }
        }

        let account = this.getCachedAccount()
        if (!account) {
            try { account = await this.refreshAccount() } catch { /* 拉取失败不影响登录态 */ }
        }

        const current = getCredential()
        this.ctx.logger.info(
            `已登录 uid=${maskId(current.musicid)} 昵称=${account?.nickname || '(未知)'}，有效期至 ${this.expiryText(current)}`,
        )
        this.scheduleCheck(this.delayUntilCheck(current))
    }

    dispose(): void {
        this.disposed = true
        this.generation++
        this.session = null
        this.clearRefreshTimer()
    }
}
