
export function toHttpsUrl(url: unknown): string | undefined {
    const text = typeof url === 'string' ? url.trim() : ''
    if (!text) return undefined
    if (text.startsWith('//')) return `https:${text}`
    if (text.startsWith('http://')) return `https://${text.slice('http://'.length)}`
    return text
}
