import { getSearchId } from './utils/crypto.ts'
import { requestCgi } from './utils/request.ts'
import { getCookieString } from './utils/credential.ts'
import { toHttpsUrl } from './utils/url.ts'
import { fetchUserPlaylists, type QQPlaylist } from './playlist-source.ts'

export interface QQDiscoverPlaylist {
    id: string
    name: string
    coverUrl: string
    trackCount: number
    creator?: string
    description?: string
    tags?: string[]
}
export interface DiscoverPage {
    playlists: QQDiscoverPlaylist[]
    total: number
    more: boolean
}
export interface UserPlaylistGroups {
    liked: QQPlaylist[]
    created: QQPlaylist[]
    collected: QQPlaylist[]
}

/** QQ 音乐歌单广场分类 CGI 不可用，曲风发现以热门标签复用歌单搜索 */
export const HOT_GENRES = [
    '流行', '民谣', '摇滚', '古风', '电子', '说唱', '爵士',
    '轻音乐', '影视', '动漫', '华语', '欧美', '日语', '韩语',
] as const

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function cleanText(value: unknown): string {
    if (typeof value !== 'string') return ''
    return value
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim()
}

/** 解析 QQ 音乐歌单分享链接或纯数字 ID */
export function parsePlaylistInput(input: string): string {
    const text = String(input ?? '').trim()
    if (!text) return ''
    const match = text.match(/(?:[?&](?:songlistid|dissid)=|[/=])(\d{6,})/) ?? text.match(/(\d{6,})/)
    return match?.[1] ?? ''
}

function mapSearchPlaylist(raw: any): QQDiscoverPlaylist | null {
    if (!raw || raw.dissid == null || String(raw.dissid).trim() === '') return null
    const out: QQDiscoverPlaylist = {
        id: String(raw.dissid),
        name: cleanText(raw.dissname),
        coverUrl: toHttpsUrl(raw.logo || raw.layer_url) ?? '',
        trackCount: Number(raw.songnum ?? 0) || 0,
    }
    const creator = trimmed(raw.nickname)
    if (creator) out.creator = creator
    const description = cleanText(raw.subhead || raw.description)
    if (description) out.description = description
    const tags = Array.isArray(raw.tag_list)
        ? raw.tag_list.map((t: any) => trimmed(t?.name ?? t)).filter(Boolean)
        : []
    if (tags.length) out.tags = tags
    return out
}

async function searchCgi(keyword: string, page: number, limit: number): Promise<any> {
    const res = await requestCgi(
        'music.search.SearchCgiService',
        'DoSearchForQQMusicMobile',
        {
            query: keyword,
            search_type: 3,
            num_per_page: limit,
            page_num: page,
            search_id: getSearchId(),
            highlight: 1,
        },
        { cookie: getCookieString(), platform: 'desktop' },
    )
    if (res.status !== 200 || Number(res.body?.code) !== 0) {
        throw new Error(`搜索歌单失败（${res.body?.code ?? res.status}）`)
    }
    return res.body ?? {}
}

/** 按关键词或曲风搜歌单；输入纯 ID / 分享链接时改由 qq:playlistDetail 解析 */
export async function searchPlaylists(
    keyword: string,
    offset = 0,
    limit = 30,
): Promise<DiscoverPage> {
    const q = String(keyword ?? '').trim()
    const safeOffset = Math.max(0, Math.floor(Number(offset)) || 0)
    const safeLimit = Math.max(1, Math.min(Math.floor(Number(limit)) || 30, 30))
    if (!q) return { playlists: [], total: 0, more: false }
    const page = Math.floor(safeOffset / safeLimit) + 1
    const body = await searchCgi(q, page, safeLimit)
    const raw: any[] = Array.isArray(body.body?.item_songlist) ? body.body.item_songlist : []
    const playlists = raw.map(mapSearchPlaylist).filter((p): p is QQDiscoverPlaylist => p !== null)
    const total = Number(body.meta?.sum ?? 0) || playlists.length
    return { playlists, total, more: safeOffset + playlists.length < total }
}

/** 按歌单 ID 取源站歌单元信息（分享链接解析与整单导入使用） */
export async function fetchPlaylistInfo(idInput: string): Promise<QQDiscoverPlaylist> {
    const id = parsePlaylistInput(idInput)
    if (!id) throw new Error('缺少歌单 ID')
    const disstid = Number(id)
    if (!Number.isInteger(disstid) || disstid <= 0) throw new Error('歌单 ID 不合法')
    const res = await requestCgi('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
        disstid,
        dirid: 0,
        tag: true,
        song_begin: 0,
        song_num: 1,
        userinfo: true,
        orderlist: true,
        onlysonglist: 0,
    }, { cookie: getCookieString() })
    if (res.status !== 200 || Number(res.body?.code) !== 0) {
        throw new Error(`读取歌单信息失败（${res.body?.code ?? res.status}）`)
    }
    const info = res.body?.dirinfo
    if (!info || typeof info !== 'object') throw new Error('该歌单不存在或已下架')
    const out: QQDiscoverPlaylist = {
        id: String(info.id ?? id),
        name: cleanText(info.title) || cleanText(res.body?.songlist?.[0]?.title),
        coverUrl: toHttpsUrl(info.picurl) ?? '',
        trackCount: Number(info.songnum ?? 0) || 0,
    }
    const creator = trimmed(info.host_nick) || trimmed(info.creator?.nick)
    if (creator) out.creator = creator
    const description = cleanText(info.desc)
    if (description) out.description = description
    const tags = Array.isArray(info.vec_tagname)
        ? info.vec_tagname.map((t: any) => trimmed(t?.name ?? t)).filter(Boolean)
        : []
    if (tags.length) out.tags = tags
    return out
}

/** 按 opType=5 拆出「我喜欢」，opType=0 为自建，其余归入收藏 */
export async function fetchUserPlaylistGroups(uin: string): Promise<UserPlaylistGroups> {
    const list = await fetchUserPlaylists(String(uin ?? '').trim())
    const liked = list.filter((p) => p.opType === 5)
    const created = list.filter((p) => p.opType === 0)
    const collected = list.filter((p) => p.opType !== 5 && p.opType !== 0)
    return { liked, created, collected }
}

export async function resolvePlaylistInput(input: string): Promise<QQDiscoverPlaylist> {
    const id = parsePlaylistInput(input)
    if (!id) throw new Error('请输入歌单关键词或分享链接')
    return fetchPlaylistInfo(id)
}
