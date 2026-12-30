// 评论命令探针：真网验证评论数、全部评论分页、精彩评论分页、楼层回复与字段契约。
import { load, assert } from './harness.mjs'

export const name = 'comments'

const HOT_SONG_ID = '186016'

const isCommentShape = (c) =>
    typeof c?.id === 'string' && c.id.length > 0 &&
    typeof c.content === 'string' &&
    typeof c.user?.nickname === 'string' &&
    typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) && c.createdAt > 0 &&
    (c.likedCount === undefined || (typeof c.likedCount === 'number' && Number.isFinite(c.likedCount))) &&
    (c.user.avatar === undefined || /^https:\/\//.test(c.user.avatar)) &&
    (c.replyTo === undefined ||
        (typeof c.replyTo?.id === 'string' && c.replyTo.id.length > 0 &&
         typeof c.replyTo?.nickname === 'string' && c.replyTo.nickname.length > 0)) &&
    (c.replyCount === undefined ||
        (typeof c.replyCount === 'number' && Number.isInteger(c.replyCount) && c.replyCount > 0))

const isDescending = (items) =>
    items.every((c, i) => i === 0 || items[i - 1].createdAt >= c.createdAt)

async function expectCode(promise, code, label) {
    let err = null
    try {
        await promise
    } catch (e) {
        err = e
    }
    assert(err?.code === code, `${label} 应抛 ${code}，实际：${err?.code ?? err}`)
}

export async function run(cookie) {
    const commands = await load(cookie)
    const cmd = (name) => commands.get(name)
    const song = { pluginSongId: HOT_SONG_ID }

    assert(!commands.has('getSongRecentHotComments'), '网易云不应注册 getSongRecentHotComments')

    const count = await cmd('getSongCommentCount')({ song })
    assert(typeof count === 'number' && Number.isFinite(count) && count > 100000, `评论数异常：${count}`)

    const p1 = await cmd('getSongComments')({ song, page: 1, pageSize: 20 })
    assert(Array.isArray(p1.items) && p1.items.length === 20, `全部评论第 1 页应 20 条，实际 ${p1.items?.length}`)
    assert(p1.items.every(isCommentShape), '全部评论第 1 页字段不完整')
    assert(p1.items.every((c) => c.replyTo === undefined), '全部评论列表不应混入回复（带 replyTo）')
    assert(isDescending(p1.items), '全部评论未按时间倒序')
    assert(typeof p1.total === 'number' && p1.total > 100000, `total 异常：${p1.total}`)
    assert(Math.abs(p1.total - count) <= Math.max(50, count * 0.001), `total(${p1.total}) 与评论数(${count}) 偏差过大`)
    assert(p1.isEnd === false, '热门歌曲第 1 页不应到底')
    assert(p1.hot === undefined, '全部评论返回不应再带 hot 字段')

    const p2 = await cmd('getSongComments')({ song, page: 2, pageSize: 20 })
    assert(Array.isArray(p2.items) && p2.items.length === 20, `全部评论第 2 页应 20 条，实际 ${p2.items?.length}`)
    assert(p2.items.every(isCommentShape) && p2.items.every((c) => c.replyTo === undefined), '第 2 页字段/顶层约束不成立')
    assert(p2.items[0].createdAt <= p1.items[p1.items.length - 1].createdAt, '第 2 页时间应接在第 1 页之后')
    assert(isDescending(p2.items), '全部评论第 2 页未按时间倒序')
    assert(p2.isEnd === false, '第 2 页不应到底')

    const p4 = await cmd('getSongComments')({ song, page: 4, pageSize: 20 })
    assert(Array.isArray(p4.items) && p4.items.length === 20, `全部评论第 4 页应 20 条，实际 ${p4.items?.length}`)
    assert(p4.items.every(isCommentShape) && p4.items.every((c) => c.replyTo === undefined), '第 4 页字段/顶层约束不成立')
    assert(isDescending(p4.items), '全部评论第 4 页未按时间倒序')
    assert(p4.items[0].createdAt <= p2.items[p2.items.length - 1].createdAt, '第 4 页时间应在第 2 页之后')

    const h1 = await cmd('getSongHotComments')({ song, page: 1, pageSize: 20 })
    assert(Array.isArray(h1.items) && h1.items.length === 20, `精彩评论第 1 页应 20 条，实际 ${h1.items?.length}`)
    assert(h1.items.every(isCommentShape), '精彩评论第 1 页字段不完整')
    assert(h1.items.every((c) => c.replyTo === undefined), '精彩评论不应带 replyTo')
    assert((h1.items[0].likedCount ?? 0) > 10000, `精彩评论首条不是高赞评论：liked=${h1.items[0].likedCount}`)
    assert(h1.items.some((c) => typeof c.replyCount === 'number' && c.replyCount > 0), '精彩评论应带回复数（replyCount）')
    assert(h1.isEnd === false, '精彩评论第 1 页不应到底（快照上限内还有）')

    const h2 = await cmd('getSongHotComments')({ song, page: 2, pageSize: 20 })
    assert(Array.isArray(h2.items) && h2.items.length === 20, `精彩评论第 2 页应 20 条，实际 ${h2.items?.length}`)
    assert(h2.items.every(isCommentShape) && h2.items.every((c) => c.replyTo === undefined), '精彩评论第 2 页字段/顶层约束不成立')
    const h1Ids = new Set(h1.items.map((c) => c.id))
    assert(h2.items.every((c) => !h1Ids.has(c.id)), '精彩评论第 2 页不应与第 1 页重复（快照切片分页）')
    assert((h2.items[0].likedCount ?? 0) <= (h1.items[h1.items.length - 1].likedCount ?? 0) + 5000, `精彩评论第 2 页热度未延续：p1尾=${h1.items[h1.items.length - 1].likedCount}, p2首=${h2.items[0].likedCount}`)

    const hEnd = await cmd('getSongHotComments')({ song, page: 6, pageSize: 20 })
    assert(Array.isArray(hEnd.items) && hEnd.items.length === 0 && hEnd.isEnd === true,
        `精彩评论越界页应为空且 isEnd，实际 n=${hEnd.items?.length} isEnd=${hEnd.isEnd}`)

    const root = h1.items.find((c) => (c.replyCount ?? 0) > 10)
    assert(Boolean(root), '精彩评论里没有回复数 > 10 的顶层评论，无法验证楼层分页')
    const r1 = await cmd('getSongCommentReplies')({ song, commentId: root.id, page: 1, pageSize: 10 })
    assert(Array.isArray(r1.items) && r1.items.length === 10, `楼层第 1 页应 10 条，实际 ${r1.items?.length}`)
    assert(r1.items.every(isCommentShape), '回复字段不完整')
    assert(r1.items.every((c) => c.replyTo && typeof c.replyTo.id === 'string' && c.replyTo.id.length > 0), '每条回复都应带 replyTo')
    assert(r1.items.some((c) => c.replyTo.id === root.id), '楼层里应有直接回复楼主的回复')
    assert(r1.items.every((c) => c.replyCount === undefined), '回复不应带 replyCount')
    assert(r1.isEnd === false, `回复数 ${root.replyCount} 的楼层第 1 页不应到底`)

    const replies = [...r1.items]
    let pageNo = 2
    let last = null
    while (pageNo <= 4) {
        last = await cmd('getSongCommentReplies')({ song, commentId: root.id, page: pageNo, pageSize: 10 })
        assert(Array.isArray(last.items), `楼层第 ${pageNo} 页 items 应为数组`)
        assert(last.items.every(isCommentShape), `楼层第 ${pageNo} 页字段不完整`)
        replies.push(...last.items)
        if (last.isEnd) break
        pageNo++
    }
    assert(last?.isEnd === true, '连翻多页应能到底')
    assert(replies.length >= 10, `楼层回复累计应 >= 10，实际 ${replies.length}`)
    assert(replies.some((c) => c.replyTo.id !== root.id), '楼层里应有回复同楼其他回复的子回复（replyTo.id != 楼主）')

    const beyond = await cmd('getSongCommentReplies')({ song, commentId: root.id, page: pageNo + 1, pageSize: 10 })
    assert(beyond.items.length === 0 && beyond.isEnd === true, `楼层越界页应为空且 isEnd，实际 n=${beyond.items?.length} isEnd=${beyond.isEnd}`)

    await expectCode(cmd('getSongComments')({}), 'bad-request', '全部评论缺少 song')
    await expectCode(cmd('getSongComments')({ song, page: 0 }), 'bad-request', '全部评论 page=0')
    await expectCode(cmd('getSongComments')({ song, page: 1, pageSize: 0 }), 'bad-request', '全部评论 pageSize=0')
    await expectCode(cmd('getSongHotComments')({}), 'bad-request', '精彩评论缺少 song')
    await expectCode(cmd('getSongHotComments')({ song, page: 0 }), 'bad-request', '精彩评论 page=0')
    await expectCode(cmd('getSongHotComments')({ song, page: 1, pageSize: 0 }), 'bad-request', '精彩评论 pageSize=0')
    await expectCode(cmd('getSongCommentCount')({}), 'bad-request', '评论数缺少 song')
    await expectCode(cmd('getSongCommentReplies')({ song }), 'bad-request', '回复缺少 commentId')
    await expectCode(cmd('getSongCommentReplies')({ song, commentId: '  ' }), 'bad-request', '回复 commentId 空白')
    await expectCode(cmd('getSongCommentReplies')({ song, commentId: root.id, page: 0 }), 'bad-request', '回复 page=0')
}
