/**
 * 统一 HTTP 小工具：只用 Node 内置 fetch / URLSearchParams，零运行时依赖。
 */

import { BROWSER_UA } from './probe.ts'

/** 单次接口请求超时（毫秒）；与总预算取小 */
export const REQUEST_TIMEOUT_MS = 4000

export function requestSignal(ctx: { deadline: number; signal: AbortSignal }, timeoutMs = REQUEST_TIMEOUT_MS): AbortSignal {
    const left = Math.max(1, ctx.deadline - Date.now())
    return AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(timeoutMs, left))])
}

export interface RequestOptions {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    form?: Record<string, string>
    signal: AbortSignal
}

export async function requestText(url: string, opts: RequestOptions): Promise<string> {
    const headers: Record<string, string> = { 'User-Agent': BROWSER_UA, ...(opts.headers ?? {}) }
    let body: string | undefined
    if (opts.form) {
        body = new URLSearchParams(opts.form).toString()
        headers['Content-Type'] ??= 'application/x-www-form-urlencoded'
    }
    const res = await fetch(url, {
        method: opts.method ?? (body !== undefined ? 'POST' : 'GET'),
        headers,
        body,
        redirect: 'follow',
        signal: opts.signal,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return text
}

/** 发请求并解析 JSON（第三方接口偶尔返回 HTML / 空串，JSON.parse 抛错同样由上层兜成 null） */
export async function requestJson<T = any>(url: string, opts: RequestOptions): Promise<T> {
    return JSON.parse(await requestText(url, opts)) as T
}
