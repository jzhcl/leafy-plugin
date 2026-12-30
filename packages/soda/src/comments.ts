
import { comments as fetchComments } from './api.ts'
import { readTrackId } from './mapper.ts'
import { resolveImage } from './utils/image.ts'

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 20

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

function trimmed(value: unknown): string {
    if (typeof value === 'string') return value.trim()
    if (value === undefined || value === null) return ''
    return String(value).trim()
}

function num(value: unknown): number {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

function resolvePaging(page: unknown, pageSize: unknown, errors: PluginErrors): { page: number; pageSize: number } {
    const p = page === undefined ? 1 : Number(page)
    const size = pageSize === undefined ? DEFAULT_PAGE_SIZE : Number(pageSize)
    if (!Number.isInteger(p) || p < 1) throw new errors.BadRequest('分页参数 page 不合法')
    if (!Number.isInteger(size) || size < 1 || size > 100) throw new errors.BadRequest('分页参数 pageSize 不合法')
    return { page: p, pageSize: Math.min(size, MAX_PAGE_SIZE) }
}

function requireTrackId(song: CommentSong | undefined, errors: PluginErrors): string {
    const trackId = readTrackId(song)
    if (!trackId) throw new errors.BadRequest('缺少歌曲标识')
    return trackId
}

function firstImageUrl(value: any): string {
    if (!value) return ''
    if (typeof value === 'string') return /^https?:\/\//i.test(value) ? value : ''
    if (Array.isArray(value)) {
        for (const item of value) {
            const url = firstImageUrl(item)
            if (url) return url
        }
        return ''
    }
    if (typeof value === 'object') {
        return firstImageUrl(value.urls) || firstImageUrl(value.url)
    }
    return ''
}

function isStickerUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        const sc = parsed.searchParams.get('sc') ?? ''
        return parsed.searchParams.get('s') === 'sticker_comment' || sc.toLowerCase().startsWith('sticker')
    } catch {
        return /[?&]s=sticker_comment(?:&|$)/.test(url)
    }
}

function mapImages(raw: any): leafy.Plugin.SongCommentImage[] {
    const list: any[] = Array.isArray(raw?.image_list) ? raw.image_list : []
    const out: leafy.Plugin.SongCommentImage[] = []
    const seen = new Set<string>()
    for (const item of list) {
        const url = firstImageUrl(item?.origin_url) || firstImageUrl(item?.medium_url) || firstImageUrl(item?.thumb_url)
        if (!url || seen.has(url)) continue
        seen.add(url)
        out.push(isStickerUrl(url) ? { url, sticker: true } : { url })
    }
    return out
}

function mapComment(raw: any): leafy.Plugin.SongComment | null {
    const id = trimmed(raw?.id)
    if (!id) return null

    const user = raw?.user && typeof raw.user === 'object' ? raw.user : {}
    const artist = raw?.user_artist_info?.artist_brief
    const nickname =
        trimmed(user.nickname) || trimmed(artist?.name) || '汽水音乐用户'
    const avatar =
        resolveImage(user.url_avatar, 100) ??
        resolveImage(user.thumb_avatar_url, 100) ??
        resolveImage(user.medium_avatar_url, 100) ??
        resolveImage(artist?.url_avatar, 100) ??
        resolveImage(artist?.thumb_avatar_url, 100)

    const content = typeof raw?.content === 'string' ? raw.content : String(raw?.content ?? '')
    const images = mapImages(raw)
    const comment: leafy.Plugin.SongComment = {
        id,
        content,
        user: {
            nickname,
            ...(avatar ? { avatar } : {}),
        },
        createdAt: num(raw?.time_created) * 1000,
    }
    if (raw?.count_digged !== undefined) {
        const liked = num(raw.count_digged)
        if (liked >= 0) comment.likedCount = liked
    }
    if (images.length > 0) comment.images = images
    return comment
}

async function loadPage(
    args: PagedCommentArgs,
    sortType: 'time' | 'hot',
    errors: PluginErrors,
    includeTotal: boolean,
): Promise<leafy.Plugin.SongCommentPage> {
    const trackId = requireTrackId(args.song, errors)
    const paging = resolvePaging(args.page, args.pageSize, errors)
    const cursor = paging.page > 1 ? String((paging.page - 1) * paging.pageSize) : ''

    let body: any
    try {
        body = await fetchComments(trackId, { cursor, count: paging.pageSize, sortType })
    } catch {
        throw new errors.NetworkError('汽水音乐评论接口请求失败')
    }
    if (body?.status_code !== undefined && Number(body.status_code) !== 0) {
        throw new errors.NetworkError('汽水音乐评论接口请求失败')
    }

    const rawList: any[] = Array.isArray(body?.comments) ? body.comments : []
    const items = rawList.map(mapComment).filter((c): c is leafy.Plugin.SongComment => c !== null)
    const page: leafy.Plugin.SongCommentPage = {
        items,
        isEnd: items.length === 0 || body?.has_more !== true,
    }
    if (includeTotal) {
        const total = Number(body?.count)
        if (Number.isFinite(total) && total > 0) page.total = total
    }
    return page
}

export function registerCommentCommands(ctx: PluginContext): void {
    const errors = ctx.sdk.errors

    ctx.registerCommand('getSongCommentCount', async (args: CommentArgs = {}) => {
        const trackId = requireTrackId(args.song, errors)
        let body: any
        try {
            body = await fetchComments(trackId, { count: 1, sortType: 'hot' })
        } catch {
            throw new errors.NetworkError('汽水音乐评论接口请求失败')
        }
        if (body?.status_code !== undefined && Number(body.status_code) !== 0) {
            throw new errors.NetworkError('汽水音乐评论接口请求失败')
        }
        const count = Number(body?.count)
        return Number.isFinite(count) && count > 0 ? Math.round(count) : 0
    })

    ctx.registerCommand('getSongComments', async (args: PagedCommentArgs = {}) =>
        loadPage(args, 'time', errors, true),
    )

    ctx.registerCommand('getSongHotComments', async (args: PagedCommentArgs = {}) =>
        loadPage(args, 'hot', errors, false),
    )
}
