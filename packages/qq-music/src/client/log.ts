/**
 * 日志出口
 * ------------------------------------------------------------------
 * 统一前缀与级别：console.log / warn 会被宿主转发到用户可见的控制台，
 * 只放用户看得懂的结果；链路明细一律走 console.debug（只写日志文件）。
 */

const TAG = '[qq]'

export function logInfo(message: string): void {
    console.log(`${TAG} ${message}`)
}

export function logWarn(message: string): void {
    console.warn(`${TAG} ${message}`)
}

export function logDebug(message: string): void {
    console.debug(`${TAG} ${message}`)
}

export function errorText(err: unknown): string {
    return String((err as { message?: string })?.message ?? err)
}

/** 账号 ID 脱敏：保留首尾各 3 位 */
export function maskId(id: string | number): string {
    const text = String(id ?? '')
    if (!text) return '(未知)'
    if (text.length <= 6) return '****'
    return `${text.slice(0, 3)}***${text.slice(-3)}`
}

/** 本地时间（日志里用本地时区，避免 UTC 读起来像是算错了） */
export function formatTime(ts: number): string {
    const d = new Date(ts)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
