
export interface ParsedLyric {
    lyric: string
    klyric: KrcLine[]
}

const KRC_LINE = /^\[(\d+),(\d+)\](.*)$/
const META_LINE = /^\[(ti|ar|al|by|offset|re|ve|length|kana|language|hash|sign|qq|id):/i
const LRC_STAMP = /^(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/

function formatTimestamp(ms: number): string {
    const total = Math.max(Math.round(ms), 0)
    const minutes = Math.floor(total / 60000)
    const seconds = Math.floor((total % 60000) / 1000)
    const millis = total % 1000
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`
}

function parseWords(lineStart: number, body: string): KrcLine['words'] {
    const words: KrcLine['words'] = []
    const re = /<(\d+),(\d+)(?:,[^>]*)?>([^<]*)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(body)) !== null) {
        const offset = Number(m[1])
        const duration = Number(m[2])
        const word = m[3]
        if (!word) continue
        words.push({ start: lineStart + offset, duration, word })
    }
    return words
}

export function parseSodaLyric(content: string): ParsedLyric {
    const text = String(content ?? '')
        .replace(/\\u003C/gi, '<')
        .replace(/\\u003E/gi, '>')
        .replace(/\\r\\n/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\r\n/g, '\n')
    if (!text.trim()) return { lyric: '', klyric: [] }

    const meta: string[] = []
    const lrcLines: string[] = []
    const klyric: KrcLine[] = []

    for (const rawLine of text.split('\n')) {
        const line = rawLine.trim()
        if (!line) continue
        if (META_LINE.test(line)) {
            meta.push(line)
            continue
        }
        const timed = KRC_LINE.exec(line)
        if (timed) {
            const start = Number(timed[1])
            const duration = Number(timed[2])
            const body = timed[3] ?? ''
            let words = parseWords(start, body)
            const plainText = body.replace(/<[^>]*>/g, '').trim()
            if (words.length === 0 && plainText) {
                words = [{ start, duration, word: plainText }]
            }
            const lineText = (words.length ? words.map((w) => w.word).join('') : plainText).trim()
            if (lineText) lrcLines.push(`${formatTimestamp(start)}${lineText}`)
            if (words.length > 0) klyric.push({ start, duration, words })
            continue
        }
        // 行级 LRC 兜底（一条里可能挤多个时间戳）
        if (LRC_STAMP.test(line)) {
            const stamps = line.match(LRC_STAMP)![0]
            const body = line.slice(stamps.length).trim()
            if (!body) continue
            for (const m of stamps.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)) {
                const startMs =
                    (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number((m[3] ?? '').padEnd(3, '0').slice(0, 3))
                lrcLines.push(`${formatTimestamp(startMs)}${body}`)
            }
        }
    }

    if (lrcLines.length === 0) return { lyric: '', klyric: [] }
    return { lyric: [...meta, ...lrcLines].join('\n'), klyric }
}
