
const BIG_INT_MIN_DIGITS = 16

export function parseJsonLossless<T = any>(text: string): T {
    if (typeof text !== 'string' || text.length === 0) return text as unknown as T

    let out = ''
    let inString = false
    let escaped = false
    let i = 0

    while (i < text.length) {
        const ch = text[i]

        if (inString) {
            out += ch
            if (escaped) escaped = false
            else if (ch === '\\') escaped = true
            else if (ch === '"') inString = false
            i++
            continue
        }

        if (ch === '"') {
            inString = true
            out += ch
            i++
            continue
        }

        // 数字字面量：可能是负号开头
        if (ch === '-' || (ch >= '0' && ch <= '9')) {
            let j = i
            if (text[j] === '-') j++
            const digitsStart = j
            while (j < text.length && text[j] >= '0' && text[j] <= '9') j++
            const digits = j - digitsStart
            // 小数 / 指数：不碰（精度语义由调用方自己负责）
            const next = text[j]
            const isPlainInt = next !== '.' && next !== 'e' && next !== 'E'

            if (isPlainInt && digits >= BIG_INT_MIN_DIGITS) {
                out += `"${text.slice(i, j)}"`
            } else {
                out += text.slice(i, j)
            }
            i = j
            continue
        }

        out += ch
        i++
    }

    try {
        return JSON.parse(out) as T
    } catch {
        // 兜底：按原样解析（宁可解析失败也别把整个响应吞掉）
        return JSON.parse(text) as T
    }
}
