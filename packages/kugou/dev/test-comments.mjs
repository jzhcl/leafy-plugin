import { load, assert } from './harness.mjs'

export const name = 'comments'

const commentOk = (c, label) => {
    assert(typeof c?.id === 'string' && c.id.length > 0, `${label}: id 缺失`)
    assert(typeof c.content === 'string', `${label}: content 不是字符串`)
    assert(c.user && typeof c.user.nickname === 'string' && c.user.nickname.length > 0, `${label}: user.nickname 缺失`)
    assert(typeof c.createdAt === 'number' && c.createdAt > 0, `${label}: createdAt 无效`)
    assert(c.replyTo === undefined, `${label}: 顶层评论不应带 replyTo`)
}

export async function run(credential) {
    const commands = await load(credential)
    const found = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 1 })
    const song = found.items?.[0]
    assert(song?.pluginSongId, '搜索无结果，无法取评论')

    const count = await commands.get('getSongCommentCount')({ song })
    assert(typeof count === 'number' && count > 0, `评论数无效：${count}`)

    const all = await commands.get('getSongComments')({ song, page: 1, pageSize: 3 })
    assert(Array.isArray(all.items) && all.items.length === 3, `全部评论首页应 3 条，实际 ${all.items.length}`)
    all.items.forEach((c, i) => commentOk(c, `all[${i}]`))
    for (const c of all.items) {
        assert(c.replyCount === undefined || c.replyCount > 0, `顶层评论 replyCount=0 应省略：${JSON.stringify(c.replyCount)}`)
    }
    assert(typeof all.isEnd === 'boolean' && all.isEnd === false, '全部评论首页 isEnd 应为 false')
    assert(typeof all.total === 'number' && all.total > 0, '全部评论缺少 total')
    for (let i = 1; i < all.items.length; i++) {
        assert(all.items[i - 1].createdAt >= all.items[i].createdAt, '全部评论应按时间倒序（最新在前）')
    }
    const all2 = await commands.get('getSongComments')({ song, page: 2, pageSize: 3 })
    assert(all2.items.length === 3, '全部评论第二页应 3 条')
    assert(!all2.items.some((a) => all.items.some((b) => a.id === b.id)), '全部评论两页出现重复')

    const hot = await commands.get('getSongHotComments')({ song, page: 1, pageSize: 5 })
    assert(Array.isArray(hot.items) && hot.items.length > 0 && hot.items.length <= 5, `精彩评论条数非法：${hot.items.length}`)
    hot.items.forEach((c, i) => commentOk(c, `hot[${i}]`))
    assert(typeof hot.isEnd === 'boolean', '精彩评论 isEnd 缺失')

    const recentHot = await commands.get('getSongRecentHotComments')({ song, page: 1, pageSize: 5 })
    assert(Array.isArray(recentHot.items) && recentHot.items.length > 0, `热评条数为空：${recentHot.items.length}`)
    recentHot.items.forEach((c, i) => commentOk(c, `recentHot[${i}]`))
    assert(typeof recentHot.isEnd === 'boolean', '热评 isEnd 缺失')
    if (typeof recentHot.items[0].likedCount === 'number' && typeof recentHot.items[recentHot.items.length - 1].likedCount === 'number') {
        assert(recentHot.items[0].likedCount >= recentHot.items[recentHot.items.length - 1].likedCount, '热评应按点赞倒序')
    }

    const pool = [...hot.items, ...all.items, ...recentHot.items]
    const hasReplyCount = pool.some((c) => typeof c.replyCount === 'number' && c.replyCount > 0)
    assert(hasReplyCount, '顶层评论应带 replyCount')
    const root = pool.find((c) => (c.replyCount ?? 0) > 0) ?? hot.items[0]
    const replies = await commands.get('getSongCommentReplies')({ song, commentId: root.id, page: 1, pageSize: 5 })
    assert(Array.isArray(replies.items) && replies.items.length > 0, `回复为空：root=${root.id}`)
    for (const r of replies.items) {
        assert(typeof r.id === 'string' && r.id.length > 0, '回复 id 缺失')
        assert(r.replyTo && typeof r.replyTo.id === 'string' && r.replyTo.id.length > 0, '回复缺少 replyTo.id')
        assert(typeof r.replyTo.nickname === 'string', '回复缺少 replyTo.nickname')
        assert(r.replyCount === undefined, `回复不应带 replyCount（契约仅顶层评论有）：${r.replyCount}`)
    }
    assert(typeof replies.isEnd === 'boolean', '回复 isEnd 缺失')

    for (const [cmd, args] of [
        ['getSongCommentCount', {}],
        ['getSongComments', { page: 1, pageSize: 5 }],
        ['getSongCommentReplies', { song, page: 1, pageSize: 5 }],
        ['getSongComments', { song: { pluginSongId: 'X' }, page: 1, pageSize: 5 }],
    ]) {
        let err = null
        try {
            await commands.get(cmd)(args)
        } catch (e) {
            err = e
        }
        assert(err?.code === 'bad-request', `${cmd} 缺参应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `count=${count} all=${all.items.length} hot=${hot.items.length} recentHot=${recentHot.items.length} replies=${replies.items.length}`
}
