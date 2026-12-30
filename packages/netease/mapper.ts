export const QUALITY_TO_LEVEL: Record<string, string> = {
    Standard: 'standard',
    HQ: 'exhigh',
    SQ: 'lossless',
    'Hi-Res': 'jymaster',
}

export const LEVEL_TO_QUALITY: Record<string, Quality> = {
    standard: 'Standard',
    exhigh: 'HQ',
    lossless: 'SQ',
    hires: 'Hi-Res',
    jymaster: 'Hi-Res',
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

/** /lyric/new 的响应结构（只声明用到的四层） */
interface RawLyricBody {
    lrc?: { lyric?: string }
    tlyric?: { lyric?: string }
    romalrc?: { lyric?: string }
    yrc?: { lyric?: string }
}

/** yrc 行头 `[行起始毫秒,行持续毫秒]` */
const YRC_LINE = /^\[(\d+),(\d+)]/
/** yrc 字组 `(字起始毫秒,字持续毫秒,语言标记)`，其后的文本属于该字 */
const YRC_WORD = /\((\d+),(\d+),(\d+)\)/g

export function parseYrc(yrc: unknown): KrcLine[] {
    if (typeof yrc !== 'string' || !yrc) return []
    const lines: KrcLine[] = []
    for (const raw of yrc.split('\n')) {
        const line = raw.trim()
        const head = YRC_LINE.exec(line)
        if (!head) continue
        const rest = line.slice(head[0].length)
        const words: KrcLine['words'] = []
        let cursor = 0
        let prev: KrcLine['words'][number] | null = null
        for (const m of rest.matchAll(YRC_WORD)) {
            if (prev) prev.word = rest.slice(cursor, m.index)
            prev = { start: Number(m[1]), duration: Number(m[2]), word: '' }
            words.push(prev)
            cursor = (m.index ?? 0) + m[0].length
        }
        if (prev) prev.word = rest.slice(cursor)
        if (words.length > 0) lines.push({ start: Number(head[1]), duration: Number(head[2]), words })
    }
    return lines
}

/** /lyric/new 的 lrc/tlyric/romalrc 是文本；yrc 解析成逐字数组 klyric（无逐字时字段缺席）。无歌词返回空 lyric。 */
export function toLyric(body: RawLyricBody = {}): leafy.Plugin.SongLyric {
    const lyric = body.lrc?.lyric
    if (!lyric) return { lyric: '' }
    const out: leafy.Plugin.SongLyric = { lyric }
    if (body.tlyric?.lyric) out.tlyric = body.tlyric.lyric
    if (body.romalrc?.lyric) out.rlyric = body.romalrc.lyric
    const klyric = parseYrc(body.yrc?.lyric)
    if (klyric.length > 0) out.klyric = klyric
    return out
}
