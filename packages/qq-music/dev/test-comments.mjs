import { load, assert } from './harness.mjs'

export const name = 'comments'

const itemOk = (c) => (
    typeof c?.id === 'string' && c.id.length > 0 &&
    typeof c.content === 'string' &&
    c.user && typeof c.user.nickname === 'string' &&
    (c.user.avatar === undefined || /^https?:\/\//.test(c.user.avatar)) &&
    typeof c.createdAt === 'number' && c.createdAt > 1e12 &&
    (c.likedCount === undefined || (typeof c.likedCount === 'number' && c.likedCount >= 0)) &&
    (c.replyCount === undefined || (Number.isInteger(c.replyCount) && c.replyCount >= 0)) &&
    (c.images === undefined || (Array.isArray(c.images) && c.images.every((im) =>
        /^https?:\/\//.test(im?.url || '') && (im.sticker === undefined || typeof im.sticker === 'boolean')
    )))
)
const idSet = (list) => new Set(list.map((c) => c.id))

export async function run(credential) {
    const commands = await load(credential)

    let song = null
    for (let attempt = 0; attempt < 3 && !song; attempt++) {
        const found = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 1 })
        song = found.items?.[0] ?? null
        if (!song) await new Promise((r) => setTimeout(r, 500))
    }
    if (song) {
        const songid = song.meta?.plugin?.['qq-music']?.songid
        assert(/^\d+$/.test(songid ?? ''), `Song.meta.plugin[qq-music].songid 缺失：${songid}`)
    } else {
        song = { pluginSongId: '001yS0N33yPm1B', meta: { plugin: { 'qq-music': { songid: '4835784' } } } }
    }

    const count = await commands.get('getSongCommentCount')({ song })
    assert(typeof count === 'number' && Number.isFinite(count) && count > 0, `评论数非法：${count}`)
    const countByMid = await commands.get('getSongCommentCount')({ song: { pluginSongId: song.pluginSongId } })
    assert(countByMid === count, `仅传 pluginSongId 反查后评论数应一致：${countByMid} vs ${count}`)

    const all1 = await commands.get('getSongComments')({ song, page: 1, pageSize: 20 })
    assert(all1.items.length === 20, `全部评论首页应 20 条，实际 ${all1.items.length}`)
    assert(all1.items.every(itemOk), '全部评论项形状非法')
    assert(all1.items.every((c) => c.replyTo === undefined), '全部评论不应带 replyTo')
    assert(all1.items.every((c, i, a) => i === 0 || a[i - 1].createdAt >= c.createdAt), '全部评论应按时间倒序')
    assert(typeof all1.isEnd === 'boolean' && typeof all1.total === 'number' && all1.total > 0, '全部评论 isEnd/total 缺失')

    const all2 = await commands.get('getSongComments')({ song, page: 2, pageSize: 20 })
    assert(all2.items.length === 20, `全部评论第二页应 20 条，实际 ${all2.items.length}`)
    const allIds1 = idSet(all1.items)
    assert(all2.items.every((c) => !allIds1.has(c.id)), '全部评论第二页与首页重复')

    const hot1 = await commands.get('getSongHotComments')({ song, page: 1, pageSize: 20 })
    assert(hot1.items.length > 0 && hot1.items.length <= 20, `精彩评论条数异常：${hot1.items.length}`)
    assert(hot1.items.every(itemOk), '精彩评论项形状非法')
    assert(hot1.items.every((c) => c.replyTo === undefined), '精彩评论不应带 replyTo')
    assert(typeof hot1.isEnd === 'boolean', '精彩评论 isEnd 缺失')
    const hot2 = await commands.get('getSongHotComments')({ song, page: 2, pageSize: 20 })
    if (hot2.items.length > 0) {
        assert(hot2.items.every((c) => !idSet(hot1.items).has(c.id)), '精彩评论第二页与首页重复')
    }

    const recent1 = await commands.get('getSongRecentHotComments')({ song, page: 1, pageSize: 20 })
    assert(Array.isArray(recent1.items) && recent1.items.length > 0, `近期热评首页为空`)
    assert(recent1.items.every(itemOk), '近期热评项形状非法')
    assert(recent1.items.every((c) => c.replyTo === undefined), '近期热评不应带 replyTo')
    assert(recent1.items.every((c) => (c.replyCount ?? 0) >= 0), '近期热评 replyCount 非法')
    assert(typeof recent1.isEnd === 'boolean', '近期热评 isEnd 缺失')
    assert(recent1.total === undefined, 'CommentList2 无可信 Total，近期热评不应带 total')
    const recent2 = await commands.get('getSongRecentHotComments')({ song, page: 2, pageSize: 20 })
    assert(recent2.items.every((c) => !idSet(recent1.items).has(c.id)), '近期热评第二页与首页重复')
    assert(recent2.items.length === 0 && recent2.isEnd === true, '近期热评只有一页，第二页应为空且 isEnd')

    const picSong = {
        pluginSongId: '002RObAR33JylL',
        meta: { plugin: { 'qq-music': { songid: '101125475' } } },
    }
    let picFound = null
    for (const action of ['getSongRecentHotComments', 'getSongHotComments']) {
        for (let p = 1; p <= 3 && !picFound; p++) {
            const page = await commands.get(action)({ song: picSong, page: p, pageSize: 25 })
            picFound = page.items.find((c) => Array.isArray(c.images) && c.images.length > 0) ?? null
        }
        if (picFound) break
    }
    assert(picFound, '歌曲 002RObAR33JylL 的精彩/近期热评里未找到带图评论')
    assert(
        picFound.images.every((im) => typeof im?.url === 'string' && /^https?:\/\//.test(im.url) && im.sticker === undefined),
        `普通配图 images 不应带 sticker：${JSON.stringify(picFound.images)}`,
    )

    let stickerFound = null
    for (let p = 1; p <= 3 && !stickerFound; p++) {
        const page = await commands.get('getSongComments')({ song: picSong, page: p, pageSize: 25 })
        stickerFound = page.items.find((c) => c.images?.some((im) => im.sticker === true)) ?? null
    }
    assert(stickerFound, '歌曲 002RObAR33JylL 全部评论里未找到贴图评论（EmoPic → images[{sticker:true}]）')
    const sticker = stickerFound.images.find((im) => im.sticker === true)
    assert(
        /^https?:\/\//.test(sticker.url) && stickerFound.content === '',
        `贴图评论形状非法：content=${JSON.stringify(stickerFound.content)} images=${JSON.stringify(stickerFound.images)}`,
    )

    const root = hot1.items.find((c) => (c.replyCount ?? 0) > 0) ?? all1.items.find((c) => (c.replyCount ?? 0) > 0)
    assert(root, '未找到有回复数的顶层评论')
    const rep1 = await commands.get('getSongCommentReplies')({ song, commentId: root.id, page: 1, pageSize: 10 })
    assert(rep1.items.length === 10, `回复首页应 10 条，实际 ${rep1.items?.length}`)
    assert(rep1.items.every(itemOk), '回复项形状非法')
    assert(
        rep1.items.every((c) => c.replyTo && typeof c.replyTo.id === 'string' && c.replyTo.id.length > 0 && typeof c.replyTo.nickname === 'string'),
        '回复必须带 replyTo{id,nickname}',
    )
    assert(rep1.items[0].replyTo.id === root.id, `首条回复应指向楼主：${rep1.items[0].replyTo.id} vs ${root.id}`)
    assert(
        rep1.items[0].replyTo.nickname === root.user.nickname || rep1.items[0].replyTo.nickname === '',
        `直接回复楼主的 replyTo.nickname 应为楼主昵称：${rep1.items[0].replyTo.nickname} vs ${root.user.nickname}`,
    )
    assert(typeof rep1.isEnd === 'boolean', '回复 isEnd 缺失')
    assert(typeof rep1.total === 'number' && rep1.total > 0, `回复首页应带 total：${rep1.total}`)

    const rep2 = await commands.get('getSongCommentReplies')({ song, commentId: root.id, page: 2, pageSize: 10 })
    assert(rep2.items.length === 10, `回复第二页应 10 条，实际 ${rep2.items.length}`)
    assert(rep2.items.every((c) => !idSet(rep1.items).has(c.id)), '回复第二页与首页重复')
    assert(rep2.total === undefined, '回复非首页不应重复带 total')

    const badCases = [
        ['getSongCommentCount', {}],
        ['getSongCommentCount', { song: { pluginSongId: '' } }],
        ['getSongComments', { song: { pluginSongId: '' } }],
        ['getSongComments', { song, page: 0 }],
        ['getSongComments', { song, pageSize: 26 }],
        ['getSongHotComments', { song, pageSize: 0 }],
        ['getSongRecentHotComments', { song, page: 0 }],
        ['getSongRecentHotComments', { song, pageSize: 26 }],
        ['getSongCommentReplies', { song, page: 1 }],
        ['getSongCommentReplies', { song, commentId: '   ', page: 1 }],
        ['getSongCommentReplies', { song, commentId: root.id, page: 0 }],
    ]
    for (const [action, badArgs] of badCases) {
        let err = null
        try { await commands.get(action)(badArgs) } catch (e) { err = e }
        assert(err?.code === 'bad-request', `${action} 非法入参应抛 bad-request，实际：${err?.code ?? err}`)
    }

    return `count=${count} all=${all1.items.length}+${all2.items.length}/${all1.total} hot=${hot1.items.length}+${hot2.items.length} recentHot=${recent1.items.length}+${recent2.items.length} pic=${picFound.images.length} sticker=${sticker.url.slice(-24)} replies(${root.id.slice(-6)})=${rep1.items.length}+${rep2.items.length}/${rep1.total}`
}
