/** leafy Quality → api-enhanced song_url_v1 的 level（源文件注释里的枚举）。 */
export const QUALITY_TO_LEVEL = {
    Standard: 'standard',
    HQ: 'exhigh',
    SQ: 'lossless',
    'Hi-Res': 'hires',
    Master: 'jymaster',
}

/**
 * cloudsearch 的歌曲没有 duration：时长在 dt（毫秒）、歌手在 ar、专辑/封面在 al。
 * 音质只按搜索结果里能证实的字段保守推断；Hi-Res / Master 无可靠依据，不虚标。
 */
export function toSong(raw = {}) {
    const album = raw.al ?? {}
    const singers = raw.ar ?? raw.artists ?? []
    const maxbr = Number(raw.privilege?.maxbr ?? 0)
    const supportQualities = [{ type: 'Standard' }]
    if (raw.h || maxbr >= 320000) supportQualities.push({ type: 'HQ' })
    if (raw.sq || maxbr >= 999000) supportQualities.push({ type: 'SQ' })

    return {
        id: String(raw.id ?? ''),
        name: String(raw.name ?? ''),
        album: {
            name: String(album.name ?? ''),
            ...(album.id != null ? { id: String(album.id) } : {}),
        },
        singer: singers.map((a) => ({
            name: String(a.name ?? ''),
            ...(a.id != null ? { id: String(a.id) } : {}),
        })),
        duration: Math.round(Number(raw.dt ?? 0) / 1000),
        ...(album.picUrl ? { pic: album.picUrl } : {}),
        supportQualities,
    }
}

/** lrc / tlyric / romalrc 是文本；klyric 原始 YRC 文本需解析成逐字数组，二期再返回。 */
export function toLyric(body = {}) {
    const lyric = body.lrc?.lyric
    if (!lyric) return { success: false }
    const out = { lyric }
    if (body.tlyric?.lyric) out.tlyric = body.tlyric.lyric
    if (body.romalrc?.lyric) out.rlyric = body.romalrc.lyric
    return out
}
