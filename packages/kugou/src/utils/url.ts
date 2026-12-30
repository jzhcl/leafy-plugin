
export function toHttpsUrl(url: unknown): string | undefined {
    const text = typeof url === 'string' ? url.trim() : ''
    if (!text) return undefined
    if (text.startsWith('//')) return `https:${text}`
    if (text.startsWith('http://')) return `https://${text.slice('http://'.length)}`
    return text
}

/** 模板图片地址 `{size}` → 指定尺寸（默认 400）；顺手升级 https */
export function resolveImage(url: unknown, size: number | string = 400): string | undefined {
    const text = toHttpsUrl(url)
    if (!text) return undefined
    return text.replace(/\{size\}/g, String(size))
}
