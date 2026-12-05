/**
 * QRC → LRC + klyric
 * ------------------------------------------------------------------
 * QRC 明文长这样（实测 发如雪）：
 *   <QrcInfos><QrcHeadInfo …/><LyricInfo><Lyric_1 LyricType="1"
 *     LyricContent="[ti:发如雪]
 *                   [0,4410]发(0,294)如(294,294)雪(588,294) …
 *                   [4410,4410]词(4410,882)：(5292,882)方(6174,882)…
 *   "/></LyricInfo></QrcInfos>
 *
 * ⚠️ 逐字时间是**绝对时间**（毫秒），不是相对行首的偏移：
 *    第 2 行 `[4410,4410]词(4410,882)` —— 首个字的 start 等于行 start。
 *    （实测三首歌一致；按相对偏移解析会让每行越往后越偏，正是逐字错位的根因。）
 *    保险起见仍按行做一次判定：首字明显小于行首时退回「相对偏移」口径。
 *
 * 行首 `[起始ms,持续ms]`，之后每字 `字(起始ms,持续ms)`。
 * 输出：
 *   - `lyric`：标准 LRC（行级时间戳），宿主在没有逐字时也能滚动
 *   - `klyric`：`LP.KrcLine[]`，逐字高亮用
 *
 * 注意：不是所有歌都有 QRC —— 部分歌解出来是纯文本（无时间轴），此时 klyric 缺席。
 */

export interface KrcLine {
    start: number
    duration: number
    words: { start: number; duration: number; word: string }[]
}

export interface ParsedLyric {
    lyric: string
    klyric?: KrcLine[]
}

const META_LINE = /^\[(ti|ar|al|by|offset|re|ve|length|kana|language):/i
const QRC_LINE = /^\[(\d+),(\d+)\](.*)$/

function unescapeXml(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
        .replace(/&amp;/g, '&')
}

/**
 * 从 `<Lyric_1 … LyricContent="…"/>` 里取出属性值。
 * 用「首个 `LyricContent="` → 其后第一个 `"`」取，避免多段歌词时吞掉别的内容；
 * 内容里的换行是真实换行，不需要反转义。
 */
function extractLyricContent(plain: string): string | null {
    const key = 'LyricContent="'
    const start = plain.indexOf(key)
    if (start < 0) return null
    const from = start + key.length
    const end = plain.indexOf('"', from)
    if (end <= from) return null
    return unescapeXml(plain.slice(from, end))
}

/**
 * 去掉 `[kana:…]` 这类「读音注解」行。
 * 日语歌词的翻译响应里会夹一行 `[kana:1よね1づ…]`（注音），不是翻译内容，
 * 宿主按行渲染时会多出一行乱码。
 */
export function stripKanaLines(text: string): string {
    return String(text ?? '')
        .split('\n')
        .filter((line) => !/^\s*\[kana:/i.test(line))
        .join('\n')
}

function formatTimestamp(ms: number): string {
    const total = Math.max(Math.round(ms), 0)
    const minutes = Math.floor(total / 60000)
    const seconds = Math.floor((total % 60000) / 1000)
    const millis = total % 1000
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`
}

/**
 * 解析单行的 `字(时间,dur)` 序列。
 * @param lineStart 行起始时间（毫秒）
 */
function parseWords(lineStart: number, body: string): KrcLine['words'] {
    const raw: { start: number; duration: number; word: string }[] = []
    const re = /\((\d+),(-?\d+)\)/g
    let lastEnd = 0
    let m: RegExpExecArray | null

    while ((m = re.exec(body)) !== null) {
        const word = body.slice(lastEnd, m.index)
        lastEnd = m.index + m[0].length
        if (!word) continue
        raw.push({ start: Number(m[1]), duration: Number(m[2]), word })
    }
    if (raw.length === 0) return []

    // 口径判定：首字明显早于行首 ⇒ 这份数据是「相对行首偏移」，补上行首
    const looksRelative = raw[0].start + 200 < lineStart
    if (!looksRelative) return raw
    return raw.map((w) => ({ ...w, start: lineStart + w.start }))
}

/**
 * 把解密后的明文转成宿主要的结构。
 * 两种输入形态都接受（QRC XML / 纯文本），纯文本只填 lyric。
 */
export function parseLyricPlain(plain: string): ParsedLyric {
    // 个别响应会把换行转义成字面量 "\\n"，统一还原
    const text = String(plain ?? '')
        .replace(/\\r\\n/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\r\n/g, '\n')
    if (!text.trim()) return { lyric: '' }

    const content = extractLyricContent(text)
    // XML 壳但取不到正文（无歌词 / 属性为空）→ 语义上是「该曲无歌词」，不要回吐 XML
    if (content === null && /<LyricInfo|<QrcInfos|LyricContent=/.test(text)) return { lyric: '' }
    if (content !== null && !content.trim()) return { lyric: '' }

    // 没有 XML 包装时，明文本身可能就是歌词正文
    const body = content ?? text

    const meta: string[] = []
    const lrcLines: string[] = []
    const klyric: KrcLine[] = []

    for (const rawLine of body.split('\n')) {
        const line = rawLine.trim()
        if (!line) continue
        if (META_LINE.test(line)) {
            meta.push(line)
            continue
        }
        const m = QRC_LINE.exec(line)
        if (!m) continue

        const start = Number(m[1])
        const duration = Number(m[2])
        const words = parseWords(start, m[3] ?? '')
        const lineText = words
            .map((w) => w.word)
            .join('')
            .trim()

        lrcLines.push(`${formatTimestamp(start)}${lineText}`)
        if (words.length > 0) {
            klyric.push({ start, duration, words })
        }
    }

    // 没有任何时间轴 → 当作纯文本歌词返回（宿主显示静态文本）
    if (lrcLines.length === 0) {
        const plainText = body
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l && !META_LINE.test(l))
            .join('\n')
        return { lyric: plainText }
    }

    const lyric = [...meta, ...lrcLines].join('\n')
    return klyric.length > 0 ? { lyric, klyric } : { lyric }
}
