/** leafy Quality → api-enhanced song_url_v1 的 level（源文件注释里的枚举）。 */
export const QUALITY_TO_LEVEL: Record<string, string> = {
    Standard: 'standard',
    HQ: 'exhigh',
    SQ: 'lossless',
    'Hi-Res': 'hires',
    Master: 'jymaster',
}

import { parseSongMeta, type RawMetaFields } from './meta.ts'

/** cloudsearch / song_detail 返回的原始歌曲字段（两者并集，只声明用到的部分） */
interface RawSong extends RawMetaFields {
    id?: number | string
    dt?: number
    artists?: RawMetaFields['ar']
    al?: { id?: number | string; name?: string; tns?: string[] | null; picUrl?: string } | null
    /**
     * 按歌词搜命中时返回 2~3 行摘要，带 `<b>` 高亮；普通关键词为 null。
     * 只在搜索期有效，宿主不落库。
     */
    lyrics?: string[] | null
}

interface RawAlbum {
    name?: string
    picUrl?: string
}

/**
 * 原始歌曲 → `leafy.Plugin.Song`。
 *
 * 字段归属（宿主按这些约定取用，改之前先看 `lp.d.ts`）：
 *  - 源站 songId 落 `pluginSongId`；库内 `id` 由宿主生成，插件不写；
 *  - `singer` 是纯字符串（`&` 连接），完整歌手列表在 `meta.singers`；
 *  - 宿主只从 `meta.qualityInfo` 派生音质标签，插件不自算 `supportQualities`。
 */
export function toSong(raw: RawSong = {}): leafy.Plugin.Song {
    const album: RawAlbum = raw.al ?? {}
    const parsed = parseSongMeta(raw)

    return {
        pluginSongId: String(raw.id ?? ''),
        name: parsed.name,
        album: String(album.name ?? ''),
        singer: parsed.singer,
        duration: Math.round(Number(raw.dt ?? 0) / 1000),
        ...(album.picUrl ? { pic: album.picUrl } : {}),
        meta: parsed.meta,
        // 歌词命中片段原样返回（含 <b>），由渲染层切段上屏；宿主在入库时剔除
        ...(Array.isArray(raw.lyrics) && raw.lyrics.length
            ? { lyricSnippet: raw.lyrics.map((s) => String(s)) }
            : {}),
        // pluginId 由宿主按来源回填，插件不写
    }
}

/**
 * 把 song_detail 的字段补到 cloudsearch 的结果上。
 *
 * 只取 detail 更准的那几个（`mainTitle` / `additionalTitle` / `hr` / `a`）；
 * `alia` 两边内容不同（详情给译名、搜索给「又名」），**合并去重**而不是覆盖。
 */
export function mergeDetail(search: RawSong, detail?: RawSong): RawSong {
    if (!detail) return search
    return {
        ...search,
        ...detail,
        alia: [...new Set([...(search.alia ?? []), ...(detail.alia ?? [])])],
    }
}

/** lyric 接口的原始结构（只声明用到的三层） */
interface RawLyricBody {
    lrc?: { lyric?: string }
    tlyric?: { lyric?: string }
    romalrc?: { lyric?: string }
}

/** lrc / tlyric / romalrc 是文本；klyric 原始 YRC 文本需解析成逐字数组，二期再返回。 */
export function toLyric(body: RawLyricBody = {}): leafy.Plugin.SongLyric | { success: false } {
    const lyric = body.lrc?.lyric
    if (!lyric) return { success: false }
    const out: leafy.Plugin.SongLyric = { lyric }
    if (body.tlyric?.lyric) out.tlyric = body.tlyric.lyric
    if (body.romalrc?.lyric) out.rlyric = body.romalrc.lyric
    return out
}
