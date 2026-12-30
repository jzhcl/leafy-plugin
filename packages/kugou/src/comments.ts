
import { commentCount, commentFloor, commentMainList, commentRank } from './api.ts'
import { readKugouMeta } from './mapper.ts'
import { resolveImage } from './utils/url.ts'

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 30
const MAX_NICK_ENTRIES = 500
const MAX_SPECIAL_ENTRIES = 200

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

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim())

/** 东八区本地时间串 → 毫秒时间戳；无效返回 0 */
function parseAddtime(value: unknown): number {
    const text = trimmed(value)
    if (!text) return 0
    const parsed = Date.parse(`${text.replace(' ', 'T')}+08:00`)
    return Number.isFinite(parsed) ? parsed : 0
}

function likedCountOf(raw: any): number | undefined {
    const like = raw?.like
    if (like && typeof like === 'object' && typeof like.count === 'number') return like.count
    if (typeof raw?.likenum === 'number') return raw.likenum
    return undefined
}

/** 顶层评论的回复数：主列表是 `reply_num`，排行接口是 `comments_num`；0 视为「无回复」省略（契约要求） */
function replyCountOf(raw: any): number | undefined {
    const a = Number(raw?.reply_num)
    const b = Number(raw?.comments_num)
    if (raw?.reply_num !== undefined && Number.isFinite(a) && a > 0) return a
    if (raw?.comments_num !== undefined && Number.isFinite(b) && b > 0) return b
    return undefined
}

function mapImages(raw: any): leafy.Plugin.SongCommentImage[] | undefined {
    if (!Array.isArray(raw?.images)) return undefined
    const out: leafy.Plugin.SongCommentImage[] = []
    for (const img of raw.images) {
        const url = resolveImage(img?.url ?? (typeof img === 'string' ? img : ''), 400)
        if (url) out.push({ url })
    }
    return out.length ? out : undefined
}

/** 最近见过的顶层评论 id → 昵称（给「直接回复楼主」的 replyTo.nickname 兜底） */
const rootNickCache = new Map<string, string>()
const specialIdCache = new Map<string, string>()

function remember(map: Map<string, string>, key: string, value: string, max: number): void {
    if (!key || !value) return
    if (map.size >= max) {
        const oldest = map.keys().next().value
        if (oldest !== undefined) map.delete(oldest)
    }
    map.set(key, value)
}

function mapTopComment(raw: any): leafy.Plugin.SongComment | null {
    const id = trimmed(raw?.id)
    if (!id) return null
    const comment: leafy.Plugin.SongComment = {
        id,
        content: typeof raw?.content === 'string' ? raw.content : String(raw?.content ?? ''),
        user: {
            nickname: trimmed(raw?.user_name) || '酷狗用户',
            ...(resolveImage(raw?.user_pic ?? raw?.avatar, 100)
                ? { avatar: resolveImage(raw?.user_pic ?? raw?.avatar, 100) }
                : {}),
        },
        createdAt: parseAddtime(raw?.addtime),
    }
    const liked = likedCountOf(raw)
    if (liked !== undefined) comment.likedCount = liked
    const replies = replyCountOf(raw)
    if (replies !== undefined) comment.replyCount = replies
    const images = mapImages(raw)
    if (images) comment.images = images
    return comment
}

function mapReply(raw: any, rootId: string, rootNick: string): leafy.Plugin.SongComment | null {
    const base = mapTopComment(raw)
    if (!base) return null
    // 契约：replyCount 只挂顶层评论，回复项一律不带（floor 原始字段里也有 reply_num/comments_num=0）
    const { replyCount: _replyCount, ...reply } = base
    const pid = Number(raw?.pid ?? 0)
    const replyToId = pid > 0 ? trimmed(raw?.pid) : rootId
    const repliedNick = pid > 0 ? trimmed(raw?.puser_name ?? raw?.puser) || '' : rootNick
    return { ...reply, replyTo: { id: replyToId || rootId, nickname: repliedNick } }
}

function resolveSongKeys(song: CommentSong | undefined, errors: PluginErrors): { hash: string; mixSongId: string } {
    const pluginSongId = trimmed(song?.pluginSongId)
    const meta = readKugouMeta(song?.meta)
    const hash = (meta?.hash || pluginSongId).trim()
    if (!hash) throw new errors.BadRequest('缺少歌曲标识')
    const mixSongId = trimmed(meta?.mixSongId)
    return { hash, mixSongId }
}

function requireMix(song: CommentSong | undefined, errors: PluginErrors): { hash: string; mixSongId: string } {
    const keys = resolveSongKeys(song, errors)
    if (!keys.mixSongId) throw new errors.BadRequest('缺少歌曲评论标识（mixsongid）')
    return keys
}

function resolvePaging(page: unknown, pageSize: unknown, errors: PluginErrors): { page: number; pageSize: number } {
    const p = page === undefined ? 1 : Number(page)
    const size = pageSize === undefined ? DEFAULT_PAGE_SIZE : Number(pageSize)
    if (!Number.isInteger(p) || p < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
        throw new errors.BadRequest('分页参数 pageSize 不合法')
    }
    return { page: p, pageSize: size }
}

async function call<T>(promise: Promise<T>, fallbackMessage: string, errors: PluginErrors): Promise<T> {
    try {
        return await promise
    } catch {
        throw new errors.NetworkError(fallbackMessage)
    }
}

export function registerCommentCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getSongCommentCount', async ({ song }: CommentArgs = {}) => {
        const pluginSongId = trimmed(song?.pluginSongId)
        const meta = readKugouMeta(song?.meta)
        const hash = (meta?.hash || pluginSongId).trim()
        if (!hash) throw new errors.BadRequest('缺少歌曲标识')
        const res = await call(commentCount(hash), '酷狗音乐评论数接口请求失败', errors)
        const body = res.body && typeof res.body === 'object' ? res.body : {}
        const direct = Number(body[hash] ?? body[hash.toUpperCase()] ?? body[hash.toLowerCase()])
        if (Number.isFinite(direct)) return direct
        const first = Object.values(body).map(Number).find((n) => Number.isFinite(n))
        return typeof first === 'number' ? first : 0
    })

    ctx.registerCommand('getSongComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const keys = requireMix(song, errors)
        const paging = resolvePaging(page, pageSize, errors)
        const res = await call(
            commentRank({ mode: 'newest', mixsongid: keys.mixSongId, hash: keys.hash, page: paging.page, pagesize: paging.pageSize }),
            '酷狗音乐评论接口请求失败',
            errors,
        )
        const body = res.body ?? {}
        const raw: any[] = Array.isArray(body.list) ? body.list : []
        const items: leafy.Plugin.SongComment[] = []
        for (const item of raw) {
            const mapped = mapTopComment(item)
            if (!mapped) continue
            items.push(mapped)
            remember(rootNickCache, mapped.id, mapped.user.nickname, MAX_NICK_ENTRIES)
            const sid = trimmed(item?.special_child_id)
            if (sid) remember(specialIdCache, keys.hash, sid, MAX_SPECIAL_ENTRIES)
        }
        const total = Number(body.count) > 0 ? Number(body.count) : Number(body.combine_count)
        const totalValid = Number.isFinite(total) && total > 0 ? total : undefined
        const isEnd = items.length === 0 || (totalValid !== undefined ? paging.page * paging.pageSize >= totalValid : items.length < paging.pageSize)
        const page0: leafy.Plugin.SongCommentPage = { items, isEnd }
        if (totalValid !== undefined) page0.total = totalValid
        return page0
    })

    ctx.registerCommand('getSongHotComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const keys = requireMix(song, errors)
        const paging = resolvePaging(page, pageSize, errors)
        const res = await call(
            commentMainList({ mixsongid: keys.mixSongId, hash: keys.hash, page: paging.page, pagesize: paging.pageSize }),
            '酷狗音乐精彩评论接口请求失败',
            errors,
        )
        const body = res.body ?? {}
        const raw: any[] = Array.isArray(body.list) ? body.list : []
        const items: leafy.Plugin.SongComment[] = []
        for (const item of raw) {
            const mapped = mapTopComment(item)
            if (!mapped) continue
            items.push(mapped)
            remember(rootNickCache, mapped.id, mapped.user.nickname, MAX_NICK_ENTRIES)
            const sid = trimmed(item?.special_child_id)
            if (sid) remember(specialIdCache, keys.hash, sid, MAX_SPECIAL_ENTRIES)
        }
        const maxPage = Number(body.maxPage)
        const isEnd =
            items.length === 0 ||
            (Number.isFinite(maxPage) && maxPage > 0 ? paging.page >= maxPage : items.length < paging.pageSize)
        const page0: leafy.Plugin.SongCommentPage = { items, isEnd }
        const total = Number(body.count) > 0 ? Number(body.count) : Number(body.combine_count)
        if (Number.isFinite(total) && total > 0) page0.total = total
        return page0
    })

    ctx.registerCommand('getSongRecentHotComments', async ({ song, page, pageSize }: PagedCommentArgs = {}) => {
        const keys = requireMix(song, errors)
        const paging = resolvePaging(page, pageSize, errors)
        const res = await call(
            commentRank({ mode: 'topliked', mixsongid: keys.mixSongId, hash: keys.hash, page: paging.page, pagesize: paging.pageSize }),
            '酷狗音乐热评接口请求失败',
            errors,
        )
        const body = res.body ?? {}
        const raw: any[] = Array.isArray(body.list) ? body.list : []
        const items: leafy.Plugin.SongComment[] = []
        for (const item of raw) {
            const mapped = mapTopComment(item)
            if (!mapped) continue
            items.push(mapped)
            remember(rootNickCache, mapped.id, mapped.user.nickname, MAX_NICK_ENTRIES)
            const sid = trimmed(item?.special_child_id)
            if (sid) remember(specialIdCache, keys.hash, sid, MAX_SPECIAL_ENTRIES)
        }
        const total = Number(body.count) > 0 ? Number(body.count) : Number(body.combine_count)
        const totalValid = Number.isFinite(total) && total > 0 ? total : undefined
        const isEnd = items.length === 0 || (totalValid !== undefined ? paging.page * paging.pageSize >= totalValid : items.length < paging.pageSize)
        const page0: leafy.Plugin.SongCommentPage = { items, isEnd }
        if (totalValid !== undefined) page0.total = totalValid
        return page0
    })

    ctx.registerCommand('getSongCommentReplies', async ({ song, commentId, page, pageSize }: RepliesArgs = {}) => {
        const keys = requireMix(song, errors)
        const tid = trimmed(commentId)
        if (!tid) throw new errors.BadRequest('缺少评论标识')
        const paging = resolvePaging(page, pageSize, errors)

        // 楼层接口要 special_child_id（评论池资源 id）；没在列表里见过时先取一次主列表补齐
        let specialId = specialIdCache.get(keys.hash) ?? ''
        if (!specialId) {
            const probeRes = await call(
                commentMainList({ mixsongid: keys.mixSongId, hash: keys.hash, page: 1, pagesize: 1 }),
                '酷狗音乐评论接口请求失败',
                errors,
            )
            const probeBody = probeRes.body ?? {}
            specialId = trimmed(probeBody.childrenid) || trimmed(probeBody.list?.[0]?.special_child_id)
            if (specialId) remember(specialIdCache, keys.hash, specialId, MAX_SPECIAL_ENTRIES)
        }
        if (!specialId) throw new errors.UnavailableError('该歌曲的评论楼层暂不可用')

        const res = await call(
            commentFloor({
                specialId,
                tid,
                mixsongid: keys.mixSongId,
                page: paging.page,
                pagesize: paging.pageSize,
            }),
            '酷狗音乐评论回复接口请求失败',
            errors,
        )
        const body = res.body ?? {}
        const raw: any[] = Array.isArray(body.list) ? body.list : []
        const rootNick = rootNickCache.get(tid) ?? ''
        const items: leafy.Plugin.SongComment[] = []
        for (const item of raw) {
            const mapped = mapReply(item, tid, rootNick)
            if (mapped) items.push(mapped)
        }
        const total = Number(body.comments_num)
        const totalValid = Number.isFinite(total) && total > 0 ? total : undefined
        const isEnd = items.length === 0 || (totalValid !== undefined ? paging.page * paging.pageSize >= totalValid : items.length < paging.pageSize)
        const page0: leafy.Plugin.SongCommentPage = { items, isEnd }
        if (totalValid !== undefined) page0.total = totalValid
        return page0
    })
}

