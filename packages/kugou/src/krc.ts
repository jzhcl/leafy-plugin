
export interface ParsedKrc {
    lyric: string
    klyric: KrcLine[]
}

const KRC_LINE = /^\[(\d+),(\d+)\](.*)$/
const META_LINE = /^\[(ti|ar|al|by|offset|re|ve|length|kana|language|hash|sign|qq|id):/i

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

export function parseKrc(plain: string): ParsedKrc {
    const text = String(plain ?? '')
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
            if (!/^\[language:/i.test(line)) meta.push(line)
            continue
        }
        const m = KRC_LINE.exec(line)
        if (!m) continue
        const start = Number(m[1])
        const duration = Number(m[2])
        const words = parseWords(start, m[3] ?? '')
        const lineText = words.map((w) => w.word).join('').trim()
        lrcLines.push(`${formatTimestamp(start)}${lineText}`)
        if (words.length > 0) klyric.push({ start, duration, words })
    }

    if (lrcLines.length === 0) return { lyric: '', klyric: [] }
    return { lyric: [...meta, ...lrcLines].join('\n'), klyric }
}
