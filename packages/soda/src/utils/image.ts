
export function resolveImage(value: unknown, size = 400): string | undefined {
    if (typeof value === 'string') {
        const text = value.trim()
        if (!/^https?:\/\//i.test(text)) return undefined
        return text.replace(/^http:\/\//i, 'https://')
    }
    if (!value || typeof value !== 'object') return undefined
    const img = value as Record<string, unknown>
    const uri = typeof img.uri === 'string' ? img.uri.trim() : ''
    const urls = Array.isArray(img.urls)
        ? img.urls.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
        : []

    if (urls.length > 0 && (img.need_complete_url === true || /[?]/.test(urls[0]) || (uri && urls[0].includes(uri)))) {
        return urls[0].replace(/^http:\/\//i, 'https://')
    }
    if (urls.length > 0 && uri) {
        const base = urls[0].endsWith('/') ? urls[0] : `${urls[0]}/`
        let url = `${base}${uri.replace(/^\/+/, '')}`
        if (!url.includes('~')) {
            const prefix = typeof img.template_prefix === 'string' ? img.template_prefix.trim() : ''
            url += prefix ? `~${prefix}-resize:${size}:${size}.png` : `~c5_${size}x${size}.jpg`
        }
        return url.replace(/^http:\/\//i, 'https://')
    }
    if (urls.length > 0) return urls[0].replace(/^http:\/\//i, 'https://')
    return undefined
}
