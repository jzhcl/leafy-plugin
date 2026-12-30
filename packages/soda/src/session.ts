
import { randomBytes } from 'node:crypto'
import {
    accountMe,
    checkLoginQr,
    createLoginQr,
    harvestLoginRedirect,
    parseLoginExpiry,
    sendVerifyCode,
    validateVerifyCode,
    type PassportAttempt,
    type PassportDevice,
    type QrMfaInfo,
    type QrPollResult,
} from './api.ts'
import { toQrDataUrl } from './utils/qr.ts'
import { resolveImage } from './utils/image.ts'

export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'verify' | 'success' | 'expired' | 'rejected' | 'error'

export interface LoginState {
    phase: LoginPhase
    qrImage?: string
    message?: string
    error?: string
    /** 登录成功的账号 id（账号资料拉取失败时页面用它兜底） */
    uid?: string
    verifyMobile?: string
    verifyCodeSent?: boolean
}

export interface AccountInfo {
    uid: string
    nickname: string
    avatarUrl?: string
    vipStatus?: 'vip' | 'none'
    vipTier?: 'vip' | 'svip'
}

export interface AccountPush {
    account: AccountInfo | null
    uid: string
    accountError: string
}

export const VIEW_ACTIONS = {
    loginState: 'soda:loginState',
    accountUpdated: 'soda:accountUpdated',
} as const

export interface SodaCredential {
    cookie: string
    uid: string
}

const CREDENTIAL_KEY = 'soda_credential'
const USER_CACHE_KEY = 'soda_user_cache'
const QR_DEVICE_KEY = 'soda_qr_device'
const POLL_INTERVAL = 2500
const POLL_TIMEOUT = 180_000
const RATE_LIMIT_COOLDOWN = 5000
const MAX_FAILURES = 3
/** 自动轮询只在等待/已扫码两个状态下继续；verify 等用户输验证码、其余终态都停 */
const POLLING_PHASES: LoginPhase[] = ['waiting', 'scanned']
const SESSION_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'sid_guard', 'sid_tt']

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const errorText = (err: unknown): string => String((err as { message?: string } | null)?.message ?? err)
const trimmed = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()

function randomDigits(length: number): string {
    const bytes = randomBytes(length)
    let out = ''
    for (let i = 0; i < length; i++) {
        out += String(i === 0 ? 1 + (bytes[i] % 9) : bytes[i] % 10)
    }
    return out
}

function randomMsToken(): string {
    return `${randomBytes(88).toString('base64url')}==`
}

function randomPortraitId(): string {
    const b = randomBytes(16)
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const hex = b.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.login`
}

function randomTraceId(): string {
    return randomBytes(4).toString('hex')
}

function mergeSetCookies(jar: Map<string, string>, setCookies: readonly string[]): void {
    for (const raw of setCookies) {
        const first = String(raw).split(';')[0]?.trim() ?? ''
        const eq = first.indexOf('=')
        if (eq <= 0) continue
        const name = first.slice(0, eq).trim()
        const value = first.slice(eq + 1).trim()
        if (name) jar.set(name, value)
    }
}

function mergeCookieString(jar: Map<string, string>, cookie: string): void {
    for (const part of cookie.split(';')) {
        const piece = part.trim()
        const eq = piece.indexOf('=')
        if (eq <= 0) continue
        const name = piece.slice(0, eq).trim()
        const value = piece.slice(eq + 1).trim()
        if (name && value) jar.set(name, value)
    }
}

function serializeCookies(jar: Map<string, string>): string {
    return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function hasLoginState(jar: Map<string, string>): boolean {
    return SESSION_COOKIE_NAMES.some((name) => Boolean(jar.get(name)))
}

export class Session {
    private ctx: PluginContext
    private loginState: LoginState = { phase: 'idle' }
    private pollStartedAt = 0
    private scan: { token: string; isFrontier: boolean; attempt: PassportAttempt; cookie: string } | null = null
    /** 二次验证（2046）决策：encrypt_uid / mobile / verifyParams / verifyWays */
    private mfa: QrMfaInfo | null = null
    private loopSeq = 0
    private cooldownUntil = 0
    private failures = 0
    private generation = 0
    private disposed = false
    /** 上次打印过的 sid_guard 到期时间（秒），避免每次刷新账号都刷同一行日志 */
    private lastExpiryLog = 0

    constructor(ctx: PluginContext) {
        this.ctx = ctx
    }

    getCredential(): SodaCredential | null {
        const saved = this.ctx.storage.get<SodaCredential>(CREDENTIAL_KEY)
        if (!saved || typeof saved !== 'object') return null
        const cookie = trimmed(saved.cookie)
        const uid = trimmed(saved.uid)
        if (!cookie) return null
        return { cookie, uid }
    }

    private saveCredential(credential: SodaCredential): void {
        this.ctx.storage.set(CREDENTIAL_KEY, { cookie: credential.cookie, uid: credential.uid })
    }

    clearCredential(): void {
        this.ctx.storage.delete(CREDENTIAL_KEY)
        this.ctx.storage.delete(USER_CACHE_KEY)
    }

    isLogin(): boolean {
        return this.getCredential() !== null
    }

    /** 当前账号 Cookie 头（未登录空串） */
    getCookieHeader(): string {
        return this.getCredential()?.cookie ?? ''
    }

    /** 扫码设备身份（16 位 deviceId / 15 位 installId，持久复用 —— passport 按设备风控） */
    private getQrDevice(): PassportDevice {
        const saved = this.ctx.storage.get<PassportDevice>(QR_DEVICE_KEY)
        if (saved && /^\d{16}$/.test(String(saved.deviceId)) && /^\d{15}$/.test(String(saved.installId))) {
            return { deviceId: String(saved.deviceId), installId: String(saved.installId) }
        }
        const device = { deviceId: randomDigits(16), installId: randomDigits(15) }
        this.ctx.storage.set(QR_DEVICE_KEY, device)
        return device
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
        const cur = this.ctx.storage.get<AccountInfo>(USER_CACHE_KEY)
        return cur && typeof cur === 'object' ? cur : null
    }

    private readAvatar(info: any): string | undefined {
        const candidates = [
            info?.avatar_thumb,
            info?.avatar_medium,
            info?.avatar_larger,
            info?.url_avatar,
            info?.avatar_url,
            info?.avatar,
            info?.head_url,
        ]
        for (const candidate of candidates) {
            if (!candidate) continue
            if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate
            const resolved = resolveImage(candidate, 100)
            if (resolved) return resolved
        }
        return undefined
    }

    async refreshAccount(): Promise<AccountInfo | null> {
        const credential = this.getCredential()
        if (!credential) return null
        const { payload: res, setCookies } = await accountMe(credential.cookie)
        const code = res?.status_code
        if (code !== undefined && Number(code) !== 0) {
            const msg = trimmed(res?.status_info?.status_msg)
            if (Number(code) === 1000016 || /登录|失效|login/i.test(msg)) {
                this.ctx.logger.warn(`汽水登录态已失效：${msg || code}`)
                this.clearCredential()
                return null
            }
            throw new Error(msg || `汽水账号接口错误（${code}）`)
        }
        // 字节 passport 的会话续期走响应头 Set-Cookie（sid_guard 等）：合并落盘，别把续期后的 cookie 丢掉
        let cookie = credential.cookie
        if (setCookies.length > 0) {
            const jar = new Map<string, string>()
            mergeCookieString(jar, cookie)
            mergeSetCookies(jar, setCookies)
            const next = serializeCookies(jar)
            if (next && next !== cookie) cookie = next
        }
        const info = res?.my_info ?? res?.user ?? res ?? {}
        const uid = trimmed(info.id ?? info.uid ?? info.user_id) || credential.uid
        const nickname = trimmed(info.nickname ?? info.name ?? info.public_name)
        if (!uid && !nickname) return null
        const avatarUrl = this.readAvatar(info)
        const vipStage = trimmed(info.vip_stage ?? info.vip_info?.vip_stage)
        const vip = info.is_vip === true || Boolean(vipStage && !/^(free|none|0)$/i.test(vipStage))
        const account: AccountInfo = {
            uid,
            nickname: nickname || '汽水音乐用户',
            ...(avatarUrl ? { avatarUrl } : {}),
            vipStatus: vip ? 'vip' : 'none',
            ...(vip ? { vipTier: /svip/i.test(vipStage) ? 'svip' : 'vip' } : {}),
        }
        this.ctx.storage.set(USER_CACHE_KEY, account)
        if (cookie !== credential.cookie || uid !== credential.uid) {
            this.saveCredential({ cookie, uid })
            if (cookie !== credential.cookie) this.ctx.logger.info('汽水登录凭据已按服务端 Set-Cookie 更新')
        }
        this.logLoginExpiry(cookie)
        return account
    }

    private logLoginExpiry(cookie: string): void {
        const expiry = parseLoginExpiry(cookie)
        if (!expiry || expiry.expiresAt === this.lastExpiryLog) return
        this.lastExpiryLog = expiry.expiresAt
        const leftDays = (expiry.expiresAt * 1000 - Date.now()) / 86_400_000
        const at = new Date(expiry.expiresAt * 1000).toLocaleString('zh-CN', { hour12: false })
        const ttl = expiry.ttlSeconds >= 86_400 ? `${Math.round(expiry.ttlSeconds / 86_400)} 天` : `${Math.round(expiry.ttlSeconds / 3600)} 小时`
        this.ctx.logger.info(
            `汽水登录态 sid_guard 有效期至 ${at}（剩余约 ${Math.max(0, leftDays).toFixed(1)} 天，签发 TTL ${ttl}）`,
        )
    }

    async getStatus(): Promise<{ account: AccountInfo | null; login: LoginState }> {
        let account: AccountInfo | null = null
        if (this.isLogin()) {
            try {
                account = await this.refreshAccount()
            } catch {
                account = this.getCachedAccount()
            }
        }
        return { account, login: this.getLoginState() }
    }

    async startLogin(): Promise<LoginState> {
        this.cancelLogin()
        const gen = ++this.generation
        this.ctx.logger.info('开始汽水扫码登录')
        this.mfa = null
        this.setState({
            phase: 'waiting',
            qrImage: undefined,
            error: undefined,
            message: '正在生成二维码…',
            uid: undefined,
            verifyMobile: undefined,
            verifyCodeSent: undefined,
        })

        let token = ''
        let scanUrl = ''
        let qrImage = ''
        let isFrontier = false
        const jar = new Map<string, string>()
        const attempt: PassportAttempt = {
            device: this.getQrDevice(),
            msToken: randomMsToken(),
            portraitId: randomPortraitId(),
        }
        try {
            const created = await createLoginQr(attempt, randomTraceId())
            token = created.token
            scanUrl = created.scanUrl
            isFrontier = created.isFrontier
            qrImage = toQrDataUrl(created.scanUrl) || created.qrcode
            mergeSetCookies(jar, created.setCookies)
        } catch (err) {
            if (gen !== this.generation) return this.getLoginState()
            this.setState({ phase: 'error', error: `获取二维码失败：${errorText(err)}` })
            return this.getLoginState()
        }
        if (gen !== this.generation) return this.getLoginState()
        if (!token || !scanUrl) {
            this.setState({ phase: 'error', error: '获取二维码失败' })
            return this.getLoginState()
        }

        this.scan = { token, isFrontier, attempt, cookie: serializeCookies(jar) }
        this.pollStartedAt = Date.now()
        this.cooldownUntil = 0
        this.failures = 0
        this.setState({ phase: 'waiting', qrImage, message: '请使用汽水音乐 App 扫码，并在手机上确认登录' })
        void this.runPollLoop(gen)
        return this.getLoginState()
    }

    private async runPollLoop(gen: number): Promise<void> {
        const seq = ++this.loopSeq
        const alive = (): boolean => seq === this.loopSeq && gen === this.generation && !this.disposed && Boolean(this.scan)
        while (alive()) {
            if (Date.now() - this.pollStartedAt > POLL_TIMEOUT) {
                this.setState({ phase: 'expired', message: '二维码已过期，请刷新' })
                return
            }
            const started = Date.now()
            const waitCooldown = this.cooldownUntil - started
            if (waitCooldown > 0) await sleep(Math.min(waitCooldown, 10_000))
            if (!alive()) return
            await this.pollBody(gen)
            if (!alive()) return
            if (!POLLING_PHASES.includes(this.loginState.phase)) return
            const wait = POLL_INTERVAL - (Date.now() - started)
            if (wait > 0) await sleep(wait)
        }
    }

    private applyState(gen: number, next: Partial<LoginState>): void {
        if (gen !== this.generation) return
        this.setState(next)
    }

    private async pollBody(gen: number): Promise<void> {
        const current = this.scan
        if (!current) return
        let res: QrPollResult
        try {
            res = await checkLoginQr(current.attempt, current.token, current.cookie, current.isFrontier, randomTraceId())
        } catch (err) {
            if (gen !== this.generation) return
            this.recordFailure(gen, errorText(err))
            return
        }
        if (gen !== this.generation) return
        await this.handlePollResult(gen, res)
    }

    private mergeScanCookies(jar: Map<string, string>, res: QrPollResult): void {
        const current = this.scan
        if (!current) return
        mergeSetCookies(jar, res.setCookies)
        if (res.sessionCookie) mergeCookieString(jar, res.sessionCookie)
        current.cookie = serializeCookies(jar)
    }

    private async handlePollResult(gen: number, res: QrPollResult): Promise<void> {
        const current = this.scan
        if (!current) return
        const jar = new Map<string, string>()
        mergeCookieString(jar, current.cookie)
        this.mergeScanCookies(jar, res)

        const status = res.status.toLowerCase()
        const desc = res.description

        // 7 号 = 临时限流：冷却 5 秒，不判失败
        if (res.errorCode === 7 || /访问太频繁|操作频繁/.test(desc)) {
            this.cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN
            if (this.loginState.phase === 'waiting') {
                this.applyState(gen, { message: '汽水正在确认登录，请稍候…' })
            }
            return
        }
        if (res.mfa.required) {
            this.mfa = res.mfa
            this.ctx.logger.warn(
                `汽水扫码要求二次验证：ways=${res.mfa.verifyWays.join(',') || '(无)'} sms=${res.mfa.smsAvailable} mobile=${res.mfa.mobile || '(无)'} params=${Object.keys(res.mfa.verifyParams).join(',') || '(无)'}${res.mfa.verifyTicket ? ' verifyTicket=有' : ''}${res.mfa.decisionUrl ? ` url=${res.mfa.decisionUrl}` : ''}${desc ? ` desc=${desc}` : ''}`,
            )
            if (res.mfa.rawJson) this.ctx.logger.warn(`汽水二次验证决策：${res.mfa.rawJson}`)
            if (res.mfa.smsAvailable) {
                this.applyState(gen, {
                    phase: 'verify',
                    verifyMobile: res.mfa.mobile || undefined,
                    verifyCodeSent: false,
                    message: '汽水要求安全验证，请获取短信验证码',
                    error: undefined,
                })
            } else {
                this.applyState(gen, {
                    phase: 'error',
                    error: desc || '扫码后汽水要求额外安全验证，但当前验证方式暂不支持，请稍后重试',
                })
            }
            return
        }
        if (res.errorCode === 2 || ['expired', 'expire', 'timeout'].includes(status)) {
            this.applyState(gen, { phase: 'expired', message: '二维码已过期，请刷新' })
            return
        }
        if (['cancelled', 'canceled', 'rejected', 'denied'].includes(status)) {
            this.applyState(gen, { phase: 'rejected', message: desc || '已取消登录' })
            return
        }

        const confirmed =
            ['confirmed', 'success', '3'].includes(status) ||
            Boolean(res.sessionCookie) ||
            hasLoginState(jar)
        if (!confirmed) {
            if (res.errorCode !== 0) {
                this.applyState(gen, { phase: 'error', error: desc || `登录失败（错误码 ${res.errorCode}）` })
                return
            }
            this.failures = 0
            if (['scanned', '2'].includes(status)) {
                this.applyState(gen, { phase: 'scanned', message: '已扫码，请在手机上确认' })
            } else if (['new', 'waiting', 'wait', '1', ''].includes(status)) {
                if (this.loginState.phase !== 'waiting') this.applyState(gen, { phase: 'waiting', message: '等待扫码…' })
            } else {
                // 未知状态当等待处理，避免误报失败
                if (this.loginState.phase !== 'waiting') this.applyState(gen, { phase: 'waiting', message: '等待扫码…' })
            }
            return
        }

        const confirmedJar = new Map(jar)
        if (!hasLoginState(confirmedJar) && res.redirectUrl) {
            try {
                const redirectCookies = await harvestLoginRedirect(res.redirectUrl, serializeCookies(confirmedJar))
                mergeSetCookies(confirmedJar, redirectCookies)
            } catch {
            }
        }
        if (gen !== this.generation) return
        this.scan = null
        this.mfa = null

        if (!hasLoginState(confirmedJar)) {
            this.applyState(gen, {
                phase: 'error',
                error: '登录已确认，但未拿到会话凭据（可能被风控拦截），请重试',
            })
            return
        }

        const cookie = serializeCookies(confirmedJar)
        let account: AccountInfo | null = null
        let uid = ''
        try {
            this.saveCredential({ cookie, uid: '' })
            account = await this.refreshAccount()
            uid = account?.uid ?? ''
            if (account) this.saveCredential({ cookie, uid })
        } catch (err) {
            this.ctx.logger.warn(`读取汽水账号资料失败：${errorText(err)}`)
        }
        if (!this.getCredential()) {
            this.applyState(gen, { phase: 'error', error: '登录状态校验失败，请重试' })
            return
        }
        this.ctx.logger.info(`汽水登录成功，uid=${uid || '(未知)'}`)

        this.setState({
            phase: 'success',
            message: '登录成功',
            qrImage: undefined,
            uid,
            verifyMobile: undefined,
            verifyCodeSent: undefined,
        })
        const push: AccountPush = { account, uid, accountError: account ? '' : '已登录，但账号资料读取失败' }
        this.ctx.view.send(VIEW_ACTIONS.accountUpdated, push)
    }

    private requireMfa(): { scan: NonNullable<Session['scan']>; mfa: QrMfaInfo } {
        if (this.loginState.phase !== 'verify' || !this.scan || !this.mfa) {
            throw new Error('当前没有待完成的短信验证，请重新扫码')
        }
        return { scan: this.scan, mfa: this.mfa }
    }

    private mergeMfaCookies(jar: Map<string, string>, setCookies: string[]): void {
        const current = this.scan
        if (!current || setCookies.length === 0) return
        mergeSetCookies(jar, setCookies)
        current.cookie = serializeCookies(jar)
    }

    async requestVerifyCode(): Promise<{ mobile: string; retryTime: number }> {
        const { scan, mfa } = this.requireMfa()
        const res = await sendVerifyCode(scan.attempt, scan.cookie, mfa, randomTraceId())
        const jar = new Map<string, string>()
        mergeCookieString(jar, scan.cookie)
        this.mergeMfaCookies(jar, res.setCookies)
        if (!res.ok) {
            this.ctx.logger.warn(
                `汽水短信验证码发送失败：errorCode=${res.errorCode} desc=${res.description || res.message || '(空)'}`,
            )
            throw new Error(res.description || res.message || '短信验证码发送失败')
        }
        const mobile = res.mobile || mfa.mobile
        if (mobile) this.mfa = { ...mfa, mobile }
        this.setState({
            phase: 'verify',
            verifyMobile: mobile || undefined,
            verifyCodeSent: true,
            message: mobile ? `验证码已发送至 ${mobile}` : '验证码已发送，请查收短信',
            error: undefined,
        })
        return { mobile, retryTime: res.retryTime }
    }

    async submitVerifyCode(code: string): Promise<LoginState> {
        const { scan, mfa } = this.requireMfa()
        const digits = String(code ?? '').trim()
        if (!/^\d{4,8}$/.test(digits)) throw new Error('请输入短信验证码')
        const gen = this.generation

        // 只提交一次：服务端对同一验证码最多容忍 2 次错误（第 3 次直接 1203 锁死）
        const res = await validateVerifyCode(scan.attempt, scan.cookie, mfa, digits, randomTraceId())
        const jar = new Map<string, string>()
        mergeCookieString(jar, scan.cookie)
        this.mergeMfaCookies(jar, res.setCookies)
        if (!res.ok) {
            this.ctx.logger.warn(
                `汽水短信验证码校验失败：errorCode=${res.errorCode} desc=${res.description || res.message || '(空)'}`,
            )
            throw new Error(res.description || res.message || '验证码校验失败')
        }
        if (gen !== this.generation) return this.getLoginState()
        this.setState({ message: '验证码已通过，正在确认登录…' })

        // 校验通过后服务端记账：把返回的 ticket 作为 verify_ticket 连同原决策 verify 参数带回 check_qrconnect
        const verifiedParams: Record<string, string> = {
            ...mfa.verifyParams,
            std_verify_way: 'mobile_sms_verify',
            ...(res.ticket ? { verify_ticket: res.ticket } : {}),
        }
        const pollOnce = (verifyParams?: Record<string, string>): Promise<QrPollResult> =>
            checkLoginQr(scan.attempt, scan.token, scan.cookie, scan.isFrontier, randomTraceId(), verifyParams)
        let poll: QrPollResult
        try {
            poll = await pollOnce(verifiedParams)
        } catch (err) {
            throw new Error(`登录确认失败：${errorText(err)}`)
        }
        if (gen !== this.generation) return this.getLoginState()
        await this.handlePollResult(gen, poll)
        if (this.loginState.phase === 'verify' && this.scan) {
            try {
                const latest = this.mfa?.verifyParams ?? mfa.verifyParams
                const again = await pollOnce({ ...latest, std_verify_way: 'mobile_sms_verify' })
                if (gen !== this.generation) return this.getLoginState()
                await this.handlePollResult(gen, again)
            } catch (err) {
                this.ctx.logger.warn(`带 verify 参数重发 check_qrconnect 失败：${errorText(err)}`)
            }
        }
        // 若服务端没直接 confirmed（还要继续轮询），恢复自动轮询
        if (!this.disposed && this.scan && POLLING_PHASES.includes(this.loginState.phase)) {
            this.pollStartedAt = Date.now()
            void this.runPollLoop(gen)
        }
        return this.getLoginState()
    }

    private recordFailure(gen: number, message: string): void {
        this.failures++
        if (this.failures >= MAX_FAILURES) {
            this.applyState(gen, { phase: 'error', error: `登录状态查询失败：${message}` })
        } else {
            this.applyState(gen, { message: `重试中…（第 ${this.failures} 次）` })
        }
    }

    cancelLogin(): LoginState {
        this.scan = null
        this.generation++
        this.mfa = null
        if (['waiting', 'scanned', 'verify', 'expired', 'rejected'].includes(this.loginState.phase)) {
            this.setState({ phase: 'idle', qrImage: undefined, message: undefined, verifyMobile: undefined, verifyCodeSent: undefined })
        }
        return this.getLoginState()
    }

    async logout(): Promise<LoginState> {
        this.cancelLogin()
        this.clearCredential()
        this.setState({
            phase: 'idle',
            qrImage: undefined,
            message: '已退出登录',
            uid: undefined,
            error: undefined,
            verifyMobile: undefined,
            verifyCodeSent: undefined,
        })
        this.ctx.logger.info('已退出汽水登录')
        return this.getLoginState()
    }

    /** 插件激活时的会话入口：拉一次 /luna/pc/me 校验登录态并接收滚动续期的 Set-Cookie；失败回退缓存 */
    async startSession(): Promise<void> {
        if (!this.isLogin()) {
            this.ctx.logger.info('当前未登录')
            return
        }
        let account: AccountInfo | null = this.getCachedAccount()
        try {
            account = await this.refreshAccount()
            if (!account) {
                this.ctx.logger.info('汽水登录态已失效，已清除本地凭据')
                return
            }
        } catch {
        }
        this.ctx.logger.info(`已登录 uid=${this.getCredential()?.uid || '(未知)'} 昵称=${account?.nickname || '(未知)'}`)
    }

    dispose(): void {
        this.disposed = true
        this.generation++
        this.scan = null
        this.mfa = null
    }
}
