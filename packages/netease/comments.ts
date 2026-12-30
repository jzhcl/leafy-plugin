import { call, type NcmResponse } from './ncm.ts'

const DEFAULT_PAGE_SIZE = 20
/** 精彩评论快照上限（同时是单次 comment_new 的 pageSize 上限） */
const HOT_SNAPSHOT_LIMIT = 100
const HOT_SNAPSHOT_TTL_MS = 5 * 60 * 1000
const MAX_PAGE_SIZE = 100
/** 游标缓存有效期：面板停留期间足够，过期重走 */
const CURSOR_TTL_MS = 10 * 60 * 1000
const MAX_CURSOR_ENTRIES = 50
/** 游标缺失时最多从第 1 页重走这么多页去补齐；再远直接让调用方重开面板（避免为超大页码跑成百上千次请求） */
const MAX_CURSOR_WALK = 10

interface CommentArgs {
    song?: { pluginSongId?: string | number }
}

interface PagedCommentArgs extends CommentArgs {
    page?: number
    pageSize?: number
}

interface RepliesArgs extends PagedCommentArgs {
    commentId?: string
}

interface RawUser {
    nickname?: string
    avatarUrl?: string
}

interface RawReplied {
    user?: RawUser
    beRepliedCommentId?: number | string
    content?: string
}

interface RawComment {
    commentId?: number | string
    content?: string
    time?: number
    likedCount?: number
    user?: RawUser
    parentCommentId?: number | string
    beReplied?: RawReplied[] | null
    showFloorComment?: { replyCount?: number } | null
}

interface RawCommentNewData {
    comments?: RawComment[]
    totalCount?: number
    hasMore?: boolean
    cursor?: string | number
}

interface RawFloorData {
    comments?: RawComment[]
    totalCount?: number
    hasMore?: boolean
    time?: string | number
}

const ok = (res: NcmResponse | undefined): boolean =>
    res?.status === 200 && Number(res?.body?.code) === 200

/** 头像统一升 https，避免混合内容拦截；空串 → undefined（调用处省略字段） */
function toHttps(url: unknown): string | undefined {
    if (typeof url !== 'string') return undefined
    const trimmed = url.trim()
    if (!trimmed) return undefined
    return trimmed.replace(/^http:\/\//, 'https://')
}

/** 原始评论 → 契约 SongComment；缺 commentId 的脏数据丢弃 */
function toComment(raw: RawComment): leafy.Plugin.SongComment | null {
    if (!raw || raw.commentId == null) return null
    const id = String(raw.commentId)
    if (!id) return null
    const nickname = typeof raw.user?.nickname === 'string' ? raw.user.nickname.trim() : ''
    const avatar = toHttps(raw.user?.avatarUrl)
    const time = Number(raw.time)
    const liked =
        typeof raw.likedCount === 'number' && Number.isFinite(raw.likedCount) ? raw.likedCount : null

    // 被回复对象：beReplied[0].beRepliedCommentId 可能是楼主（顶层评论），也可能是同楼的另一条回复
    const replied = raw.beReplied?.[0]
    const targetRaw = replied?.beRepliedCommentId
    const targetNick =
        typeof replied?.user?.nickname === 'string' ? replied.user.nickname.trim() : ''
    const replyTo =
        targetRaw !== undefined && targetRaw !== null && String(targetRaw) !== '' && targetNick
            ? { id: String(targetRaw), nickname: targetNick }
            : null

    // 回复数只挂在顶层评论上（comment_new 的 showFloorComment.replyCount）
    const rc = Number(raw.showFloorComment?.replyCount)
    const replyCount = !replyTo && Number.isFinite(rc) && rc > 0 ? Math.round(rc) : null

    return {
        id,
        content: typeof raw.content === 'string' ? raw.content : '',
        user: { nickname, ...(avatar ? { avatar } : {}) },
        createdAt: Number.isFinite(time) ? time : 0,
        ...(liked !== null ? { likedCount: liked } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(replyCount !== null ? { replyCount } : {}),
    }
}

function mapComments(list: unknown): leafy.Plugin.SongComment[] {
    if (!Array.isArray(list)) return []
    return list
        .map((c) => toComment(c as RawComment))
        .filter((c): c is leafy.Plugin.SongComment => c !== null)
}

/** 顶层评论：契约要求列表里只放不带 replyTo 的评论，混进来的回复在这里挡掉 */
function topLevel(list: leafy.Plugin.SongComment[]): leafy.Plugin.SongComment[] {
    return list.filter((c) => !c.replyTo)
}

function requireSongId(song: CommentArgs['song'], errors: PluginErrors): string {
    const pluginSongId = song?.pluginSongId
    if (pluginSongId === undefined || pluginSongId === null || String(pluginSongId).trim() === '') {
        throw new errors.BadRequest('缺少歌曲标识')
    }
    return String(pluginSongId)
}

function requirePage(page: unknown, pageSize: unknown, errors: PluginErrors): { pageNo: number; size: number } {
    const pageNo = Number(page)
    const size = Number(pageSize)
    if (!Number.isInteger(pageNo) || pageNo < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
        throw new errors.BadRequest('分页参数 pageSize 不合法')
    }
    return { pageNo, size }
}


interface CursorEntry {
    at: number
    page: number
    value: string | number
}

const cursorCache = new Map<string, CursorEntry>()

function readCursor(key: string, page: number): string | number | null {
    const entry = cursorCache.get(key)
    if (!entry || entry.page !== page || Date.now() - entry.at > CURSOR_TTL_MS) return null
    return entry.value
}

function writeCursor(key: string, page: number, value: string | number): void {
    cursorCache.delete(key)
    cursorCache.set(key, { at: Date.now(), page, value })
    while (cursorCache.size > MAX_CURSOR_ENTRIES) {
        const oldest = cursorCache.keys().next().value
        if (oldest === undefined) break
        cursorCache.delete(oldest)
    }
}

function hasCursorValue(value: unknown): boolean {
    return value !== undefined && value !== null && String(value) !== ''
}


async function fetchCommentNew(
    id: string,
    pageNo: number,
    cursor: string | number,
    size: number,
    errors: PluginErrors,
): Promise<RawCommentNewData> {
    const res = await call('comment_new', {
        id,
        type: 0,
        pageNo,
        pageSize: size,
        sortType: 3,
        cursor,
    })
    if (!ok(res)) throw new errors.NetworkError('网易云评论接口请求失败')
    return ((res.body as { data?: RawCommentNewData } | undefined)?.data ?? {})
}

/**
 * 取 comment_new 第 pageNo 页（时间倒序顶层评论）。
 * 游标链：第 n 页需要第 n-1 页返回的 cursor；命中缓存直接用，缺失则从第 1 页重走到 target 页。
 */
async function fetchCommentNewPage(
    id: string,
    pageNo: number,
    size: number,
    errors: PluginErrors,
): Promise<RawCommentNewData> {
    const key = `comments:${id}`
    let cursor: string | number = '0'

    if (pageNo > 1) {
        const cached = readCursor(key, pageNo)
        if (cached !== null) {
            cursor = cached
        } else {
            if (pageNo - 1 > MAX_CURSOR_WALK) {
                throw new errors.BadRequest('评论翻页已失效，请重新打开评论')
            }
            let walkCursor: string | number = '0'
            let beyondEnd = false
            for (let p = 1; p < pageNo; p++) {
                const data = await fetchCommentNew(id, p, walkCursor, size, errors)
                const next = data.cursor
                if (data.hasMore !== true || !hasCursorValue(next)) {
                    beyondEnd = true
                    break
                }
                writeCursor(key, p + 1, next as string | number)
                walkCursor = next as string | number
            }
            if (beyondEnd) return { comments: [], hasMore: false, cursor: '' }
            const resolved = readCursor(key, pageNo)
            if (resolved === null) return { comments: [], hasMore: false, cursor: '' }
            cursor = resolved
        }
    }

    const data = await fetchCommentNew(id, pageNo, cursor, size, errors)
    if (data.hasMore === true && hasCursorValue(data.cursor)) {
        writeCursor(key, pageNo + 1, data.cursor as string | number)
    }
    return data
}


interface HotSnapshot {
    at: number
    value: Promise<leafy.Plugin.SongComment[]>
}

const hotSnapshots = new Map<string, HotSnapshot>()

function loadHotSnapshot(id: string, errors: PluginErrors): Promise<leafy.Plugin.SongComment[]> {
    const hit = hotSnapshots.get(id)
    if (hit && Date.now() - hit.at < HOT_SNAPSHOT_TTL_MS) return hit.value

    const value = (async () => {
        const res = await call('comment_new', {
            id,
            type: 0,
            pageNo: 1,
            pageSize: HOT_SNAPSHOT_LIMIT,
            sortType: 2,
        })
        if (!ok(res)) throw new errors.NetworkError('网易云精彩评论接口请求失败')
        const list = (res.body as { data?: RawCommentNewData } | undefined)?.data?.comments
        return topLevel(mapComments(list))
    })()
    hotSnapshots.set(id, { at: Date.now(), value })
    void value.catch(() => {
        if (hotSnapshots.get(id)?.value === value) hotSnapshots.delete(id)
    })
    while (hotSnapshots.size > MAX_CURSOR_ENTRIES) {
        const oldest = hotSnapshots.keys().next().value
        if (oldest === undefined) break
        hotSnapshots.delete(oldest)
    }
    return value
}


async function fetchFloor(
    id: string,
    commentId: string,
    time: string | number,
    size: number,
    errors: PluginErrors,
): Promise<RawFloorData> {
    const res = await call('comment_floor', {
        id,
        type: 0,
        parentCommentId: commentId,
        time,
        limit: size,
    })
    if (!ok(res)) throw new errors.NetworkError('网易云评论回复接口请求失败')
    return ((res.body as { data?: RawFloorData } | undefined)?.data ?? {})
}

/**
 * 取某条顶层评论下第 pageNo 页回复。
 * time 链：第 1 页 -1，第 n 页用第 n-1 页返回的 time；缺失时从第 1 页重走补齐。
 */
async function fetchFloorPage(
    id: string,
    commentId: string,
    pageNo: number,
    size: number,
    errors: PluginErrors,
): Promise<RawFloorData> {
    const key = `replies:${id}:${commentId}`
    let time: string | number = -1

    if (pageNo > 1) {
        const cached = readCursor(key, pageNo)
        if (cached !== null) {
            time = cached
        } else {
            if (pageNo - 1 > MAX_CURSOR_WALK) {
                throw new errors.BadRequest('回复翻页已失效，请重新打开评论')
            }
            let walkTime: string | number = -1
            let beyondEnd = false
            for (let p = 1; p < pageNo; p++) {
                const data = await fetchFloor(id, commentId, walkTime, size, errors)
                const next = data.time
                if (data.hasMore !== true || !hasCursorValue(next)) {
                    beyondEnd = true
                    break
                }
                writeCursor(key, p + 1, next as string | number)
                walkTime = next as string | number
            }
            if (beyondEnd) return { comments: [], hasMore: false, time: '' }
            const resolved = readCursor(key, pageNo)
            if (resolved === null) return { comments: [], hasMore: false, time: '' }
            time = resolved
        }
    }

    const data = await fetchFloor(id, commentId, time, size, errors)
    if (data.hasMore === true && hasCursorValue(data.time)) {
        writeCursor(key, pageNo + 1, data.time as string | number)
    }
    return data
}


export function registerCommentCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getSongCommentCount', async ({ song }: CommentArgs = {}) => {
        const id = requireSongId(song, errors)
        const res = await call('comment_new', {
            id,
            type: 0,
            pageNo: 1,
            pageSize: 1,
            sortType: 3,
        })
        if (!ok(res)) throw new errors.NetworkError('网易云评论数接口请求失败')
        const total = Number((res.body as { data?: { totalCount?: number } } | undefined)?.data?.totalCount)
        if (!Number.isFinite(total) || total < 0) throw new errors.NetworkError('网易云评论数返回无效')
        return Math.round(total)
    })

    ctx.registerCommand('getSongComments', async ({ song, page = 1, pageSize = DEFAULT_PAGE_SIZE }: PagedCommentArgs = {}) => {
        const id = requireSongId(song, errors)
        const { pageNo, size } = requirePage(page, pageSize, errors)
        const data = await fetchCommentNewPage(id, pageNo, size, errors)
        const items = topLevel(mapComments(data.comments))
        const total = Number(data.totalCount)
        return {
            items,
            isEnd: items.length === 0 || data.hasMore !== true,
            ...(Number.isFinite(total) && total >= 0 ? { total: Math.round(total) } : {}),
        }
    })

    ctx.registerCommand('getSongHotComments', async ({ song, page = 1, pageSize = DEFAULT_PAGE_SIZE }: PagedCommentArgs = {}) => {
        const id = requireSongId(song, errors)
        const { pageNo, size } = requirePage(page, pageSize, errors)
        const snapshot = await loadHotSnapshot(id, errors)
        const start = (pageNo - 1) * size
        const items = snapshot.slice(start, start + size)
        return {
            items,
            isEnd: start + items.length >= snapshot.length,
        }
    })

    ctx.registerCommand(
        'getSongCommentReplies',
        async ({ song, commentId = '', page = 1, pageSize = 10 }: RepliesArgs = {}) => {
            const id = requireSongId(song, errors)
            if (typeof commentId !== 'string' || !commentId.trim()) {
                throw new errors.BadRequest('缺少评论标识')
            }
            const { pageNo, size } = requirePage(page, pageSize, errors)
            const data = await fetchFloorPage(id, commentId.trim(), pageNo, size, errors)
            const items = mapComments(data.comments)
            const total = Number(data.totalCount)
            return {
                items,
                isEnd: items.length === 0 || data.hasMore !== true,
                ...(pageNo === 1 && Number.isFinite(total) && total > 0 ? { total: Math.round(total) } : {}),
            }
        },
    )
}
