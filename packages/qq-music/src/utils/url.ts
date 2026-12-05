/**
 * URL 小工具
 */

/**
 * 统一收敛成 https。
 *
 * QQ 音乐的老字段（`picUrl` / `bigpicUrl` / 歌词封面）大量返回 `http://`，
 * 宿主渲染层直接用可能被当成混合内容拦掉，统一升级成 https（同一个 CDN 支持两者）。
 */
export function toHttpsUrl(url: unknown): string | undefined {
    const text = typeof url === 'string' ? url.trim() : ''
    if (!text) return undefined
    if (text.startsWith('//')) return `https:${text}`
    if (text.startsWith('http://')) return `https://${text.slice('http://'.length)}`
    return text
}
