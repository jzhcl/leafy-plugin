/**
 * 登录会话（视图侧状态机）
 * ------------------------------------------------------------------
 * 职责：起二维码 → 轮询 → 成功落凭据 → 拉账号 → 推状态给视图。
 *
 * 凭据来自登录响应**体**（见 utils/credential.ts 的说明），不是 Cookie；
 * 续期走 `/login/refresh`（带 loginType），失败就清凭据让用户重扫。
 *
 * ⚠️ 状态推送会丢（视图未挂载时 lp.ui.send 直接丢弃），所以视图挂载后必须
 * 主动 `qq:getStatus` 拉一次快照 —— 两边都要有。
 */

import { resolveRequest } from '../modules/routes'
import type { AccountInfo } from '../modules/login/login_status'
import { cachedValue } from '../utils/cache'
import {
    clearLogin,
    getCredential,
    type Credential,
    isLogin,
    saveCredential,
    setDeviceGuid,
} from '../utils/credential'
import { ACTION_PREFIX, SETTINGS_VIEW_ID } from './constants'
import { formatTime, logDebug, logInfo, logWarn, maskId } from './log'

export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'success' | 'expired' | 'rejected' | 'error'
export type LoginType = 'qq' | 'wx'

export interface LoginState {
    phase: LoginPhase
    type: LoginType | ''
    /** QQ 二维码是 base64 png；微信给的是可直连的图片地址 */
    qrImage?: string
    qrUrl?: string
    message?: string
    error?: string
    /** 登录成功后带回的账号 id（账号资料拉取失败时界面用它兜底） */
    uin?: string
}

const POLL_INTERVAL = 2000
const POLL_TIMEOUT = 120_000

/** 终态：轮询循环看到这些状态就退出 */
const TERMINAL_PHASES: LoginPhase[] = ['success', 'error', 'expired', 'rejected', 'idle']

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const accountStore = cachedValue<AccountInfo>('qq_user_cache')

let state: LoginState = { phase: 'idle', type: '' }
let pollStartedAt = 0
let session: { type: LoginType; guid?: string; extra: Record<string, string> } | null = null
/** 连续换票失败计数：容忍两次网络抖动 */
let failures = 0
/**
 * 轮询代次。
 *
 * 踩过的坑：早期用 `setInterval` 2s 轮询，而一次换票是 4 个 HTTP 往返，很容易超过 2s，
 * 于是在飞请求会并发；后到的那个带着 801/802 回来，把已经成功的状态又盖回「待确认」。
 * 现在改成顺序循环（见 runPollLoop），天然不会并发；代次用于让 start/cancel 之后的
 * 迟到响应彻底失效。
 */
let generation = 0

function notify(): void {
    try {
        lp.ui.send(SETTINGS_VIEW_ID, `${ACTION_PREFIX}loginState`, { ...state })
    } catch {
        // 视图没挂载时 send 会静默丢；不影响会话本身
    }
}

function setState(next: Partial<LoginState>): void {
    const prevPhase = state.phase
    state = { ...state, ...next }
    if (state.phase !== prevPhase) {
        if (state.phase === 'error') logWarn(`登录失败：${state.error || state.message || '未知原因'}`)
        else if (state.phase === 'expired') logWarn(`登录失败：${state.message || '二维码已失效'}`)
        else if (state.phase === 'rejected') logWarn(`登录失败：${state.message || '已取消授权'}`)
    }
    notify()
}

export function getLoginState(): LoginState {
    return { ...state }
}

/** 缓存的账号（视图首屏先用它渲染，避免空白） */
export function getCachedAccount(): AccountInfo | null {
    return accountStore.get() || null
}

/** 拉一次账号信息；未登录返回 null */
export async function refreshAccount(): Promise<AccountInfo | null> {
    if (!isLogin()) {
        accountStore.clear()
        return null
    }
    const res = await resolveRequest('/login/status')
    if (res.status === 200 && res.body?.isLogin && res.body?.account) {
        accountStore.set(res.body.account as AccountInfo)
        return res.body.account as AccountInfo
    }
    return null
}

/**
 * 开始扫码登录。
 * @returns 首帧状态（含二维码），调用方直接渲染即可
 */
export async function startLogin(type: LoginType): Promise<LoginState> {
    cancelLogin()
    // 新一代会话：让上一轮所有在飞响应失效
    generation++
    logInfo(`开始登录（${type === 'wx' ? '微信扫码' : 'QQ 扫码'}）`)
    setState({ phase: 'waiting', type, qrImage: undefined, qrUrl: undefined, error: undefined, message: '正在生成二维码…' })

    const res = await resolveRequest(type === 'qq' ? '/login/qq/create' : '/login/wx/create')
    if (res.status !== 200 || res.body?.code !== 200) {
        setState({ phase: 'error', error: String(res.body?.msg || '获取二维码失败') })
        return getLoginState()
    }

    session = {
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
    pollStartedAt = Date.now()
    failures = 0

    setState({
        phase: 'waiting',
        qrImage: type === 'qq' ? String(res.body.qrimg || '') : undefined,
        qrUrl: type === 'wx' ? String(res.body.qrurl || '') : undefined,
        message: type === 'qq' ? '请用手机 QQ 扫码' : '请用微信扫一扫',
    })

    void runPollLoop(generation)

    return getLoginState()
}

/**
 * 轮询循环（顺序执行，不用 setInterval）。
 *
 * 两种二维码的行为完全不同，不能套同一个定时器：
 *   - QQ `ptqrlogin` 是**短请求**（立即返回 66/67/0），按 2s 间隔打即可；
 *   - 微信 `/l/qrconnect` 是**长轮询**：请求会挂起直到用户操作或 ~25s 超时。
 *     用 setInterval 会让请求叠加，用短超时会让正常等待被当成失败。
 *     所以这里拿到响应就立刻重发，超时按「暂无事件」处理（见 pollBody）。
 */
async function runPollLoop(gen: number): Promise<void> {
    while (gen === generation && session) {
        if (Date.now() - pollStartedAt > POLL_TIMEOUT) {
            setState({ phase: 'expired', message: '二维码已过期，请刷新' })
            return
        }

        const started = Date.now()
        await pollBody(gen)

        if (gen !== generation || !session) return
        if (TERMINAL_PHASES.includes(state.phase)) return

        const type = session.type
        if (type === 'qq') {
            const wait = POLL_INTERVAL - (Date.now() - started)
            if (wait > 0) await sleep(wait)
        } else {
            // 微信长轮询正常会挂十几秒；秒回说明服务端没在等（无事件/已扫待确认），
            // 这时补一个间隔再问，避免每 300ms 刷一次日志和接口。
            const elapsed = Date.now() - started
            await sleep(elapsed < 1200 ? 1500 : 200)
        }
    }
}

/** 状态只在同一代会话内生效：用户取消/重新生成后，旧响应直接丢弃 */
function applyState(gen: number, next: Partial<LoginState>): void {
    // 只看代次：终态分支会先清 session 再落状态（803 拒绝就是这种），
    // 之前这里多判了 !session，导致「已拒绝」被自己吞掉、页面永远停在待确认。
    if (gen !== generation) return
    setState(next)
}

async function pollBody(gen: number): Promise<void> {
    if (!session) return
    const extra = session.extra
    const query =
        session.type === 'qq'
            ? `qrsig=${encodeURIComponent(extra.qrsig)}&ptqrtoken=${encodeURIComponent(extra.ptqrtoken)}` +
              `&guid=${encodeURIComponent(session.guid || '')}` +
              `&cookies=${encodeURIComponent(extra.cookies || '')}`
            : `uuid=${encodeURIComponent(extra.uuid)}&guid=${encodeURIComponent(session.guid || '')}` +
              `&cookies=${encodeURIComponent(extra.cookies || '')}`

    const res = await resolveRequest(`${session.type === 'qq' ? '/login/qq/check' : '/login/wx/check'}?${query}`)
    if (gen !== generation) return

    // 微信长轮询超时（axios timeout → 502）代表「用户还没操作」，不是错误
    if (res.status === 502 && session.type === 'wx') {
        if (state.phase !== 'waiting') applyState(gen, { phase: 'waiting', message: '等待扫码…' })
        return
    }

    // 非 200 绝不静默：曾经因为这里 `return` 掉，换票失败会让页面永远停在「待确认」。
    if (res.status !== 200) {
        const step = String(res.body?.step || '')
        const msg = String(res.body?.msg || `登录换票失败（HTTP ${res.status}）`)

        // 换票链路自己报的错（带 step）重试也不会变，直接终止；
        // 只有网络层异常（502 无 step）才按抖动处理
        if (String(res.body?.step || '')) {
            applyState(gen, { phase: 'error', error: step ? `${msg}（${step}）` : msg })
            return
        }

        failures++
        // 网络抖动容忍两次，连续失败才终止会话
        if (failures >= 3) {
            applyState(gen, { phase: 'error', error: step ? `${msg}（${step}）` : msg })
        } else {
            applyState(gen, { message: `重试中：${msg}` })
        }
        return
    }
    failures = 0

    const code = Number(res.body?.code)
    logDebug(`扫码轮询：type=${session?.type || '?'} code=${code}`)

    if (code === 801) {
        if (state.phase !== 'waiting') applyState(gen, { phase: 'waiting', message: '等待扫码…' })
        return
    }
    if (code === 802) {
        applyState(gen, { phase: 'scanned', message: String(res.body?.msg || '已扫码，请在手机上确认') })
        return
    }
    if (code === 803) {
        session = null
        applyState(gen, { phase: 'rejected', type: '', message: '你已取消授权' })
        return
    }
    if (code === 800) {
        applyState(gen, { phase: 'expired', message: '二维码已失效，请刷新' })
        return
    }
    if (code !== 200) {
        const step = String(res.body?.step || '')
        const msg = String(res.body?.msg || `登录失败（${code}）`)
        applyState(gen, { phase: 'error', error: step ? `${msg}（${step}）` : msg })
        return
    }

    // ---- 成功：先停轮询并把 session 置空，防止任何在飞响应再改状态 ----
    const credential = res.body?.credential
    const guid = session.guid
    session = null

    // 凭据来自响应体（不是 Cookie）：musicid 是字符串，不会丢精度
    if (credential && typeof credential === 'object') {
        saveCredential(credential)
    }
    if (guid) setDeviceGuid(guid)
    accountStore.clear()

    const current = getCredential()
    logInfo(`登录成功，有效期至 ${expiryText(current)}`)
    scheduleCheck(delayUntilCheck(current))

    // 账号信息是「展示增强」：拉失败也不能把已登录状态退回扫码态
    const account = await refreshAccount()
    setState({
        phase: 'success',
        message: '登录成功',
        qrImage: undefined,
        qrUrl: undefined,
        uin: String(res.body?.uin || ''),
    })
    lp.ui.send(SETTINGS_VIEW_ID, `${ACTION_PREFIX}accountUpdated`, {
        account,
        uin: String(res.body?.uin || ''),
        accountError: account ? '' : '已登录，但账号资料读取失败',
    })
}

/** 取消扫码（关闭视图 / 点取消 / 重新生成时都会走到） */
export function cancelLogin(): void {
    session = null
    generation++
    if (state.phase === 'waiting' || state.phase === 'scanned') {
        setState({ phase: 'idle', type: '', qrImage: undefined, qrUrl: undefined, message: undefined })
    }
}

export async function logout(): Promise<void> {
    cancelLogin()
    clearLogin()
    accountStore.clear()
    clearRefreshTimer()
    setState({ phase: 'idle', type: '', qrImage: undefined, qrUrl: undefined, message: '已退出登录' })
    logInfo('退出登录')
}

/** 供调试/测试：当前是否登录 */
export function hasSession(): boolean {
    return isLogin()
}

/**
 * 启动时按需续期。
 *
 * 只在「有凭据且即将/已经过期」时打一次 `/login/refresh`；
 * 失败一律清凭据回到未登录 —— 让用户能重新扫码，而不是拿坏凭据把登录入口卡死。
 */
/** 巡检登录态的周期；真正的等待取 min(6h, 到期前 30 分钟) */
const CHECK_INTERVAL = 6 * 60 * 60 * 1000
/** 到期前多久开始续期 */
const REFRESH_MARGIN = 30 * 60 * 1000
/** 续期没成功但凭证还有效时的重试间隔 */
const RETRY_INTERVAL = 30 * 60 * 1000

let refreshTimer: ReturnType<typeof setTimeout> | null = null

/** 一句话描述登录态有效期（登录/续期后打日志用） */
function expiryText(cred: Credential): string {
    return cred.expiredAt ? formatTime(cred.expiredAt) : '未知'
}

function clearRefreshTimer(): void {
    if (refreshTimer) {
        clearTimeout(refreshTimer)
        refreshTimer = null
    }
}

/** 凭据确认失效：清本地并明确告知用户重新扫码 */
function dropSession(): void {
    clearLogin()
    accountStore.clear()
    logWarn('登录已失效，请重新扫码登录')
    lp.ui.message.warning('QQ 音乐登录已失效，请重新扫码登录')
}

/**
 * 下一次巡检的时间：
 *   已过期 / 已进入续期窗口 → 立刻
 *   其它 → min(6 小时, 到期前 30 分钟)
 *
 * ⚠️ 之前固定「剩余不足 24 小时就续期」是错的：QQ 扫码拿到的 musickey 只有 2 小时寿命，
 * 于是每次启动都判定「即将过期」→ 续期失败（路径还走错了）→ 直接清登录，表现就是
 * 「登录完退出程序，再打开就掉登录」。
 */
function delayUntilCheck(cred: Credential): number {
    if (!cred.expiredAt) return CHECK_INTERVAL
    const remaining = cred.expiredAt - Date.now()
    if (remaining <= REFRESH_MARGIN) return 0
    return Math.min(CHECK_INTERVAL, remaining - REFRESH_MARGIN)
}

function scheduleCheck(delay: number): void {
    clearRefreshTimer()
    refreshTimer = setTimeout(() => {
        void runCheck()
    }, delay)
    logInfo(`下次刷新登录态：${formatTime(Date.now() + delay)}`)
}

/** 打一次续期接口并落库；返回是否拿到新凭据 */
async function refreshCredential(): Promise<boolean> {
    const res = await resolveRequest('/login/refresh')
    if (res.status === 200 && res.body?.credential) {
        saveCredential(res.body.credential)
        accountStore.clear()
        logInfo(`登录态刷新成功，有效期至 ${expiryText(getCredential())}`)
        return true
    }
    logDebug(`续期未成功：${res.body?.msg || `HTTP ${res.status}`}`)
    return false
}

/** 定时巡检：到了续期窗口就续，续不动再看凭证是否真的过期 */
async function runCheck(): Promise<void> {
    if (!isLogin()) return

    const cred = getCredential()
    const remaining = cred.expiredAt ? cred.expiredAt - Date.now() : Number.POSITIVE_INFINITY

    if (remaining > REFRESH_MARGIN) {
        // 凭证寿命被延长过（或到期时间未知）→ 继续等
        scheduleCheck(delayUntilCheck(cred))
        return
    }

    const ok = await refreshCredential()
    if (ok) {
        scheduleCheck(delayUntilCheck(getCredential()))
        return
    }

    // 续期失败不等于掉登录：只要凭证还没到期就留着，过一会儿再试
    const nowExpired = Boolean(cred.expiredAt) && Date.now() >= cred.expiredAt
    if (nowExpired) {
        dropSession()
        return
    }

    scheduleCheck(RETRY_INTERVAL)
}

/**
 * 插件激活时的会话入口：检查登录态 → 必要时续期 → 挂上巡检定时器。
 * 登录态只在激活时输出一次（进设置页不重复打）。
 */
export async function startSession(): Promise<void> {
    if (!isLogin()) {
        logInfo('当前未登录')
        return
    }

    const cred = getCredential()
    // 已经过期：先尝试续期，续不动就让用户重新扫码
    if (cred.expiredAt && Date.now() >= cred.expiredAt) {
        const ok = await refreshCredential()
        if (!ok) {
            dropSession()
            return
        }
    }

    // 昵称只用于日志与界面展示，缓存没有就补拉一次
    let account = getCachedAccount()
    if (!account) {
        try {
            account = await refreshAccount()
        } catch {
            // 拉取失败不影响登录态
        }
    }

    const current = getCredential()
    logInfo(
        `已登录 uid=${maskId(current.musicid)} 昵称=${account?.nickname || '(未知)'}，有效期至 ${expiryText(current)}`
    )
    scheduleCheck(delayUntilCheck(current))
}

/** 插件卸载时停掉巡检 */
export function stopSession(): void {
    clearRefreshTimer()
}
