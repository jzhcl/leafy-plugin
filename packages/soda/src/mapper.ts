
import { resolveImage } from './utils/image.ts'

export const PLUGIN_ID = 'soda-music'

export interface SodaPluginMeta {
    trackId: string
}

interface NormalizedBitRate {
    br: number
    bytes: number
    quality: string
}

interface NormalizedTrack {
    id: string
    name: string
    albumId?: string
    albumName: string
    albumCover?: unknown
    releaseDate?: string
    artists: { id?: string; name: string; avatar?: unknown }[]
    /** 原曲时长（毫秒，源站单位）；toSong 输出 Song.duration 时再换算成秒 */
    duration: number
    explicit: boolean
    paidOnly: boolean
    isOriginal: boolean
    instrumental: boolean
    bitRates: NormalizedBitRate[]
    langCodes: string[]
    tags: any[]
    alias?: string
    preview?: { startMs: number; durationMs: number }
}

function str(value: unknown): string {
    if (typeof value === 'string') return value
    if (value === undefined || value === null) return ''
    return String(value)
}

function num(value: unknown): number {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

function trimmed(value: unknown): string {
    return str(value).trim()
}


const VERSION_RULES: [RegExp, VersionKind][] = [
    [/dj/i, 'dj'],
    [/live|现场|演唱会/i, 'live'],
    [/remix|混音/i, 'remix'],
    [/acoustic|不插电/i, 'acoustic'],
    [/cover|翻唱/i, 'cover'],
    [/串烧|medley/i, 'medley'],
    [/clean|净化/i, 'clean'],
    [/伴奏|纯音乐|钢琴版|鋼琴版|piano|off\s*vocal|instrumental/i, 'instrumental'],
    [/剪辑|短版|\bedit\b/i, 'edit'],
]

const EXPLICIT_RE = /(?:^|[\s(（\[【])explicit(?:[\s)）\]】]|$)/i

function extractBracketTags(name: string): string[] {
    const tags: string[] = []
    for (const m of name.matchAll(/[（(\[【]([^（()）\[\]【】]+)[）)\]】]/g)) {
        const tag = m[1].trim()
        if (tag && !tags.includes(tag)) tags.push(tag)
    }
    return tags
}

function readVersion(name: string, instrumentalHint: boolean): { version?: leafy.SongMeta['version']; explicit?: boolean } {
    const tags = extractBracketTags(name)
    let explicit = false
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) explicit = true
    }
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) continue
        const rule = VERSION_RULES.find(([re]) => re.test(tag))
        if (rule) return { version: { kind: rule[1], label: tag }, ...(explicit ? { explicit: true } : {}) }
    }
    if (instrumentalHint) return { version: { kind: 'instrumental' }, ...(explicit ? { explicit: true } : {}) }
    return explicit ? { explicit: true } : {}
}


const LANGUAGE_LABELS: Record<string, string> = {
    ZH: '国语',
    CMN: '国语',
    YUE: '粤语',
    EN: '英语',
    JA: '日语',
    JP: '日语',
    KO: '韩语',
    KR: '韩语',
    FR: '法语',
    DE: '德语',
    ES: '西班牙语',
    RU: '俄语',
    IT: '意大利语',
    PT: '葡萄牙语',
    TH: '泰语',
    VI: '越南语',
    ID: '印尼语',
}

function readLanguage(codes: unknown): string | undefined {
    if (!Array.isArray(codes)) return undefined
    for (const code of codes) {
        const label = LANGUAGE_LABELS[trimmed(code).toUpperCase()]
        if (label) return label
    }
    return undefined
}

function readGenre(tags: unknown): string | undefined {
    if (!Array.isArray(tags)) return undefined
    for (const tag of tags) {
        if (!tag || typeof tag !== 'object') continue
        const t = tag as any
        const genre = trimmed(t?.second_level_tag?.tag_name) || trimmed(t?.first_level_tag?.tag_name)
        if (genre) return genre
    }
    return undefined
}


function releaseDateFromEpoch(seconds: number): string | undefined {
    if (!(seconds > 0)) return undefined
    try {
        return new Date(seconds * 1000).toISOString().slice(0, 10)
    } catch {
        return undefined
    }
}

function readBitRates(raw: any): NormalizedBitRate[] {
    const source =
        raw?.player_info?.full?.bit_rates ??
        raw?.bit_rates ??
        raw?.player_info?.bit_rates ??
        []
    if (!Array.isArray(source)) return []
    const out: NormalizedBitRate[] = []
    for (const item of source) {
        if (!item || typeof item !== 'object') continue
        const bytes = num(item.size ?? item.bytes)
        const br = num(item.br ?? item.bitrate)
        const quality = trimmed(item.quality).toLowerCase()
        if (bytes > 0 || br > 0) out.push({ br, bytes, quality })
    }
    return out
}

function normalizePlainTrack(raw: any): NormalizedTrack | null {
    const id = trimmed(raw?.id)
    if (!id) return null
    const name = trimmed(raw?.name)
    if (!name) return null

    const album = raw.album && typeof raw.album === 'object' ? raw.album : {}
    const label = raw.label_info && typeof raw.label_info === 'object' ? raw.label_info : {}
    const artists: NormalizedTrack['artists'] = []
    if (Array.isArray(raw.artists)) {
        for (const a of raw.artists) {
            const artistName = trimmed(a?.name)
            if (!artistName) continue
            const artistId = trimmed(a?.id)
            artists.push({
                ...(artistId ? { id: artistId } : {}),
                name: artistName,
                ...(a?.url_avatar ? { avatar: a.url_avatar } : a?.avatar_url ? { avatar: a.avatar_url } : {}),
            })
        }
    }

    const prev = raw.preview && typeof raw.preview === 'object' ? raw.preview : null
    const preview =
        prev && num(prev.duration) > 0
            ? { startMs: num(prev.start), durationMs: num(prev.duration) }
            : undefined

    return {
        id,
        name,
        ...(trimmed(album.id) ? { albumId: trimmed(album.id) } : {}),
        albumName: trimmed(album.name),
        ...(album.url_cover ? { albumCover: album.url_cover } : {}),
        ...(releaseDateFromEpoch(num(album.release_date)) ? { releaseDate: releaseDateFromEpoch(num(album.release_date)) } : {}),
        artists,
        duration: num(raw.duration),
        explicit: raw.explicit === true,
        paidOnly: label.only_vip_playable === true,
        isOriginal: label.is_original === true,
        instrumental: label.instrumental === true || num(raw.vocal) === 2,
        bitRates: readBitRates(raw),
        langCodes: Array.isArray(raw.lang_codes) ? raw.lang_codes.map((c: unknown) => str(c)) : [],
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        ...(preview ? { preview } : {}),
    }
}

function normalizeCarTrack(raw: any): NormalizedTrack | null {
    const base = raw.base_info && typeof raw.base_info === 'object' ? raw.base_info : {}
    if (!trimmed(base.id) || !trimmed(base.name)) return null
    const related = raw.related_info && typeof raw.related_info === 'object' ? raw.related_info : {}
    const display = raw.display_info && typeof raw.display_info === 'object' ? raw.display_info : {}
    const commerce = raw.commerce_info && typeof raw.commerce_info === 'object' ? raw.commerce_info : {}
    const label = display.label_info && typeof display.label_info === 'object' ? display.label_info : {}

    const albumLink = related.album_link && typeof related.album_link === 'object' ? related.album_link : {}
    const artists: NormalizedTrack['artists'] = []
    if (Array.isArray(related.artist_links)) {
        for (const a of related.artist_links) {
            const artistName = trimmed(a?.name) || trimmed(a?.simple_display_name)
            if (!artistName) continue
            const artistId = trimmed(a?.id)
            artists.push({
                ...(artistId ? { id: artistId } : {}),
                name: artistName,
                ...(a?.url_avatar ? { avatar: a.url_avatar } : {}),
            })
        }
    }

    const condition = trimmed(commerce.playable_condition)
    const iconType = trimmed(commerce.icon_info?.type).toLowerCase()
    const paidOnly = /membership|svip|vip/i.test(condition) || /vip/i.test(iconType)

    const prevDur = raw.player_info?.preview?.duration
    const preview =
        prevDur && num(prevDur.duration_ms) > 0
            ? { startMs: num(prevDur.start_ms), durationMs: num(prevDur.duration_ms) }
            : undefined

    const subName = trimmed(base.sub_name)

    return {
        id: trimmed(base.id),
        name: trimmed(base.name),
        ...(trimmed(albumLink.id) ? { albumId: trimmed(albumLink.id) } : {}),
        albumName: trimmed(albumLink.name),
        ...(display.cover_url ? { albumCover: display.cover_url } : {}),
        ...(releaseDateFromEpoch(num(albumLink.release_date))
            ? { releaseDate: releaseDateFromEpoch(num(albumLink.release_date)) }
            : {}),
        artists,
        duration: num(base.duration_ms),
        explicit: base.explicit === true,
        paidOnly,
        isOriginal: label.is_original === true,
        instrumental: label.instrumental === true,
        bitRates: readBitRates(raw),
        langCodes: [],
        tags: Array.isArray(label.tags) ? label.tags : [],
        ...(subName ? { alias: subName } : {}),
        ...(preview ? { preview } : {}),
    }
}

function normalize(raw: any): NormalizedTrack | null {
    if (!raw || typeof raw !== 'object') return null
    if (raw.base_info || raw.player_info || raw.related_info) return normalizeCarTrack(raw)
    return normalizePlainTrack(raw)
}


function mapQualityInfo(bitRates: NormalizedBitRate[]): QualityInfo[] {
    const best = (qualities: string[]): NormalizedBitRate | undefined =>
        bitRates
            .filter((b) => b.bytes > 0 && qualities.includes(b.quality))
            .sort((a, b) => b.bytes - a.bytes)[0]

    const out: QualityInfo[] = []
    const standard = best(['higher', 'medium'])
    if (standard) {
        out.push({ type: 'Standard', bytes: standard.bytes, ...(standard.br > 0 ? { br: standard.br } : {}) })
    }
    const hq = best(['highest'])
    if (hq) out.push({ type: 'HQ', bytes: hq.bytes, ...(hq.br > 0 ? { br: hq.br } : {}) })
    const sq = best(['lossless', 'flac'])
    if (sq) out.push({ type: 'SQ', bytes: sq.bytes, ...(sq.br > 0 ? { br: sq.br } : {}) })
    return out
}


export function toSong(raw: any): leafy.Plugin.Song | null {
    const n = normalize(raw)
    if (!n) return null

    const { version, explicit } = readVersion(n.name, n.instrumental)
    const language = readLanguage(n.langCodes)
    const genre = readGenre(n.tags)
    const qualityInfo = mapQualityInfo(n.bitRates)

    const trial =
        n.paidOnly && n.preview && n.preview.startMs >= 0 && n.preview.durationMs > 0
            ? { startMs: Math.round(n.preview.startMs), endMs: Math.round(n.preview.startMs + n.preview.durationMs) }
            : undefined

    const meta: leafy.SongMeta = {
        ...(n.artists.length
            ? { singers: n.artists.map((a) => ({ ...(a.id ? { id: a.id } : {}), name: a.name })) }
            : {}),
        ...(n.albumId ? { albumId: n.albumId } : {}),
        ...(version ? { version } : {}),
        ...(explicit || n.explicit ? { explicit: true } : {}),
        ...(n.releaseDate ? { releaseDate: n.releaseDate } : {}),
        ...(language ? { language } : {}),
        ...(genre ? { genre } : {}),
        ...(n.alias ? { alias: [n.alias] } : {}),
        ...(n.paidOnly ? { access: { paidOnly: true, ...(trial ? { trial } : {}) } } : {}),
        ...(n.isOriginal ? { originalArtist: true } : {}),
        qualityInfo,
        plugin: { [PLUGIN_ID]: { trackId: n.id } satisfies SodaPluginMeta },
    }

    const pic = resolveImage(n.albumCover, 400)
    return {
        pluginSongId: n.id,
        name: n.name,
        album: n.albumName,
        singer: n.artists.map((a) => a.name).join(' & '),
        // 宿主 Plugin.Song.duration 单位是秒；源站（标准 track / 车机 base_info）都是毫秒
        duration: Math.max(0, Math.round(n.duration / 1000)),
        ...(pic ? { pic } : {}),
        meta,
    }
}

export function rawTrackFromFeedItem(item: any): any | null {
    const track = item?.entity?.track_wrapper?.track ?? item?.entity?.track ?? item?.track ?? null
    return track && typeof track === 'object' ? track : null
}

export function readTrackId(input: unknown): string {
    if (!input || typeof input !== 'object') return ''
    const song = input as { pluginSongId?: unknown; meta?: unknown }
    const plugin = (song.meta as { plugin?: Record<string, unknown> } | undefined)?.plugin?.[PLUGIN_ID]
    const fromMeta = plugin && typeof plugin === 'object' ? trimmed((plugin as SodaPluginMeta).trackId) : ''
    const candidate = fromMeta || trimmed(song.pluginSongId)
    return /^\d+$/.test(candidate) ? candidate : ''
}
