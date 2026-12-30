
import type { AudioFacts } from './quality.ts'

export const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'

const PROBE_BYTES = 2048
const SNIFF_BYTES = 64

export interface AudioProbe extends AudioFacts {
    ok: boolean
    status: number
    /** 文件总字节数（来自 Content-Range 或 200 的 Content-Length）；未知为 0 */
    bytes: number
}

export function normalizeMediaUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const value = raw.trim()
    if (!/^https?:\/\//i.test(value)) return null
    return value.replace(/^http:\/\//i, 'https://')
}

export function sniffAudioFormat(head: Uint8Array): AudioFacts['format'] {
    const ascii = (start: number, len: number): string => {
        if (head.length < start + len) return ''
        let out = ''
        for (let i = start; i < start + len; i++) out += String.fromCharCode(head[i])
        return out
    }
    if (ascii(0, 4) === 'fLaC') return 'flac'
    if (ascii(4, 4) === 'ftyp') return 'm4a'
    if (ascii(0, 4) === 'OggS') return 'ogg'
    if (ascii(0, 4) === 'RIFF') return 'wav'
    if (ascii(0, 3) === 'ID3') return 'mp3'
    // 裸 mp3 帧同步：前 11 位全 1
    if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'mp3'
    return 'unknown'
}

/** 完整体积：优先 Content-Range 的 `/total`；200 全量响应用 Content-Length */
export function totalBytesOf(status: number, contentRange: string | null, contentLength: string | null): number {
    const m = contentRange ? /\/(\d+)\s*$/.exec(contentRange) : null
    if (m) return Number(m[1])
    const len = Number(contentLength ?? 0)
    return Number.isFinite(len) && len > 0 && status === 200 ? len : 0
}

export async function probeAudio(url: string, durationSec: number, signal: AbortSignal): Promise<AudioProbe> {
    const failed = (status = 0): AudioProbe => ({ ok: false, status, format: 'unknown', kbps: 0, bytes: 0 })
    let res: Response
    try {
        res = await fetch(url, {
            headers: { Range: `bytes=0-${PROBE_BYTES - 1}`, 'User-Agent': BROWSER_UA, Accept: '*/*' },
            redirect: 'follow',
            signal,
        })
    } catch {
        return failed()
    }
    if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel().catch(() => {})
        return failed(res.status)
    }
    const ctype = (res.headers.get('content-type') ?? '').toLowerCase()
    // 第三方接口常把错误页以 200 + text/html 返回
    if (ctype.startsWith('text/') || ctype.includes('html') || ctype.includes('json')) {
        await res.body?.cancel().catch(() => {})
        return failed(res.status)
    }
    const bytes = totalBytesOf(res.status, res.headers.get('content-range'), res.headers.get('content-length'))
    const head = new Uint8Array(SNIFF_BYTES)
    let got = 0
    const reader = res.body?.getReader()
    if (reader) {
        try {
            while (got < SNIFF_BYTES) {
                const { done, value } = await reader.read()
                if (done) break
                if (!value?.length) continue
                const take = Math.min(value.length, SNIFF_BYTES - got)
                head.set(value.subarray(0, take), got)
                got += take
            }
        } catch {
            // 读头中途断流：按已读到的字节继续判
        } finally {
            await reader.cancel().catch(() => {})
        }
    }
    const format = sniffAudioFormat(head.subarray(0, got))
    if (format === 'unknown') return { ok: false, status: res.status, format, kbps: 0, bytes }
    const kbps = bytes > 0 && durationSec > 0 ? Math.round((bytes * 8) / durationSec / 1000) : 0
    return { ok: true, status: res.status, format, kbps, bytes }
}
