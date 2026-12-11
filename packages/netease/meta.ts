/**
 * 网易云原始字段 → `leafy.SongMeta` 的唯一解析入口。
 *
 * 标题按四层取，顺序即优先级（调整前先想清楚每一层放弃什么）：
 *  L0 `mainTitle` / `additionalTitle` —— 官方已拆好，最可靠，优先用；
 *  L1 `name` 括号正则               —— 无 L0 时兜底（全角 / 半角 / 混用括号先归一）；
 *  L2 `name` 后缀词表               —— 无括号后缀（`无羁竹笛版` / `漠河舞厅live`）只能靠词表；
 *  L3 `subtitle`                    —— 都解析不出来时留原文，宁可显示脏原文也别吞掉信息。
 *
 * 一条硬约束：**解析成功就不再写 `subtitle`**（契约要求），否则 UI 同一条信息显示两遍。
 */

/** 音质档原始数值（`l`/`m`/`h`/`sq`/`hr`/`a` 六个 key 形状一致） */
interface RawBr {
    br?: number
    size?: number
    sr?: number
}

interface RawArtist {
    id?: number | string
    name?: string
    alias?: string[] | null
    alia?: string[] | null
    tns?: string[] | null
}

interface RawAlbum {
    id?: number | string
    name?: string
    tns?: string[] | null
}

/** mapper 传给本模块的原始字段（cloudsearch 与 song_detail 的并集，只声明用到的） */
export interface RawMetaFields {
    name?: string
    mainTitle?: string | null
    additionalTitle?: string | null
    alia?: string[] | null
    ar?: RawArtist[] | null
    artists?: RawArtist[] | null
    al?: RawAlbum | null
    publishTime?: number
    cd?: string
    no?: number
    fee?: number
    /** 1=原唱 2=翻唱 0=未标注（Live 版常见）。只用 1 落 `originalArtist`，其余省略 */
    originCoverType?: number
    l?: RawBr | null
    m?: RawBr | null
    h?: RawBr | null
    sq?: RawBr | null
    hr?: RawBr | null
    a?: RawBr | null
}

export interface ParsedMeta {
    /** 清洗后的歌名（不含版本词 / 作品标注） */
    name: string
    /** `&` 连接的歌手串，与 `musicians` 同序 */
    singer: string
    /** 完整歌手列表（含 alias / tns） */
    musicians: NonNullable<leafy.SongMeta['singers']>
    /** 可直接落库的 meta */
    meta: leafy.SongMeta
    /** 数值音质事实；宿主据此派生 supportQualities */
    qualityInfo: NonNullable<leafy.SongMeta['qualityInfo']>
}

// ==================== 文本归一 ====================

/** 全角括号 → 半角，供正则统一匹配；只用于解析，不回写歌名 */
const toHalfParens = (s: string): string => s.replace(/（/g, '(').replace(/）/g, ')')

/** 去掉首尾空白与残留分隔符（`无羁.` / `晴天 ` / 双括号留下的 `晴天 )`） */
const trimTitle = (s: string): string =>
    s
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-·_.,、()（）]+/, '')
        .replace(/[\s\-·_.,、()（）/]+$/, '')
        .trim()

/** 按 `、 / , ;` 拆多值串 —— 网易云会把多个译名塞进一个 tns 元素里 */
const splitMulti = (s: string): string[] =>
    String(s)
        .split(/[、/,;；]/)
        .map((x) => x.trim())
        .filter(Boolean)

// ==================== 翻唱溯源 ====================

/**
 * 两种溯源语义必须分开：
 *  - `原唱 周杰伦` / `翻自 肖战`：只给了原作者，**原曲名等同于本曲**；
 *  - `原曲：《ヤキモチ》—高桥优`：连原曲名一起给了。
 * 混成一条会写出 `coverOf.name = "周杰伦"`（人名当曲名）。
 */
const COVER_ARTIST_RE = /^(?:原唱|翻自|翻唱|cover)\s*[.．:：]?\s*(.+)$/i
const ORIGINAL_SONG_RE = /^原曲\s*[:：]?\s*(.+)$/i

/** 从 `《X》—Y` / `X - Y` / `X by Y` 拆出曲名与人 */
function splitNameArtists(text: string): { name: string; artists: string[] } {
    const parts = text
        .split(/\s*[—–]\s*|\s+-\s+|\s+by\s+/i)
        .map((s) => s.trim().replace(/^《|》$/g, '').trim())
        .filter(Boolean)
    return { name: parts[0] ?? text.trim(), artists: parts.slice(1) }
}

/** title 里残留的 `cover 肖战`（`无羁cover肖战` 这类官方 mainTitle 会带出来） */
const COVER_INLINE_RE = /(?:cover|翻唱|翻自)\s*[:：]?\s*([^\s（(\[【]+)\s*$/i

/** `feat. XXX`（可能多个，`&`/`,`/`、` 分隔） */
const FEAT_RE = /^(?:feat\.?|ft\.?|featuring)\s*[:：]?\s*(.+)$/i

// ==================== 作品标注 ====================

/**
 * 类型词在《》前，用途词在《》后；中间允许 6 字修饰（`动画剧集`）。
 *
 * 存成字符串而不是 `/g` 正则：这个模式既用于 `matchAll` 也用于 `replace`，
 * 共用一个带 `lastIndex` 的实例会互相污染（第二次匹配起点错位）。
 */
const WORK_SRC =
    '(?:(电影|影片|电视剧|单元剧|连续剧|网络剧|网剧|动画剧集|动画|动漫|番剧|游戏|综艺|节目)[^《》]{0,6})?《([^》]{1,30})》([^《》]{0,18})?'

const workRe = (): RegExp => new RegExp(WORK_SRC, 'g')

/** 顺序敏感：`主题推广曲` 同时含「主题」「推广」，必须 theme 先命中 */
const KIND_RULES: [RegExp, WorkKind][] = [
    [/电影|影片/, 'movie'],
    [/动画|动漫|番剧/, 'anime'],
    [/网络剧|网剧/, 'web'],
    [/电视剧|单元剧|连续剧|剧集/, 'tv'],
    [/游戏/, 'game'],
    [/综艺|节目/, 'show'],
]

const USAGE_RULES: [RegExp, WorkUsage][] = [
    [/主题|人物曲|角色曲|主题歌/, 'theme'],
    [/片头曲|片头|opening|\bop\b/i, 'opening'],
    [/片尾曲|片尾|ending|\bed\b/i, 'ending'],
    [/插曲/, 'insert'],
    [/推广曲|宣传曲|推广/, 'promo'],
]

function parseWorks(text: string): WorkRef[] {
    const out: WorkRef[] = []
    const matches = [...text.matchAll(workRe())]
    /**
     * 只有一条作品、且这一条没被 `/` 切成多段语义时，**整条原文就是最忠实的描述**。
     *
     * 用整条而不是正则片段：`中视剧场《红颜花》主题曲` 里的「中视剧场」不在类型词表内，
     * 匹配片段会从「《」开始，前缀就丢了；而 UI 要显示的就是源站原文。
     *
     * 反例：`赵本山DJ阿卓版/网剧《走马上任》推广曲` 同时含版本，整条拿来当作品原文
     * 会把版本词也塞进第三行 —— 所以含 `/` 时退回匹配片段。
     */
    const soleSource = matches.length === 1 && !text.includes('/') ? text.trim().replace(/\s+/g, ' ') : undefined

    for (const m of matches) {
        const [, typeWord = '', title = '', suffix = ''] = m
        const cleanTitle = title.trim()
        if (!cleanTitle) continue
        const kind = KIND_RULES.find(([re]) => re.test(typeWord))?.[1] ?? 'other'
        const usage = USAGE_RULES.find(([re]) => re.test(suffix))?.[1] ?? 'other'
        const sourceText = soleSource ?? (m[0].trim().replace(/\s+/g, ' ') || undefined)
        out.push({
            title: cleanTitle,
            kind,
            usage,
            ...(sourceText ? { sourceText } : {}),
        })
    }
    return out
}

// ==================== 版本归类 ====================

/** 器乐改编：去人声才叫「伴奏」，纯钢琴/竹笛/古琴是改编，两者不能混 */
const INSTRUMENTAL_RE = /^(?:伴奏|纯音乐|off\s*vocal|instrumental)$/i

/** 能识别的版本语义；命中不了但有「版 / mix / 现场」等痕迹的 → unknown（label 原样保留） */
const VERSION_RULES: [RegExp, VersionKind][] = [
    // 只要标签里出现 DJ 就按 DJ 版处理：源站写法极乱（`DJ版` / `DJ阿智版` / `赵本山DJ阿卓版`）
    [/dj/i, 'dj'],
    [/live|现场|演唱会/i, 'live'],
    [/remix|混音|重新混音/i, 'remix'],
    [/acoustic|不插电/i, 'acoustic'],
    [/cover|翻唱/i, 'cover'],
    [/串烧|medley/i, 'medley'],
    [/clean|净化/i, 'clean'],
]

/** 有版本痕迹但归不了类 —— 命中即 unknown，别硬塞进最像的那个 */
const VERSION_HINT_RE = /版$|版\b|\dmix|\bmix\b|edit|短版|片段|变奏|重制|重置|\d+(?:\.\d+)?x/i

// ==================== 歌手 ====================

function buildMusicians(ar: RawArtist[]): ParsedMeta['musicians'] {
    const out: ParsedMeta['musicians'] = []
    for (const a of ar) {
        const name = String(a.name ?? '').trim()
        if (!name) continue
        // id=0 是「无歌手库条目」（网络翻唱常见），必须省略，不能存 "0"
        const numericId = Number(a.id ?? 0)
        const id = Number.isFinite(numericId) && numericId > 0 ? String(numericId) : undefined

        const alias = [
            ...(a.alias ?? []),
            ...(a.alia ?? []), // cloudsearch 的 `alia` 与 `alias` 内容相同，两键都收再统一去重
            ...(a.tns ?? []),
        ]
            .flatMap(splitMulti)
            // 与自身名字相同的不算别名（`英雄联盟` 的 alias 就是 `["英雄联盟"]`）
            .filter((x) => x && x !== name)

        out.push({
            ...(id ? { id } : {}),
            name,
            ...(alias.length ? { alias: [...new Set(alias)] } : {}),
        })
    }
    return out
}

/** 合作艺人补进 singers 末尾（契约要求），已在列表里的不重复追加 */
function appendFeaturing(musicians: ParsedMeta['musicians'], names: string[]): void {
    for (const name of names) {
        if (!name) continue
        if (musicians.some((m) => m.name === name)) continue
        musicians.push({ name })
    }
}

// ==================== 标题拆分 ====================

/** 从文本抽所有括号/方括号内的标签 */
function extractTags(text: string): string[] {
    const s = toHalfParens(text)
    const tags: string[] = []
    const push = (raw: string) => {
        const t = raw.trim()
        if (t) tags.push(t)
    }
    for (const m of s.matchAll(/\(([^()]*)\)/g)) push(m[1])
    for (const m of s.matchAll(/\[([^[\]]*)\]/g)) push(m[1])
    return tags
}

/** 无括号后缀词表：命中则从歌名尾部切掉 */
const SUFFIX_TAGS = [
    'DJ版', 'DJ', 'Live', 'live', '现场版', '伴奏', '纯音乐', '和声版',
    '钢琴版', '纯钢琴版', '竹笛版', '古琴版', '口琴版', '弦乐版', '吉他版',
    '女声版', '男声版', '童声版', '国风版', '烟嗓版', '说唱版', '摇滚版', '民谣版',
    'Remix', 'remix', '混音版', '重置版', '重制版', '剪辑版', '短版',
]

/** 从歌名尾部切出后缀标签（`无羁竹笛版` / `无羁 古琴版` / `无羁-竹笛版`） */
function splitSuffixTag(title: string): { title: string; tag?: string } {
    for (const tag of SUFFIX_TAGS) {
        const re = new RegExp(`[\\s\\-·]*${escapeRe(tag)}$`, 'i')
        if (!re.test(title)) continue
        const rest = trimTitle(title.replace(re, ''))
        // 切完不能为空（`Live` 这种整名就是标签的歌，切了等于丢名）
        if (rest) return { title: rest, tag }
    }
    return { title }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 拆出「干净歌名 + 待分类标签」。
 * L0 优先；L0 缺 additionalTitle 时仍从 name 补抽括号（官方偶尔只给 mainTitle）。
 */
function splitTitle(raw: RawMetaFields): { title: string; tags: string[] } {
    const official = typeof raw.mainTitle === 'string' ? raw.mainTitle.trim() : ''
    const rawName = String(raw.name ?? '')

    if (official) {
        // mainTitle 里可能残留 `cover 肖战`，一并切掉并当标签处理
        const removed: string[] = []
        let title = official
        const inline = title.match(COVER_INLINE_RE)
        if (inline) {
            removed.push(`翻自 ${inline[1]}`)
            title = trimTitle(title.slice(0, inline.index))
        }
        const tagSource = String(raw.additionalTitle ?? '') || rawName
        const tags = [...removed, ...extractTags(tagSource)]
        return { title: trimTitle(title), tags }
    }

    // L1：括号形态
    const tags = extractTags(rawName)
    const stripped = trimTitle(toHalfParens(rawName).replace(/\([^()]*\)|\[[^[\]]*\]/g, ''))
    if (tags.length && stripped) return { title: stripped, tags }

    // L2：无括号后缀
    const suffix = splitSuffixTag(trimTitle(rawName))
    return { title: suffix.title, tags: suffix.tag ? [suffix.tag] : [] }
}

// ==================== 音质 / 时间 / 权限 ====================

/**
 * 档位映射：`m`(192k) 有意跳过 —— leafy 的 Quality 没有对应档，
 * 硬映射成 HQ 会和真正的 320k 撞车，宁可少一档也不虚标。
 */
const QUALITY_LEVELS: { key: keyof RawMetaFields; type: Quality }[] = [
    { key: 'l', type: 'Standard' },
    { key: 'h', type: 'HQ' },
    { key: 'sq', type: 'SQ' },
    { key: 'hr', type: 'Hi-Res' },
    { key: 'a', type: 'Master' },
]

function buildQualityInfo(raw: RawMetaFields): ParsedMeta['qualityInfo'] {
    const out: ParsedMeta['qualityInfo'] = []
    for (const { key, type } of QUALITY_LEVELS) {
        const slot = raw[key] as RawBr | null | undefined
        const bytes = Number(slot?.size ?? 0)
        if (!(bytes > 0)) continue // bytes=0 表示该档无文件 → 整条省略
        const br = Number(slot?.br ?? 0)
        const sr = Number(slot?.sr ?? 0)
        out.push({ type, ...(br > 0 ? { br } : {}), bytes, ...(sr > 0 ? { sr } : {}) })
    }
    return out
}

/** `publishTime` 按 +08:00 格式化成 `YYYY-MM-DD`；用 UTC 位移保证与运行时时区无关 */
function formatReleaseDate(ms?: number): string | undefined {
    const t = Number(ms ?? 0)
    if (!(t > 0)) return undefined
    const d = new Date(t + 8 * 3600_000)
    if (Number.isNaN(d.getTime())) return undefined
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

/** `fee`：0 免费 / 1 VIP / 4 购买专辑 / 8 可听但高音质受限。只把 1、4 算「非免费」 */
function isPaidOnly(fee?: number): boolean {
    const f = Number(fee ?? 0)
    return f === 1 || f === 4
}

// ==================== 主入口 ====================

/**
 * 把原始字段解析成 `{ name, singer, musicians, meta, qualityInfo }`。
 * 不产生任何 version='original' —— 网易云不标 Original Mix，省略即原版。
 */
export function parseSongMeta(raw: RawMetaFields = {}): ParsedMeta {
    const { title, tags } = splitTitle(raw)
    const musicians = buildMusicians(raw.ar ?? raw.artists ?? [])

    const works: WorkRef[] = []
    const featuring: NonNullable<leafy.SongMeta['featuring']> = []
    const alias: string[] = []
    const featNames: string[] = []
    let version: leafy.SongMeta['version'] | undefined
    let coverOf: leafy.SongMeta['coverOf'] | undefined
    let subtitle: string | undefined

    /**
     * 标签分类：翻唱溯源 → 作品 → 合作艺人 → 版本 → 兜底。
     *
     * 兜底的去向取决于标签出自哪里：标题括号里认不出的算「副标题原文」，
     * `alia` 里认不出的算「又名」—— 两者语义不同，不能共用一个出口
     * （否则 `故事的小黄花` 会被写成 subtitle）。
     */
    const classify = (text: string, unknownTo: 'subtitle' | 'alias') => {
        const tag = text.trim()
        if (!tag) return

        // `原曲：《X》—Y`：连原曲名一起给
        const original = tag.match(ORIGINAL_SONG_RE)
        if (original) {
            const { name, artists } = splitNameArtists(original[1])
            if (name && !coverOf) coverOf = { name, artists: artists.map((n) => ({ name: n })) }
            return
        }

        // `原唱 周杰伦` / `翻自 肖战`：只给原作者，原曲名等同于本曲
        const cover = tag.match(COVER_ARTIST_RE)
        if (cover) {
            const artists = splitMulti(cover[1].replace(/^《|》$/g, '').replace(/[&×]/g, '、'))
            if (artists.length && !coverOf) coverOf = { name: title, artists: artists.map((n) => ({ name: n })) }
            return
        }

        const foundWorks = parseWorks(tag)
        if (foundWorks.length) {
            works.push(...foundWorks)
            // 同一段里可能还夹着版本词（`赵本山DJ阿卓版/网剧《走马上任》推广曲`）：
            // 作品被认领后不能直接 return，否则版本信息丢了
            const rest = trimTitle(tag.replace(workRe(), ' ').replace(/[/、,，]/g, ' '))
            if (rest && rest !== tag) tryVersion(rest)
            return
        }

        const feat = tag.match(FEAT_RE)
        if (feat) {
            // `&` / `×` 在合作署名里确定是分隔符，但不能进 `splitMulti`：
            // 歌手别名里可能出现 `Simon & Garfunkel` 这种「& 属于名字」的情况
            for (const n of splitMulti(feat[1].replace(/[&×]/g, '、'))) {
                featNames.push(n)
                if (!featuring.some((f) => f.name === n)) featuring.push({ name: n })
            }
            return
        }

        if (tryVersion(tag)) return

        if (unknownTo === 'alias') alias.push(tag)
        else if (!subtitle) subtitle = tag
    }

    /**
     * 版本归类：先精确命中；归不了但有版本痕迹 → unknown（label 保留原文便于回查）。
     * 只用第一个版本词（一首歌不会同时是 Live 又是 Remix，多出来的通常是被歌名误伤）。
     */
    function tryVersion(text: string): boolean {
        if (version) return false
        const label = text.trim()
        if (!label) return false
        const hint = toHalfParens(label)
        if (INSTRUMENTAL_RE.test(hint)) version = { kind: 'instrumental', label }
        else {
            const rule = VERSION_RULES.find(([re]) => re.test(hint))
            if (rule) version = { kind: rule[1], label }
            else if (VERSION_HINT_RE.test(hint)) version = { kind: 'unknown', label }
        }
        return !!version
    }

    for (const tag of tags) classify(tag, 'subtitle')

    // `alia` 是混装字段：一个字符串里可能用 `/` 塞进多段语义（`赵本山版/网剧《走马上任》推广曲`）
    for (const item of raw.alia ?? []) {
        for (const segment of String(item).split('/')) classify(segment, 'alias')
    }

    appendFeaturing(musicians, featNames)

    const meta: leafy.SongMeta = {}
    if (alias.length) meta.alias = [...new Set(alias)]
    if (version) meta.version = version
    if (works.length) meta.works = dedupeWorks(works)
    // 解析成功就不写 subtitle：作品 / 版本任一命中，说明信息已被结构化表达
    if (!meta.works && !meta.version && subtitle) meta.subtitle = subtitle
    if (coverOf) meta.coverOf = coverOf
    if (featuring.length) meta.featuring = featuring
    if (musicians.length) meta.singers = musicians

    const album = raw.al ?? {}
    const albumId = Number(album.id ?? 0)
    if (albumId > 0) meta.albumId = String(albumId)

    const track = Number(raw.no ?? 0)
    const disc = Number(String(raw.cd ?? '').replace(/^0+(?=\d)/, ''))
    if (track > 0) {
        // 单碟省略 disc，别写 disc:1 制造噪声
        meta.albumTrack = disc > 1 ? { disc, track } : { track }
    }

    const releaseDate = formatReleaseDate(raw.publishTime)
    if (releaseDate) meta.releaseDate = releaseDate

    const qualityInfo = buildQualityInfo(raw)
    if (qualityInfo.length) meta.qualityInfo = qualityInfo

    if (isPaidOnly(raw.fee)) meta.access = { paidOnly: true }
    // 只在明确为原唱时写 true；翻唱(2)、未标注(0) 一律省略 —— 省略 ≠ 翻唱，只是没证据
    if (Number(raw.originCoverType) === 1) meta.originalArtist = true

    return {
        name: title || String(raw.name ?? ''),
        singer: musicians.map((m) => m.name).join(' & '),
        musicians,
        meta,
        qualityInfo,
    }
}

/** 同一作品可能被 name 与 alia 各说一遍（`《陈情令》主题曲`），按 title+usage 去重 */
function dedupeWorks(works: WorkRef[]): WorkRef[] {
    const seen = new Set<string>()
    const out: WorkRef[] = []
    for (const w of works) {
        const key = `${w.title}|${w.kind}|${w.usage}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(w)
    }
    return out
}
