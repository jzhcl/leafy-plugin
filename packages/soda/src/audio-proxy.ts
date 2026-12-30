import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'

const ALLOWED_HOST_SUFFIXES = ['douyinvod.com', 'douyin.com']

const PATH_PREFIX = '/s/'

const UPSTREAM_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

const PASS_RESPONSE_HEADERS = [
    'content-type',
    'content-length',
    'content-range',
    'accept-ranges',
    'etag',
    'last-modified',
]

export interface AudioProxy {
    wrap(url: string): string
    close(): void
}

/** 是否允许代理：https + host 落在白名单后缀上 */
function isAllowed(raw: string): boolean {
    let u: URL
    try {
        u = new URL(raw)
    } catch {
        return false
    }
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

function wrapUrl(origin: string, url: string): string {
    if (!isAllowed(url)) return url
    return `${origin}${PATH_PREFIX}${Buffer.from(url, 'utf8').toString('base64url')}`
}

/** 只把 Range / If-Range 交给上游；不转发 Referer / Origin / Cookie */
function buildUpstreamHeaders(req: IncomingMessage): Record<string, string> {
    const headers: Record<string, string> = { 'User-Agent': UPSTREAM_UA, Accept: '*/*' }
    const range = req.headers.range
    if (typeof range === 'string' && range) headers.Range = range
    const ifRange = req.headers['if-range']
    if (typeof ifRange === 'string' && ifRange) headers['If-Range'] = ifRange
    return headers
}

function smallResponse(res: ServerResponse, status: number, text: string): void {
    if (res.headersSent) {
        res.end()
        return
    }
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    res.end(text)
}

function sniffContentType(chunk: Buffer, fallback: string): string {
    const magic = (start: number, end: number): string => chunk.subarray(start, end).toString('latin1')
    if (magic(0, 4) === 'fLaC') return 'audio/flac'
    if (magic(0, 4) === 'OggS') return 'audio/ogg'
    if (magic(0, 3) === 'ID3' || (chunk[0] === 0xff && (chunk[1]! & 0xe0) === 0xe0)) return 'audio/mpeg'
    if (magic(4, 8) === 'ftyp') return 'audio/mp4'
    return fallback
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
        if (!res.headersSent) res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
    }

    let pathname: string
    try {
        pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    } catch {
        smallResponse(res, 400, 'bad request')
        return
    }
    if (!pathname.startsWith(PATH_PREFIX)) {
        smallResponse(res, 404, 'not found')
        return
    }

    let target: string
    try {
        target = Buffer.from(pathname.slice(PATH_PREFIX.length), 'base64url').toString('utf8')
    } catch {
        smallResponse(res, 400, 'bad request')
        return
    }
    if (!isAllowed(target)) {
        smallResponse(res, 403, 'forbidden')
        return
    }

    const controller = new AbortController()
    // 客户端断开（切歌 / 拖动进度条）→ 中断上游流，避免占着 CDN 连接
    res.on('close', () => controller.abort())

    let upstream: Response
    try {
        upstream = await fetch(target, {
            method: method === 'HEAD' ? 'HEAD' : 'GET',
            headers: buildUpstreamHeaders(req),
            redirect: 'follow',
            signal: controller.signal,
        })
    } catch {
        if (!controller.signal.aborted) smallResponse(res, 502, 'upstream fetch failed')
        return
    }

    const headers: Record<string, string> = {}
    for (const name of PASS_RESPONSE_HEADERS) {
        const value = upstream.headers.get(name)
        if (value) headers[name] = value
    }

    if (method === 'HEAD' || !upstream.body) {
        res.writeHead(upstream.status, headers)
        res.end()
        return
    }

    const source = Readable.fromWeb(upstream.body as any)
    let headersSent = false
    try {
        for await (const raw of source) {
            const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array)
            if (!headersSent) {
                const upstreamType = (headers['content-type'] ?? '').toLowerCase()
                if (!upstreamType.startsWith('audio/')) {
                    headers['content-type'] = sniffContentType(chunk, headers['content-type'] ?? upstreamType)
                }
                res.writeHead(upstream.status, headers)
                headersSent = true
            }
            if (!res.write(chunk)) await once(res, 'drain')
        }
        if (!headersSent) res.writeHead(upstream.status, headers)
        res.end()
    } catch {
        /* 客户端断开或上游中断：连接已不可用，静默收尾 */
        if (!res.writableEnded) res.destroy()
    }
}

async function listen(server: Server): Promise<number> {
    await new Promise<void>((resolve, reject) => {
        const onError = (err: Error): void => reject(err)
        server.once('error', onError)
        server.listen(0, '127.0.0.1', () => {
            server.off('error', onError)
            resolve()
        })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('音频代理监听地址异常')
    return address.port
}

let pending: Promise<AudioProxy | null> | null = null
let active: AudioProxy | null = null

/** 懒启动单例；启动失败返回 null（调用方回退原 URL，不阻断取链） */
export function ensureAudioProxy(): Promise<AudioProxy | null> {
    if (active) return Promise.resolve(active)
    if (!pending) {
        pending = (async () => {
            const server = createServer((req, res) => {
                void handleRequest(req, res)
            })
            // 流式响应可能持续数分钟：关掉 Node 默认的请求/空闲超时
            server.requestTimeout = 0
            server.timeout = 0
            server.headersTimeout = 60_000
            server.keepAliveTimeout = 65_000
            try {
                const port = await listen(server)
                const origin = `http://127.0.0.1:${port}`
                const proxy: AudioProxy = {
                    wrap: (url) => wrapUrl(origin, url),
                    close: () => {
                        active = null
                        server.closeAllConnections?.()
                        server.close()
                    },
                }
                active = proxy
                return proxy
            } catch {
                server.close()
                return null
            } finally {
                pending = null
            }
        })()
    }
    return pending
}

export function closeAudioProxy(): void {
    active?.close()
}
