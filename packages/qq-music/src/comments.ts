
import { requestCgi, type RequestResult } from './utils/request.ts'
import { getCookieString } from './utils/credential.ts'
import { PLUGIN_ID, type QQPluginMeta } from './mapper.ts'
import { toHttpsUrl } from './utils/url.ts'

const DEFAULT_PAGE_SIZE = 20
const DEFAULT_REPLY_PAGE_SIZE = 10
const MAX_PAGE_SIZE = 25
/** 游标缓存有效期：面板停留期间足够，过期重走 */
const CURSOR_TTL_MS = 10 * 60 * 1000
const MAX_CURSOR_ENTRIES = 50
const MAX_CURSOR_WALK = 10
/** 顶层评论昵称缓存上限（给「直接回复楼主」的 replyTo.nickname 兜底） */
const MAX_ROOT_NICK_ENTRIES = 500
/** 已解析的 mid → 数字 songid 缓存上限 */
const MAX_SONG_ID_ENTRIES = 200

interface CommentSong {
    pluginSongId?: string | number
    meta?: unknown
}

interface CommentArgs {
    song?: CommentSong
}

interface PagedCommentArgs extends CommentArgs {
    page?: number
    pageSize?: number
}

interface RepliesArgs extends PagedCommentArgs {
    commentId?: string
}

interface RawReplied {
    CmId?: string
    Nick?: string
    Content?: string
}

interface RawComment {
    CmId?: string
    SeqNo?: string
    Nick?: string
    Avatar?: string
    Content?: string
    PubTime?: number
    PraiseNum?: number
    ReplyCnt?: number
    Pic?: string
    EmoPic?: string
    RepliedComments?: RawReplied[] | null
}

interface RawListPage {
    comments: RawComment[]
    hasMore: boolean
    total: number
}

const cgiOk = (res: RequestResult | undefined): boolean =>
    res?.status === 200 && Number(res?.body?.code) === 0

const cgi = (module: string, method: string, param: Record<string, unknown>): Promise<RequestResult> =>
    requestCgi(module, method, param, { cookie: getCookieString() })

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 源站时间戳（秒或毫秒）→ 毫秒；无效返回 0 */
function normalizeTime(value: unknown): number {
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0) return 0
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
}


function readQQMeta(meta: unknown): QQPluginMeta | undefined {
    const plugin = (meta as { plugin?: Record<string, unknown> } | undefined)?.plugin
    const qq = plugin?.[PLUGIN_ID]
    return qq && typeof qq === 'object' ? (qq as QQPluginMeta) : undefined
}

const songIdCache = new Map<string, string>()

function rememberSongId(mid: string, songid: string): void {
    if (songIdCache.size >= MAX_SONG_ID_ENTRIES) {
        const oldest = songIdCache.keys().next().value
        if (oldest !== undefined) songIdCache.delete(oldest)
    }
    songIdCache.set(mid, songid)
}

async function resolveSongId(song: CommentSong | undefined, errors: PluginErrors): Promise<string> {
    const pluginSongId = song?.pluginSongId
    if (pluginSongId === undefined || pluginSongId === null || String(pluginSongId).trim() === '') {
        throw new errors.BadRequest('缺少歌曲标识')
    }
    const qq = readQQMeta(song?.meta)
    const known = String(qq?.songid ?? '').trim()
    if (/^\d+$/.test(known)) return known

    const mid = String(pluginSongId).trim()
    const cached = songIdCache.get(mid)
    if (cached) return cached

    const res = await cgi('music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo', {
        ctx: 0,
        client: 1,
        types: [0],
        modify_stamp: [0],
        mids: [mid],
    })
    if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐歌曲信息接口请求失败')
    const tracks: any[] = Array.isArray(res.body?.tracks) ? res.body.tracks : []
    const track = tracks.find((t: any) => t && String(t.mid ?? '') === mid) ?? tracks[0]
    const songid = String(track?.id ?? '').trim()
    if (!/^\d+$/.test(songid)) throw new errors.UnavailableError('无法解析该歌曲的评论标识')
    rememberSongId(mid, songid)
    return songid
}


function requirePage(
    page: unknown,
    pageSize: unknown,
    fallbackSize: number,
    errors: PluginErrors,
): { pageNo: number; size: number } {
    const pageNo = page === undefined ? 1 : Number(page)
    const size = pageSize === undefined ? fallbackSize : Number(pageSize)
    if (!Number.isInteger(pageNo) || pageNo < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
        throw new errors.BadRequest('分页参数 pageSize 不合法')
    }
    return { pageNo, size }
}

interface CursorEntry {
    at: number
    page: number
    value: string
}

const cursorCache = new Map<string, CursorEntry>()

function readCursor(key: string, page: number): string | null {
    const entry = cursorCache.get(key)
    if (!entry || entry.page !== page || Date.now() - entry.at > CURSOR_TTL_MS) return null
    return entry.value
}

function writeCursor(key: string, page: number, value: string): void {
    cursorCache.delete(key)
    cursorCache.set(key, { at: Date.now(), page, value })
    while (cursorCache.size > MAX_CURSOR_ENTRIES) {
        const oldest = cursorCache.keys().next().value
        if (oldest === undefined) break
        cursorCache.delete(oldest)
    }
}

const rootNickCache = new Map<string, string>()

function rememberRootNick(cmId: unknown, nick: unknown): void {
    const id = trimmed(cmId)
    const name = trimmed(nick)
    if (!id || !name) return
    rootNickCache.delete(id)
    rootNickCache.set(id, name)
    while (rootNickCache.size > MAX_ROOT_NICK_ENTRIES) {
        const oldest = rootNickCache.keys().next().value
        if (oldest === undefined) break
        rootNickCache.delete(oldest)
    }
}


function parseListPage(body: any, listKey: 'CommentList' | 'CommentList2' = 'CommentList'): RawListPage {
    const raw = body?.[listKey]
    const list = raw && typeof raw === 'object' ? raw : {}
    return {
        comments: Array.isArray(list.Comments) ? list.Comments : [],
        hasMore: Number(list.HasMore) === 1 || list.HasMore === true,
        total: Number(list.Total) || 0,
    }
}

async function fetchNewPage(
    songId: string,
    pageNo: number,
    cursor: string,
    size: number,
    errors: PluginErrors,
): Promise<RawListPage> {
    const res = await cgi('music.globalComment.CommentRead', 'GetNewCommentList', {
        PageSize: size,
        PageNum: pageNo - 1,
        HashTagID: '',
        BizType: 1,
        BizSubType: 2,
        PicEnable: 1,
        LastCommentSeqNo: cursor,
        SelfSeeEnable: 1,
        BizId: songId,
        AudioEnable: 1,
    })
    if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐评论接口请求失败')
    return parseListPage(res.body)
}

/** 精彩评论与近期热评同在一次 GetHotCommentList 响应里：CommentList / CommentList2 */
async function fetchHotLists(
    songId: string,
    pageNo: number,
    size: number,
    errors: PluginErrors,
): Promise<{ hot: RawListPage; recent: RawListPage }> {
    const res = await cgi('music.globalComment.CommentRead', 'GetHotCommentList', {
        BizType: 1,
        BizSubType: 2,
        BizId: songId,
        LastCommentSeqNo: '',
        PageSize: size,
        PageNum: pageNo - 1,
        HotType: 1,
        WithAirborne: 0,
        PicEnable: 1,
    })
    if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐精彩评论接口请求失败')
    return {
        hot: parseListPage(res.body, 'CommentList'),
        recent: parseListPage(res.body, 'CommentList2'),
    }
}

async function fetchRepliesPage(
    songId: string,
    rootId: string,
    pageNo: number,
    cursor: string,
    size: number,
    errors: PluginErrors,
): Promise<RawListPage> {
    const res = await cgi('music.globalComment.CommentReadServer', 'GetReplyCommentList', {
        BizType: 1,
        BizSubType: 2,
        BizId: songId,
        PageSize: size,
        PageNum: pageNo - 1,
        LastCommentSeqNo: cursor,
        PicEnable: 1,
        RootCmId: rootId,
        CmId: rootId,
    })
    if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐评论回复接口请求失败')
    return parseListPage(res.body)
}

/**
 * 游标链式取第 pageNo 页。
 * 游标 = 上一页最后一条的 SeqNo；缓存命中直接用，缺失则从第 1 页重走到目标页。
 */
async function fetchChainedPage(
    key: string,
    pageNo: number,
    fetch: (cursor: string, pageNo: number) => Promise<RawListPage>,
    errors: PluginErrors,
): Promise<RawListPage> {
    let cursor = ''
    if (pageNo > 1) {
        const cached = readCursor(key, pageNo)
        if (cached !== null) {
            cursor = cached
        } else {
            if (pageNo - 1 > MAX_CURSOR_WALK) {
                throw new errors.BadRequest('评论翻页已失效，请重新打开评论')
            }
            for (let p = 1; p < pageNo; p++) {
                const data = await fetch(cursor, p)
                const last = data.comments.length
                    ? trimmed(data.comments[data.comments.length - 1]?.SeqNo)
                    : ''
                if (!data.hasMore || !last) {
                    return { comments: [], hasMore: false, total: data.total }
                }
                writeCursor(key, p + 1, last)
                cursor = last
            }
        }
    }

    const data = await fetch(cursor, pageNo)
    const last = data.comments.length ? trimmed(data.comments[data.comments.length - 1]?.SeqNo) : ''
    if (data.hasMore && last) writeCursor(key, pageNo + 1, last)
    return data
}


function normalizeContent(value: unknown): string {
    if (typeof value !== 'string') return ''
    return value.replace(/\\r\\n|\\n/g, '\n')
}

function baseComment(raw: RawComment): leafy.Plugin.SongComment | null {
    if (!raw || raw.CmId == null) return null
    const id = String(raw.CmId).trim()
    if (!id) return null

    const avatar = toHttpsUrl(raw.Avatar)
    const out: leafy.Plugin.SongComment = {
        id,
        content: normalizeContent(raw.Content),
        user: { nickname: trimmed(raw.Nick), ...(avatar ? { avatar } : {}) },
        createdAt: normalizeTime(raw.PubTime),
    }
    const praise = Number(raw.PraiseNum)
    if (Number.isFinite(praise) && praise >= 0) out.likedCount = Math.round(praise)

    const images: leafy.Plugin.SongCommentImage[] = []
    const addImage = (value: string | undefined, sticker?: boolean) => {
        const url = toHttpsUrl(value)
        if (!url || !/^https?:\/\//i.test(url) || images.some((im) => im.url === url)) return
        images.push(sticker ? { url, sticker: true } : { url })
    }
    addImage(raw.Pic)
    addImage(raw.EmoPic, true)
    if (images.length) out.images = images
    return out
}

function toTopComment(raw: RawComment): leafy.Plugin.SongComment | null {
    const out = baseComment(raw)
    if (!out) return null
    rememberRootNick(raw.CmId, raw.Nick)
    if (!out.replyTo) {
        const replies = Number(raw.ReplyCnt)
        if (Number.isFinite(replies) && replies > 0) out.replyCount = Math.round(replies)
    }
    return out
}

/**
 * 回复项：必须带 replyTo。
 * RepliedComments[0] 是「被回复的那条」（回复同楼另一条回复）；为空 = 直接回复楼主。
 */
function toReplyComment(
    raw: RawComment,
    root: { id: string; nickname: string },
): leafy.Plugin.SongComment | null {
    const out = baseComment(raw)
    if (!out) return null

    const replied = Array.isArray(raw.RepliedComments) ? raw.RepliedComments[0] : undefined
    const targetId = replied && replied.CmId != null ? trimmed(replied.CmId) : ''
    if (targetId) {
        out.replyTo = { id: targetId, nickname: trimmed(replied?.Nick) }
    } else {
        out.replyTo = { id: root.id, nickname: root.nickname || rootNickCache.get(root.id) || '' }
    }
    return out
}

function mapTopComments(list: RawComment[]): leafy.Plugin.SongComment[] {
    return list
        .map((raw) => toTopComment(raw))
        .filter((c): c is leafy.Plugin.SongComment => c !== null && !c.replyTo)
}


export function registerCommentCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getSongCommentCount', async ({ song }: CommentArgs = {}) => {
        const songId = await resolveSongId(song, errors)
        const res = await cgi('music.globalComment.CommentCountSrv', 'GetCmCount', {
            request: { biz_id: songId, biz_type: 1, biz_sub_type: 2 },
        })
        if (!cgiOk(res)) throw new errors.NetworkError('QQ 音乐评论数接口请求失败')
        const count = Number(res.body?.response?.count)
        if (!Number.isFinite(count) || count < 0) throw new errors.NetworkError('QQ 音乐评论数返回无效')
        return Math.round(count)
    })

    ctx.registerCommand('getSongComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const songId = await resolveSongId(song, errors)
        const { pageNo, size } = requirePage(page, pageSize, DEFAULT_PAGE_SIZE, errors)
        const key = `${songId}:new:${size}`
        const data = await fetchChainedPage(
            key,
            pageNo,
            (cursor, p) => fetchNewPage(songId, p, cursor, size, errors),
            errors,
        )
        const items = mapTopComments(data.comments)
        const result: leafy.Plugin.SongCommentPage = {
            items,
            isEnd: items.length === 0 || !data.hasMore,
            total: Math.round(data.total),
        }
        return result
    })

    ctx.registerCommand('getSongHotComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const songId = await resolveSongId(song, errors)
        const { pageNo, size } = requirePage(page, pageSize, DEFAULT_PAGE_SIZE, errors)
        const { hot: data } = await fetchHotLists(songId, pageNo, size, errors)
        const items = mapTopComments(data.comments)
        const result: leafy.Plugin.SongCommentPage = {
            items,
            isEnd: items.length === 0 || !data.hasMore,
            total: Math.round(data.total),
        }
        return result
    })

    ctx.registerCommand('getSongRecentHotComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const songId = await resolveSongId(song, errors)
        const { pageNo, size } = requirePage(page, pageSize, DEFAULT_PAGE_SIZE, errors)
        const { recent: data } = await fetchHotLists(songId, pageNo, size, errors)
        const items = mapTopComments(data.comments)
        const result: leafy.Plugin.SongCommentPage = {
            items,
            isEnd: items.length === 0 || !data.hasMore,
            ...(data.total > 0 ? { total: Math.round(data.total) } : {}),
        }
        return result
    })

    ctx.registerCommand(
        'getSongCommentReplies',
        async ({ song, commentId = '', page, pageSize }: RepliesArgs = {}) => {
            const songId = await resolveSongId(song, errors)
            if (typeof commentId !== 'string' || !commentId.trim()) {
                throw new errors.BadRequest('缺少评论标识')
            }
            const rootId = commentId.trim()
            const { pageNo, size } = requirePage(page, pageSize, DEFAULT_REPLY_PAGE_SIZE, errors)
            const key = `${songId}:reply:${rootId}:${size}`
            const data = await fetchChainedPage(
                key,
                pageNo,
                (cursor, p) => fetchRepliesPage(songId, rootId, p, cursor, size, errors),
                errors,
            )
            const root = { id: rootId, nickname: rootNickCache.get(rootId) || '' }
            const items = data.comments
                .map((raw) => toReplyComment(raw, root))
                .filter((c): c is leafy.Plugin.SongComment => c !== null)
            const result: leafy.Plugin.SongCommentPage = {
                items,
                isEnd: items.length === 0 || !data.hasMore,
                ...(pageNo === 1 && data.total > 0 ? { total: Math.round(data.total) } : {}),
            }
            return result
        },
    )
}
