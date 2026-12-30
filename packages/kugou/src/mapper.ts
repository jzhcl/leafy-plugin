
import { resolveImage } from './utils/url.ts'

export const PLUGIN_ID = 'kugou-music'

export interface KugouPluginMeta {
    hash: string
    mixSongId: string
    albumId: string
    audioId?: string
    privilege?: number
    payType?: number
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

function firstText(...values: unknown[]): string {
    for (const v of values) {
        const s = str(v).trim()
        if (s) return s
    }
    return ''
}

function firstPositive(...values: unknown[]): number {
    for (const v of values) {
        const n = num(v)
        if (n > 0) return n
    }
    return 0
}


const VERSION_RULES: [RegExp, VersionKind][] = [
    [/dj/i, 'dj'],
    [/live|现场|演唱会/i, 'live'],
    [/remix|混音/i, 'remix'],
    [/acoustic|不插电/i, 'acoustic'],
    [/cover|翻唱/i, 'cover'],
    [/串烧|medley/i, 'medley'],
    [/clean|净化/i, 'clean'],
    [/伴奏|纯音乐|off\s*vocal|instrumental/i, 'instrumental'],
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

function readVersion(name: string, suffix?: string): { version?: leafy.SongMeta['version']; explicit?: boolean } {
    const tags = extractBracketTags(name)
    const suffixText = str(suffix).trim()
    const suffixTag = suffixText.replace(/^[（(\[【]+/, '').replace(/[）)\]】]+$/, '').trim()
    if (suffixTag && !tags.includes(suffixTag)) tags.push(suffixTag)
    let explicit = false
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) explicit = true
    }
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) continue
        const rule = VERSION_RULES.find(([re]) => re.test(tag))
        if (rule) return { version: { kind: rule[1], label: tag }, ...(explicit ? { explicit: true } : {}) }
    }
    if (suffixTag) {
        return { version: { kind: 'unknown', label: suffixTag }, ...(explicit ? { explicit: true } : {}) }
    }
    return explicit ? { explicit: true } : {}
}


interface NormalizedRaw {
    hash: string
    name: string
    singers: { id?: string; name: string }[]
    album: string
    albumId: string
    mixSongId: string
    audioId: string
    duration: number
    pic?: string
    releaseDate?: string
    language?: string
    privilege: number
    payType: number
    /** 1=原唱（搜索结果 IsOriginal / trans_param.is_original）；其余值不标 */
    isOriginal: number
    suffix?: string
    otherName?: string
    sizes: { s128: number; s320: number; sFlac: number; sHi: number }
}

function splitSingerText(text: string): string[] {
    return text
        .split(/[、,，/&]/)
        .map((s) => s.trim())
        .filter(Boolean)
}

function readSingers(raw: any): { id?: string; name: string }[] {
    const list: { id?: string; name: string }[] = []
    const push = (name: unknown, id?: unknown): void => {
        const n = str(name).trim()
        if (!n) return
        const idText = str(id).trim()
        list.push(idText ? { id: idText, name: n } : { name: n })
    }
    if (Array.isArray(raw.Singers)) {
        for (const s of raw.Singers) push(s?.name ?? s?.author_name, s?.id ?? s?.author_id)
    } else if (Array.isArray(raw.singerinfo)) {
        for (const s of raw.singerinfo) push(s?.name ?? s?.author_name, s?.id ?? s?.author_id)
    } else if (Array.isArray(raw.authors)) {
        for (const s of raw.authors) push(s?.author_name ?? s?.name, s?.author_id ?? s?.id)
    }
    if (list.length > 0) return list

    const text = firstText(raw.SingerName, raw.singername, raw.author_name, raw.author)
    for (const name of splitSingerText(text)) push(name)
    return list
}

function nameFromRaw(raw: any, singers: { name: string }[]): string {
    const direct = firstText(raw.SongName, raw.songname)
    if (direct) return direct
    const remark = str(raw.remark).trim()
    if (remark) return remark
    const combined = str(raw.name).trim()
    if (!combined) return firstText(raw.filename)
    if (Array.isArray(raw.singerinfo) || Array.isArray(raw.authors)) {
        const idx = combined.indexOf(' - ')
        if (idx > 0) return combined.slice(idx + 3).trim()
    }
    const firstSinger = singers[0]?.name
    if (firstSinger && combined.startsWith(`${firstSinger} - `)) return combined.slice(firstSinger.length + 3).trim()
    return combined
}

function readSizes(raw: any, audioInfo: any): { s128: number; s320: number; sFlac: number; sHi: number } {
    const s128 = firstPositive(raw.FileSize, raw.filesize_128, audioInfo.filesize_128)
    const s320 = firstPositive(raw.HQFileSize, raw.filesize_320, audioInfo.filesize_320)
    const sFlac = firstPositive(raw.SQFileSize, raw.filesize_flac, audioInfo.filesize_flac)
    const sHi = Math.max(
        firstPositive(raw.SuperFileSize, raw.filesize_super, audioInfo.filesize_super),
        firstPositive(raw.ResFileSize, raw.filesize_res, audioInfo.filesize_res),
        firstPositive(raw.filesize_high, audioInfo.filesize_high),
    )

    // 歌单曲目只给 relate_goods：[{ size, bitrate, privilege, level }]，按码率粗分档
    if (!s128 && !s320 && !sFlac && Array.isArray(raw.relate_goods)) {
        let r128 = 0
        let r320 = 0
        let rFlac = 0
        for (const g of raw.relate_goods) {
            const size = num(g?.size)
            const bitrate = num(g?.bitrate)
            if (size <= 0) continue
            if (bitrate <= 128 && !r128) r128 = size
            else if (bitrate <= 320 && !r320) r320 = size
            else if (bitrate > 320 && !rFlac) rFlac = size
        }
        return { s128: r128, s320: r320, sFlac: rFlac, sHi: 0 }
    }
    return { s128, s320, sFlac, sHi }
}

function normalize(raw: any): NormalizedRaw | null {
    if (!raw || typeof raw !== 'object') return null
    const audioInfo = raw.audio_info && typeof raw.audio_info === 'object' ? raw.audio_info : {}
    const albumInfo = raw.album_info && typeof raw.album_info === 'object' ? raw.album_info : {}
    const transParam = raw.trans_param && typeof raw.trans_param === 'object' ? raw.trans_param : {}

    const hash = firstText(raw.FileHash, raw.hash, raw.hash_128, audioInfo.hash_128, audioInfo.hash)
    if (!hash) return null

    const singers = readSingers(raw)
    const name = nameFromRaw(raw, singers)

    const mixSongId = firstText(raw.MixSongID, raw.mixsongid, raw.album_audio_id, audioInfo.album_audio_id)
    const albumId = firstText(raw.AlbumID, raw.album_id, albumInfo.album_id, raw.albuminfo?.id)
    const audioId = firstText(raw.Audioid, raw.audio_id, audioInfo.audio_id)
    const album = firstText(raw.AlbumName, raw.album_name, albumInfo.album_name, raw.albuminfo?.name)

    // 时长：秒字段优先（Duration / time_length），毫秒字段换算（timelength / timelen / duration_128…）
    let duration = 0
    if (raw.Duration !== undefined) duration = num(raw.Duration)
    else if (raw.time_length !== undefined) duration = num(raw.time_length)
    else {
        const ms = firstPositive(raw.timelength, raw.timelen, audioInfo.duration_128, audioInfo.duration_320, audioInfo.duration_flac)
        if (ms > 0) duration = Math.round(ms / 1000)
    }

    const rawPic = firstText(
        raw.Image,
        raw.AlbumImage,
        transParam.union_cover,
        raw.sizable_cover,
        raw.album_sizable_cover,
        raw.cover,
        albumInfo.sizable_cover,
        typeof raw.trans_param === 'string' ? raw.trans_param : '',
    )
    const pic = resolveImage(rawPic, 400)

    const dateText = firstText(raw.PublishDate, raw.publish_date, raw.publish_time)
    const releaseDate = dateText.match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    // 搜索条目的语种只在 trans_param.language（顶层无 Language）
    const language = firstText(raw.Language, raw.language, transParam.language)
    const suffix = firstText(raw.Suffix, raw.OriOtherName, transParam.songname_suffix)
    const otherName = firstText(raw.OtherName)

    return {
        hash,
        name,
        singers,
        album,
        albumId,
        mixSongId,
        audioId,
        duration,
        ...(pic ? { pic } : {}),
        ...(releaseDate ? { releaseDate } : {}),
        ...(language ? { language } : {}),
        ...(suffix ? { suffix } : {}),
        ...(otherName ? { otherName } : {}),
        privilege: num(raw.Privilege ?? raw.privilege),
        payType: num(raw.PayType ?? raw.pay_type),
        isOriginal: num(raw.IsOriginal ?? transParam.is_original),
        sizes: readSizes(raw, audioInfo),
    }
}

export function toSong(raw: any): leafy.Plugin.Song | null {
    const n = normalize(raw)
    if (!n) return null

    const qualityInfo: QualityInfo[] = []
    if (n.sizes.s128 > 0) qualityInfo.push({ type: 'Standard', bytes: n.sizes.s128 })
    if (n.sizes.s320 > 0) qualityInfo.push({ type: 'HQ', bytes: n.sizes.s320 })
    if (n.sizes.sFlac > 0) qualityInfo.push({ type: 'SQ', bytes: n.sizes.sFlac })
    if (n.sizes.sHi > 0) qualityInfo.push({ type: 'Hi-Res', bytes: n.sizes.sHi })

    const { version, explicit } = readVersion(n.name, n.suffix)
    const paidOnly = n.privilege > 0 || n.payType > 0
    const pluginMeta: KugouPluginMeta = {
        hash: n.hash,
        mixSongId: n.mixSongId,
        albumId: n.albumId,
        ...(n.audioId ? { audioId: n.audioId } : {}),
        ...(n.privilege ? { privilege: n.privilege } : {}),
        ...(n.payType ? { payType: n.payType } : {}),
    }

    const meta: leafy.SongMeta = {
        ...(n.singers.length ? { singers: n.singers.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name })) } : {}),
        ...(n.albumId ? { albumId: n.albumId } : {}),
        ...(version ? { version } : {}),
        ...(explicit ? { explicit: true } : {}),
        ...(n.releaseDate ? { releaseDate: n.releaseDate } : {}),
        ...(n.language ? { language: n.language } : {}),
        ...(n.otherName ? { alias: [n.otherName] } : {}),
        ...(paidOnly ? { access: { paidOnly: true } } : {}),
        ...(n.isOriginal === 1 ? { originalArtist: true } : {}),
        qualityInfo,
        plugin: { [PLUGIN_ID]: { ...pluginMeta } },
    }

    return {
        pluginSongId: n.hash,
        name: n.name,
        album: n.album,
        singer: n.singers.map((s) => s.name).join(' & '),
        duration: n.duration,
        ...(n.pic ? { pic: n.pic } : {}),
        meta,
    }
}

export function readKugouMeta(meta: unknown): KugouPluginMeta | undefined {
    const plugin = (meta as { plugin?: Record<string, unknown> } | undefined)?.plugin
    const own = plugin?.[PLUGIN_ID]
    if (!own || typeof own !== 'object') return undefined
    const raw = own as Partial<KugouPluginMeta>
    if (typeof raw.hash !== 'string' || !raw.hash) return undefined
    return {
        hash: raw.hash,
        mixSongId: str(raw.mixSongId),
        albumId: str(raw.albumId),
        ...(raw.audioId ? { audioId: str(raw.audioId) } : {}),
        ...(raw.privilege ? { privilege: num(raw.privilege) } : {}),
        ...(raw.payType ? { payType: num(raw.payType) } : {}),
    }
}
