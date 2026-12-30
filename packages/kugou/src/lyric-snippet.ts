
function longestCommonSubstring(a: string, b: string): number {
    if (!a || !b) return 0
    const A = Array.from(a)
    const B = Array.from(b)
    let best = 0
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
    const dp: number[][] = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0))
    for (let i = 1; i <= A.length; i++) {
        for (let j = 1; j <= B.length; j++) {
            dp[i][j] =
                A[i - 1].toLowerCase() === B[j - 1].toLowerCase()
                    ? dp[i - 1][j - 1] + 1
                    : Math.max(dp[i - 1][j], dp[i][j - 1])
        }
    }
    let i = A.length
    let j = B.length
    while (i > 0 && j > 0) {
        if (A[i - 1].toLowerCase() === B[j - 1].toLowerCase()) {
            flags[i - 1] = true
            i--
            j--
        } else if (dp[i - 1][j] >= dp[i][j - 1]) i--
        else j--
    }
    return flags
}

function wrapFlags(line: string, flags: boolean[]): string {
    const chars = Array.from(line)
    let out = ''
    let open = false
    for (let i = 0; i < chars.length; i++) {
        if (flags[i] && !open) {
            out += '<b>'
            open = true
        } else if (!flags[i] && open) {
            out += '</b>'
            open = false
        }
        out += chars[i]
    }
    if (open) out += '</b>'
    return out
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function highlightLine(line: string, keyword: string): string {
    const kw = keyword.trim()
    if (!kw) return line
    const re = new RegExp(escapeRegExp(kw), 'gi')
    if (re.test(line)) return line.replace(re, (m) => `<b>${m}</b>`)
    // 错字查询：至少对上一半再标，否则宁可不标
    const matched = longestCommonSubstring(kw.toLowerCase(), line.toLowerCase())
    if (matched < Math.ceil(Array.from(kw).length * 0.5)) return line
    return wrapFlags(line, matchedFlags(line, kw))
}

export function buildLyricSnippet(lyricText: unknown, keyword: string): string[] | undefined {
    if (typeof lyricText !== 'string') return undefined
    const lines = lyricText
        .split(/\r?\n|\s{2,}/)
        .map((s) => s.trim())
        .filter(Boolean)
    if (!lines.length) return undefined
    return lines.slice(0, 3).map((line) => highlightLine(line, keyword))
}
