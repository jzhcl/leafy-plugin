
import { loginQrCheck, loginQrKey, userDetail } from './api.ts'
import { cachedValue, type CachedValue } from './utils/cache.ts'
import { clearLogin, getCredential, isLogin, saveCredential } from './utils/credential.ts'
import { resolveImage } from './utils/url.ts'

export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'success' | 'expired' | 'rejected' | 'error'

export interface LoginState {
    phase: LoginPhase
    qrImage?: string
    message?: string
    error?: string
    /** 登录成功的账号 id（账号资料拉取失败时界面用它兜底） */
    userid?: string
}

export interface AccountInfo {
    userid: string
    nickname: string
    avatarUrl?: string
    vipStatus?: 'vip' | 'none'
    vipTier?: 'vip' | 'svip'
}

export interface AccountPush {
    account: AccountInfo | null
    userid: string
    /** 账号资料拉取失败时的提示；成功为空串 */
    accountError: string
}

export const VIEW_ACTIONS = {
    loginState: 'kugou:loginState',
    accountUpdated: 'kugou:accountUpdated',
} as const

const POLL_INTERVAL = 2000
const POLL_TIMEOUT = 120_000
const USER_CACHE_KEY = 'kugou_user_cache'
const TERMINAL_PHASES: LoginPhase[] = ['success', 'error', 'expired', 'rejected', 'idle']

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const errorText = (err: unknown): string => String((err as { message?: string })?.message ?? err)
const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim())

export class Session {
    private ctx: PluginContext
    private accountStore: CachedValue<AccountInfo>
    private loginState: LoginState = { phase: 'idle' }
    private pollStartedAt = 0
    private session: { key: string } | null = null
    private failures = 0
    private generation = 0
    private disposed = false

    constructor(ctx: PluginContext) {
        this.ctx = ctx
        this.accountStore = cachedValue<AccountInfo>(USER_CACHE_KEY)
    }

    private setState(next: Partial<LoginState>): void {
        const prevPhase = this.loginState.phase
        this.loginState = { ...this.loginState, ...next }
        if (this.loginState.phase !== prevPhase) {
            if (this.loginState.phase === 'error') {
                this.ctx.logger.warn(`登录失败：${this.loginState.error || this.loginState.message || '未知原因'}`)
            } else if (this.loginState.phase === 'expired') {
                this.ctx.logger.warn(`登录失败：${this.loginState.message || '二维码已失效'}`)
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
        const credential = getCredential()
        const res = await userDetail()
        const body = res.body && typeof res.body === 'object' ? res.body : {}
        const data = body.data && typeof body.data === 'object' ? body.data : body
        const nickname = trimmed(data.nickname ?? data.nick_name ?? data.user_name ?? data.username ?? data.nickname)
        if (!nickname && !data.user_id && !data.userid) return null
        const avatarUrl = resolveImage(data.pic ?? data.user_pic ?? data.avatar ?? data.pic_url ?? data.headimg ?? data.img, 100)
        const vipRaw = Number(data.vip_type ?? data.viptype ?? data.vipinfo?.vip_type ?? data.vipinfo?.biz_vip_type ?? 0)
        const vip = Number.isFinite(vipRaw) && vipRaw > 0
        const account: AccountInfo = {
            userid: credential?.userid ?? '',
            nickname: nickname || '酷狗用户',
            ...(avatarUrl ? { avatarUrl } : {}),
            vipStatus: vip ? 'vip' : 'none',
            ...(vip ? { vipTier: vipRaw >= 2 ? 'svip' : 'vip' } : {}),
        }
        this.accountStore.set(account)
        return account
    }

    async getStatus(): Promise<{ account: AccountInfo | null; login: LoginState }> {
        let account = this.getCachedAccount()
        if (!account && isLogin()) {
            try {
                account = await this.refreshAccount()
            } catch {
            }
        }
        return { account, login: this.getLoginState() }
    }

    async startLogin(): Promise<LoginState> {
        this.cancelLogin()
        const gen = ++this.generation
        this.ctx.logger.info('开始酷狗扫码登录')
        this.setState({ phase: 'waiting', qrImage: undefined, error: undefined, message: '正在生成二维码…', userid: undefined })

        let key = ''
        let qrImage = ''
        try {
            const res = await loginQrKey()
            const data = res.body?.data ?? {}
            key = trimmed(data.qrcode)
            qrImage = typeof data.qrcode_img === 'string' ? data.qrcode_img : ''
        } catch (err) {
            if (gen !== this.generation) return this.getLoginState()
            this.setState({ phase: 'error', error: `获取二维码失败：${errorText(err)}` })
            return this.getLoginState()
        }
        if (gen !== this.generation) return this.getLoginState()
        if (!key) {
            this.setState({ phase: 'error', error: '获取二维码失败' })
            return this.getLoginState()
        }

        this.session = { key }
        this.pollStartedAt = Date.now()
        this.failures = 0
        this.setState({ phase: 'waiting', qrImage, message: '请用酷狗音乐 App 扫码登录' })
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
            const wait = POLL_INTERVAL - (Date.now() - started)
            if (wait > 0) await sleep(wait)
        }
    }

    private applyState(gen: number, next: Partial<LoginState>): void {
        if (gen !== this.generation) return
        this.setState(next)
    }

    private async pollBody(gen: number): Promise<void> {
        const current = this.session
        if (!current) return
        let res
        try {
            res = await loginQrCheck(current.key)
        } catch (err) {
            if (gen !== this.generation) return
            const errBody = (err as any)?.body
            const errStatus = Number(errBody?.data?.status)
            if (errStatus === 0) {
                this.applyState(gen, { phase: 'expired', message: '二维码已过期，请刷新' })
                return
            }
            this.recordFailure(gen)
            return
        }
        if (gen !== this.generation) return

        const data = res.body?.data ?? {}
        const status = Number(data.status)
        this.ctx.logger.debug(`酷狗扫码轮询：status=${status}`)

        if (status === 0) {
            this.applyState(gen, { phase: 'expired', message: '二维码已过期，请刷新' })
            return
        }
        if (status === 1) {
            this.failures = 0
            if (this.loginState.phase !== 'waiting') this.applyState(gen, { phase: 'waiting', message: '等待扫码…' })
            return
        }
        if (status === 2) {
            this.failures = 0
            this.applyState(gen, { phase: 'scanned', message: '已扫码，请在手机上确认' })
            return
        }
        if (status !== 4) {
            this.applyState(gen, { phase: 'error', error: `登录失败（状态 ${status}）` })
            return
        }

        const token = trimmed(data.token)
        const userid = trimmed(data.userid)
        this.session = null
        if (!token || !userid) {
            this.applyState(gen, { phase: 'error', error: '登录成功但未返回凭据' })
            return
        }
        saveCredential({ token, userid })
        this.accountStore.clear()
        this.ctx.logger.info(`酷狗登录成功，userid=${userid}`)

        let account: AccountInfo | null = null
        try {
            account = await this.refreshAccount()
        } catch (err) {
            this.ctx.logger.warn(`读取账号资料失败：${errorText(err)}`)
        }
        this.setState({ phase: 'success', message: '登录成功', qrImage: undefined, userid })
        const push: AccountPush = { account, userid, accountError: account ? '' : '已登录，但账号资料读取失败' }
        this.ctx.view.send(VIEW_ACTIONS.accountUpdated, push)
    }

    private recordFailure(gen: number): void {
        this.failures++
        if (this.failures >= 3) {
            this.applyState(gen, { phase: 'error', error: '登录状态查询失败，请重试' })
        } else {
            this.applyState(gen, { message: `重试中…（第 ${this.failures} 次）` })
        }
    }

    cancelLogin(): LoginState {
        this.session = null
        this.generation++
        if (['waiting', 'scanned', 'expired', 'rejected'].includes(this.loginState.phase)) {
            this.setState({ phase: 'idle', qrImage: undefined, message: undefined })
        }
        return this.getLoginState()
    }

    async logout(): Promise<LoginState> {
        this.cancelLogin()
        clearLogin()
        this.accountStore.clear()
        this.setState({ phase: 'idle', qrImage: undefined, message: '已退出登录', userid: undefined, error: undefined })
        this.ctx.logger.info('已退出酷狗登录')
        return this.getLoginState()
    }

    /** 插件激活时的会话入口：只打一条日志 / 预热账号缓存 */
    async startSession(): Promise<void> {
        if (!isLogin()) {
            this.ctx.logger.info('当前未登录')
            return
        }
        const credential = getCredential()
        let account = this.getCachedAccount()
        if (!account) {
            try {
                account = await this.refreshAccount()
            } catch {
            }
        }
        this.ctx.logger.info(`已登录 userid=${credential?.userid ?? '(未知)'} 昵称=${account?.nickname || '(未知)'}`)
    }

    dispose(): void {
        this.disposed = true
        this.generation++
        this.session = null
    }
}
