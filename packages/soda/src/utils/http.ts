
class SodaHttpError extends Error {
    status?: number
    constructor(message: string, status?: number) {
        super(message)
        this.name = 'SodaHttpError'
        if (status !== undefined) this.status = status
    }
}

interface JsonRequestOptions {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    /** query 参数；undefined / 空串会被丢弃 */
    query?: Record<string, string | number | undefined>
    body?: unknown
    timeoutMs?: number
}

/** 发 JSON 请求；非 2xx、空响应、非 JSON 都抛错（调用方转成契约的 NetworkError） */
export async function requestJson<T = any>(url: string, options: JsonRequestOptions = {}): Promise<T> {
    const target = new URL(url)
    if (options.query) {
        for (const [key, value] of Object.entries(options.query)) {
            if (value === undefined || value === '') continue
            target.searchParams.set(key, String(value))
        }
    }

    const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        ...(options.headers ?? {}),
    }
    let body: string | undefined
    if (options.body !== undefined) {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json; charset=utf-8'
        body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
    }

    let response: Response
    try {
        response = await fetch(target, {
            method: options.method ?? (body === undefined ? 'GET' : 'POST'),
            headers,
            body,
            signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
        })
    } catch (err) {
        throw new SodaHttpError((err as Error)?.message || 'fetch failed')
    }

    const text = await response.text()
    if (!response.ok) throw new SodaHttpError(`HTTP ${response.status}`, response.status)
    if (!text.trim()) throw new SodaHttpError('empty response', response.status)
    try {
        return JSON.parse(text) as T
    } catch {
        throw new SodaHttpError('invalid json response', response.status)
    }
}

export interface FullRequestOptions {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    /** query 参数；undefined / 空串会被丢弃 */
    query?: Record<string, string | number | undefined>
    json?: unknown
    form?: Record<string, string>
    rawBody?: string
    redirect?: 'follow' | 'manual'
    timeoutMs?: number
}

export interface FullResponse<T = any> {
    status: number
    ok: boolean
    setCookies: string[]
    location: string
    json: T | null
    text: string
}

export async function requestFull<T = any>(url: string, options: FullRequestOptions = {}): Promise<FullResponse<T>> {
    const target = new URL(url)
    if (options.query) {
        for (const [key, value] of Object.entries(options.query)) {
            if (value === undefined || value === '') continue
            target.searchParams.set(key, String(value))
        }
    }
    const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        ...(options.headers ?? {}),
    }
    let body: string | undefined
    if (options.rawBody !== undefined) {
        body = options.rawBody
    } else if (options.form !== undefined) {
        headers['Content-Type'] = headers['Content-Type'] || 'application/x-www-form-urlencoded'
        body = new URLSearchParams(options.form).toString()
    } else if (options.json !== undefined) {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json; charset=utf-8'
        body = JSON.stringify(options.json)
    }

    let response: Response
    try {
        response = await fetch(target, {
            method: options.method ?? (body === undefined ? 'GET' : 'POST'),
            headers,
            body,
            redirect: options.redirect ?? 'follow',
            signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
        })
    } catch (err) {
        throw new SodaHttpError((err as Error)?.message || 'fetch failed')
    }

    const rawCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
    const setCookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : []
    const text = await response.text()
    let json: T | null = null
    try {
        json = text.trim() ? (JSON.parse(text) as T) : null
    } catch {
        json = null
    }
    return { status: response.status, ok: response.ok, setCookies, location: response.headers.get('location') ?? '', json, text }
}
