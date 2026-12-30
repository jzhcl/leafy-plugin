
export const PLUGIN_ID = 'qq-music'

/**
 * 搜索结果里的歌词命中片段（`item.lyric`）→ `SearchItem.lyricSnippet`。
 *
 * 源站用 `<em>` 标命中（宿主只认 `<b>`），多行用 `\n` 分隔（普通单曲搜索常折成一行空格）。
 * 只有按歌词命中时该字段才非空；歌名搜索为空串 → 省略。
 */
export function toLyricSnippet(lyric: unknown): string[] | undefined {
    if (typeof lyric !== 'string' || !lyric.trim()) return undefined
    const text = lyric
        .replace(/<em>/gi, '<b>')
        .replace(/<\/em>/gi, '</b>')
        .replace(/<(?!\/?b>)[^>]+>/gi, '')
        .trim()
    if (!text) return undefined
    const lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    return lines.length ? lines : undefined
}

export const TRIAL_MS = 60_000

export interface QQFileInfo {
    media_mid?: string
    size_128mp3?: number
    size_320mp3?: number
    size_flac?: number
    size_hires?: number
    size_try?: number
    try_begin?: number
    try_end?: number
    size_new?: number[]
}

export interface QQPayInfo {
    pay_play?: number
    pay_down?: number
    pay_month?: number
    price_track?: number
    price_album?: number
    pay_status?: number
    time_free?: number
}

export interface QQVolumeInfo {
    gain?: number
    lra?: number
    peak?: number
}

export interface QQSongRaw {
    id?: number | string
    mid?: string
    name?: string
    title?: string
    subtitle?: string
    interval?: number
    ov?: number
    tag?: number
    version?: number
    language?: number
    genre?: number
    time_public?: string
    index_cd?: number
    index_album?: number
    bpm?: number
    volume?: QQVolumeInfo
    /** 音量平衡数组：[gain, peak, lra, …]；无 volume 时兜底 */
    vf?: number[]
    singer?: { id?: number | string; mid?: string; name?: string; title?: string; type?: number }[]
    album?: { id?: number | string; mid?: string; name?: string; title?: string }
    file?: QQFileInfo
    pay?: QQPayInfo
    songtype?: number
    [key: string]: unknown
}

export interface QQPluginMeta {
    /** 源站数字歌曲 ID（评论接口 biz_id 必须用它，mid 不认） */
    songid?: string
    /** 取直链 filename 用 media_mid，缺省回退歌曲 mid */
    mediaMid?: string
    albumMid?: string
    songtype?: number
    /** RS02 试听片段在原曲内的区间（毫秒）；0 = 源站未给 */
    tryBegin?: number
    tryEnd?: number
    file?: {
        size128: number
        size320: number
        sizeFlac: number
        sizeHiRes: number
        sizeTry: number
    }
    pay?: { payPlay: number; payDown: number; payMonth: number }
}

const stripTags = (value: unknown): string => String(value ?? '').replace(/<[^>]+>/g, '').trim()

/** QQ 封面地址模板（T002 = 专辑图，300 档）；无 albumMid 时省略字段 */
function coverUrl(albumMid: string): string | undefined {
    return albumMid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg` : undefined
}

/** 数值音质事实：只列真实存在（体积 > 0）的档位；臻品母带（size_new[0]）与 size_hires 同归宿主 Hi-Res，取较大者 */
function buildQualityInfo(file: QQFileInfo | undefined): QualityInfo[] {
    const list: QualityInfo[] = []
    if (!file) return list
    const size128 = Number(file.size_128mp3 ?? 0)
    const size320 = Number(file.size_320mp3 ?? 0)
    const sizeFlac = Number(file.size_flac ?? 0)
    const sizeHiRes = Math.max(Number(file.size_new?.[0] ?? 0), Number(file.size_hires ?? 0))
    if (size128 > 0) list.push({ type: 'Standard', bytes: size128 })
    if (size320 > 0) list.push({ type: 'HQ', bytes: size320 })
    if (sizeFlac > 0) list.push({ type: 'SQ', bytes: sizeFlac })
    if (sizeHiRes > 0) list.push({ type: 'Hi-Res', bytes: sizeHiRes })
    return list
}


/** 作品类型词；顺序只影响同时命中时的归类，越具体越靠前 */
const WORK_KIND_RULES: [RegExp, WorkKind][] = [
    [/动画|动漫|番剧/, 'anime'],
    [/网络剧|网剧/, 'web'],
    [/电视剧|连续剧|剧集/, 'tv'],
    [/电影|影片/, 'movie'],
    [/游戏/, 'game'],
    [/综艺|节目/, 'show'],
]

const WORK_USAGE_RULES: [RegExp, WorkUsage][] = [
    [/片头|开篇|opening|\bop\b/i, 'opening'],
    [/片尾|ending|\bed\b/i, 'ending'],
    [/插曲/, 'insert'],
    [/主题曲|主题歌|主题/, 'theme'],
    [/推广|宣传|陪伴/, 'promo'],
]

function parseWorkSegment(segment: string): WorkRef | null {
    const text = segment.trim()
    const matched = text.match(/^(.*?)《([^》]+)》(.*)$/)
    if (!matched) return null
    const prefix = matched[1].trim()
    const title = matched[2].trim()
    const suffix = matched[3].trim()
    if (!title) return null
    const kind = WORK_KIND_RULES.find(([re]) => re.test(`${prefix} ${suffix}`))?.[1] ?? 'other'
    const usage = WORK_USAGE_RULES.find(([re]) => re.test(suffix))?.[1] ?? 'other'
    // 既没有类型词也没有用途词的（`《X》粤语版`）不是作品标注，留给别处
    if (kind === 'other' && usage === 'other') return null
    return { title, kind, usage, sourceText: text }
}

function parseWorks(subtitle: string): WorkRef[] {
    const out: WorkRef[] = []
    const seen = new Set<string>()
    for (const segment of subtitle.split('|')) {
        const work = parseWorkSegment(segment)
        if (!work) continue
        const key = `${work.title}|${work.kind}|${work.usage}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(work)
    }
    return out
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

const VERSION_HINT_RE = /版$|版\b|\dmix|\bmix\b|edit|短版|片段|变奏|重制|重置|\d+(?:\.\d+)?x/i

function extractBracketTags(...texts: (string | undefined)[]): string[] {
    const tags: string[] = []
    for (const text of texts) {
        if (!text) continue
        for (const m of text.matchAll(/[\(（]([^()（）]+)[\)）]/g)) {
            const tag = m[1].trim()
            if (tag && !tags.includes(tag)) tags.push(tag)
        }
    }
    return tags
}

function readVersion(raw: QQSongRaw, name: string): { version?: leafy.SongMeta['version']; explicit?: boolean } {
    const title = stripTags(raw.title)
    const tags = extractBracketTags(title !== name ? title : undefined, raw.name)
    let explicit = false
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) explicit = true
    }
    const liveByCode = Number(raw.version) === 3
    let hintLabel: string | undefined
    for (const tag of tags) {
        if (EXPLICIT_RE.test(tag)) continue
        const rule = VERSION_RULES.find(([re]) => re.test(tag))
        if (rule) return { version: { kind: rule[1], label: tag }, ...(explicit ? { explicit: true } : {}) }
        if (!hintLabel && VERSION_HINT_RE.test(tag)) hintLabel = tag
    }
    if (liveByCode) return { version: { kind: 'live' }, ...(explicit ? { explicit: true } : {}) }
    if (hintLabel) return { version: { kind: 'unknown', label: hintLabel }, ...(explicit ? { explicit: true } : {}) }
    return explicit ? { explicit: true } : {}
}


const LANGUAGE_NAMES: Record<number, string> = {
    0: '国语',
    1: '粤语',
    2: '闽南语',
    3: '日语',
    4: '韩语',
    5: '英语',
    6: '法语',
    9: '纯音乐',
    10: '德语',
    11: '俄语',
    16: '西班牙语',
}

const GENRE_NAMES: Record<number, string> = {
    1: 'Pop',
    2: 'Classical',
    3: 'Jazz',
    12: 'Other',
    15: 'Blues',
    16: 'Children',
    19: 'Country',
    20: 'Dance',
    21: 'Easy Listening',
    22: 'Electronica',
    23: 'Folk',
    27: 'Latin',
    31: 'New Age',
    33: 'R&B',
    34: 'Rap/Hip Hop',
    36: 'Rock',
    37: 'Soundtrack',
    39: 'World Music',
    42: 'Indie',
    50: 'Alternative',
    58: 'Singer Songwriter',
    59: 'Soul',
}

function readLoudness(raw: QQSongRaw): leafy.SongMeta['loudness'] | undefined {
    const volume = raw.volume
    let gain: number | undefined
    let lra: number | undefined
    let peak: number | undefined
    if (volume && Number.isFinite(Number(volume.gain))) {
        gain = Number(volume.gain)
        const lraNum = Number(volume.lra)
        if (Number.isFinite(lraNum) && lraNum > 0) lra = lraNum
        const peakNum = Number(volume.peak)
        if (Number.isFinite(peakNum) && peakNum >= 0) peak = peakNum
    } else if (Array.isArray(raw.vf) && raw.vf.length >= 3 && Number.isFinite(Number(raw.vf[0]))) {
        gain = Number(raw.vf[0])
        const peakNum = Number(raw.vf[1])
        if (Number.isFinite(peakNum) && peakNum >= 0 && peakNum > 0) peak = peakNum
        const lraNum = Number(raw.vf[2])
        if (Number.isFinite(lraNum) && lraNum > 0) lra = lraNum
    }
    if (gain === undefined) return undefined
    return { gain, ...(lra !== undefined ? { lra } : {}), ...(peak !== undefined ? { peak } : {}) }
}

export function toSong(raw: QQSongRaw = {}): leafy.Plugin.Song {
    const mid = String(raw.mid ?? '').trim()
    const albumMid = String(raw.album?.mid ?? '').trim()
    const file = raw.file
    const name = stripTags(raw.name || raw.title || '')

    const singers: ArtistRef[] = (Array.isArray(raw.singer) ? raw.singer : [])
        .map((s) => {
            const id = String(s?.mid ?? s?.id ?? '').trim()
            return { ...(id ? { id } : {}), name: stripTags(s?.name ?? s?.title ?? '') }
        })
        .filter((s) => s.name.length > 0)

    const subtitle = stripTags(raw.subtitle)
    const works = subtitle ? parseWorks(subtitle) : []
    const { version, explicit } = readVersion(raw, name)
    const releaseDate = String(raw.time_public ?? '').trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    const trackNo = Number(raw.index_album ?? 0)
    const discNo = Number(raw.index_cd ?? 0)
    const bpm = Number(raw.bpm ?? 0)
    const language = LANGUAGE_NAMES[Number(raw.language ?? -1)]
    const genre = GENRE_NAMES[Number(raw.genre ?? -1)]
    const loudness = readLoudness(raw)

    const payPlay = Number(raw.pay?.pay_play ?? 0)
    const sizeTry = Number(file?.size_try ?? 0) || 0
    const access: leafy.SongMeta['access'] | undefined =
        payPlay === 1
            ? { paidOnly: true, ...(sizeTry > 0 ? { trial: { startMs: 0, endMs: TRIAL_MS } } : {}) }
            : undefined

    const meta: leafy.SongMeta = {
        ...(singers.length ? { singers } : {}),
        ...(albumMid ? { albumId: albumMid } : {}),
        ...(works.length ? { works } : subtitle ? { subtitle } : {}),
        ...(version ? { version } : {}),
        ...(explicit ? { explicit: true } : {}),
        ...(releaseDate ? { releaseDate } : {}),
        ...(Number.isFinite(trackNo) && trackNo > 0
            ? { albumTrack: Number.isFinite(discNo) && discNo > 1 ? { disc: discNo, track: trackNo } : { track: trackNo } }
            : {}),
        ...(Number.isFinite(bpm) && bpm > 0 ? { bpm } : {}),
        ...(loudness ? { loudness } : {}),
        ...(genre ? { genre } : {}),
        ...(language ? { language } : {}),
        ...(access ? { access } : {}),
        ...(Number(raw.tag) === 11 ? { originalArtist: true } : {}),
        qualityInfo: buildQualityInfo(file),
        plugin: {
            [PLUGIN_ID]: {
                songid: String(raw.id ?? '').trim(),
                mediaMid: String(file?.media_mid ?? '').trim() || mid,
                albumMid,
                songtype: Number(raw.songtype) || 0,
                tryBegin: Number(file?.try_begin) || 0,
                tryEnd: Number(file?.try_end) || 0,
                file: {
                    size128: Number(file?.size_128mp3 ?? 0),
                    size320: Number(file?.size_320mp3 ?? 0),
                    sizeFlac: Number(file?.size_flac ?? 0),
                    sizeHiRes: Number(file?.size_new?.[0] ?? 0),
                    sizeTry,
                },
                pay: {
                    payPlay,
                    payDown: Number(raw.pay?.pay_down ?? 0),
                    payMonth: Number(raw.pay?.pay_month ?? 0),
                },
            } satisfies QQPluginMeta,
        },
    }

    const pic = coverUrl(albumMid)
    return {
        pluginSongId: mid,
        name,
        album: stripTags(raw.album?.name ?? raw.album?.title ?? ''),
        singer: singers.map((s) => s.name).join(' & '),
        duration: Number(raw.interval) || 0,
        ...(pic ? { pic } : {}),
        meta,
    }
}
