
const plainText = (s: string): string => s.replace(/<\/?b>/gi, '')

/** 去掉空白与标点，只留可比对的正文（查询词里常带空格/引号） */
const normalize = (s: string): string =>
    s.replace(/[\s,.!?;:'"“”‘’、，。！？；：（）()《》【】…—\-~～]/g, '')

const META_LINE_RE = /[:：]/
const ROLE_PREFIX_RE = /^(?:[男女合伴][:：]\s*)/

function longestCommonSubstring(a: string, b: string): number {
    if (!a || !b) return 0
    const A = Array.from(a)
    const B = Array.from(b)
    let best = 0
    // 滚动一维 DP：prev[j] 表示「以 i-1、j-1 结尾」的公共子串长度
    let prev = new Array<number>(B.length + 1).fill(0)
    for (let i = 1; i <= A.length; i++) {
        const cur = new Array<number>(B.length + 1).fill(0)
        for (let j = 1; j <= B.length; j++) {
            if (A[i - 1] === B[j - 1]) {
                cur[j] = prev[j - 1] + 1
                if (cur[j] > best) best = cur[j]
            }
        }
        prev = cur
    }
    return best
}

function matchedFlags(line: string, keyword: string): boolean[] {
    const A = Array.from(line)
    const B = Array.from(keyword)
    const flags = new Array<boolean>(A.length).fill(false)
    if (!A.length || !B.length) return flags

    // dp[i][j] = A 前 i 个与 B 前 j 个的 LCS 长度
    const dp: number[][] = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0))
    for (let i = 1; i <= A.length; i++) {
        for (let j = 1; j <= B.length; j++) {
            dp[i][j] =
                A[i - 1] === B[j - 1]
                    ? dp[i - 1][j - 1] + 1
                    : Math.max(dp[i - 1][j], dp[i][j - 1])
        }
    }

    // 回溯标记命中位置
    let i = A.length
    let j = B.length
    while (i > 0 && j > 0) {
        if (A[i - 1] === B[j - 1]) {
            flags[i - 1] = true
            i--
            j--
        } else if (dp[i - 1][j] >= dp[i][j - 1]) i--
        else j--
    }
    return flags
}

function highlight(line: string, flags: boolean[]): string {
    const chars = Array.from(line)
    let out = ''
    let open = false
    for (let i = 0; i < chars.length; i++) {
        const hit = flags[i]
        if (hit && !open) {
            out += '<b>'
            open = true
        } else if (!hit && open) {
            out += '</b>'
            open = false
        }
        out += chars[i]
    }
    if (open) out += '</b>'
    return out
}

/**
 * 服务端摘要是否被裁（需要拉整首重建）。
 *
 * 判据：摘要纯文本与查询词的**最长公共子串**明显短于查询词本身。
 * 用最长公共子串而不是 LCS：后者允许跨行/跨句拼接，会把「没匹配上」误判成匹配。
 */
export function shouldComplete(keyword: string, snippet: string[] | undefined): boolean {
    const kw = normalize(keyword)
    if (!kw || !snippet?.length) return false
    const text = normalize(snippet.map(plainText).join(' '))
    if (!text) return true
    return longestCommonSubstring(kw, text) < Math.ceil(kw.length * 0.7)
}

/**
 * 从整首 LRC 里挑最匹配查询词的一行，返回带 `<b>` 的高亮文本。
 *
 * 返回 `undefined` 表示整首歌词里也找不到像样的匹配（错得太多），
 * 此时调用方保留服务端原摘要。
 */
export function matchLyricLine(keyword: string, lrcText: string): string | undefined {
    const kw = normalize(keyword)
    if (!kw || !lrcText) return undefined

    const lines = lrcText
        .split('\n')
        .map((l) => l.replace(/^\[[^\]]*\]/g, '').trim()) // 去时间戳
        .map((l) => l.replace(ROLE_PREFIX_RE, ''))
        .filter((l) => l && !META_LINE_RE.test(l) && Array.from(l).length <= 60)

    let best: { line: string; score: number } | undefined
    for (const line of lines) {
        const score = longestCommonSubstring(kw, normalize(line))
        if (!best || score > best.score) best = { line, score }
    }
    // 连查询词一半都对不上，就别硬凑了
    if (!best || best.score < Math.ceil(kw.length / 2)) return undefined

    return highlight(best.line, matchedFlags(best.line, kw))
}
