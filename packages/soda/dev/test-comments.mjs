import { load, assert } from './harness.mjs'

export const name = 'comments'

const SONG = { pluginSongId: '7079108541549643812' } // 小半（评论充足）

function commentShapeOk(c, label) {
    assert(typeof c.id === 'string' && c.id.length > 0, `${label}: id 缺失`)
    assert(typeof c.content === 'string', `${label}: content 不是字符串`)
    assert(c.user && typeof c.user.nickname === 'string' && c.user.nickname.length > 0, `${label}: user.nickname 缺失`)
    if (c.user.avatar) assert(/^https:\/\//.test(c.user.avatar), `${label}: avatar 非 https`)
    assert(typeof c.createdAt === 'number' && c.createdAt > 1e12, `${label}: createdAt 非法 ${c.createdAt}`)
    assert(c.replyTo === undefined, `${label}: 顶层评论不应带 replyTo`)
    assert(c.replyCount === undefined, `${label}: 汽水没有回复接口，不应映射 replyCount（否则宿主回复入口必然失败）`)
    if (c.likedCount !== undefined) assert(c.likedCount >= 0, `${label}: likedCount 非法`)
}

export async function run() {
    const commands = await load()

    const count = await commands.get('getSongCommentCount')({ song: SONG })
    assert(typeof count === 'number' && count > 0, `评论数非法：${count}`)

    const all = await commands.get('getSongComments')({ song: SONG, page: 1, pageSize: 3 })
    assert(Array.isArray(all.items) && all.items.length === 3, `全部评论应返回 3 条：${all.items?.length}`)
    assert(typeof all.isEnd === 'boolean', 'isEnd 不是布尔值')
    assert(typeof all.total === 'number' && all.total >= 3, `total 非法：${all.total}`)
    all.items.forEach((c, i) => commentShapeOk(c, `all[${i}]`))
    for (let i = 1; i < all.items.length; i++) {
        assert(all.items[i].createdAt <= all.items[i - 1].createdAt, '全部评论未按时间倒序')
    }

    const hot = await commands.get('getSongHotComments')({ song: SONG, page: 1, pageSize: 3 })
    assert(Array.isArray(hot.items) && hot.items.length === 3, `精彩评论应返回 3 条：${hot.items?.length}`)
    assert(typeof hot.isEnd === 'boolean', 'hot isEnd 不是布尔值')
    assert(hot.total === undefined, '精彩评论不应带 total（count 是全站评论数）')
    hot.items.forEach((c, i) => commentShapeOk(c, `hot[${i}]`))
    assert(hot.items.some((c) => (c.likedCount ?? 0) > 0), '精彩评论应包含有赞的条目')

    for (const [label, args, code] of [
        ['缺 song', { page: 1, pageSize: 3 }, 'bad-request'],
        ['page 非法', { song: SONG, page: 0, pageSize: 3 }, 'bad-request'],
        ['pageSize 非法', { song: SONG, page: 1, pageSize: 0 }, 'bad-request'],
    ]) {
        let threw = null
        try {
            await commands.get('getSongComments')(args)
        } catch (err) {
            threw = err
        }
        assert(threw && threw.code === code, `${label}: 期望 ${code}，实际 ${threw?.code}`)
    }

    const imgSongs = [
        '7707203755981244479', // 落花雨（有实拍图空正文评论）
        '7079108541549643812', // 小半（有表情包评论）
        '7197717475881682977',
    ]
    const allImages = []
    for (const id of imgSongs) {
        const song = { pluginSongId: id }
        for (const sort of ['hot', 'time']) {
            const fn = sort === 'hot' ? commands.get('getSongHotComments') : commands.get('getSongComments')
            for (let page = 1; page <= 3; page++) {
                const r = await fn({ song, page, pageSize: 20 })
                for (const c of r.items || []) {
                    for (const img of c.images || []) allImages.push({ ...img, content: c.content })
                }
                if (r.isEnd) break
            }
        }
    }
    const stickers = allImages.filter((x) => x.sticker === true)
    const photos = allImages.filter((x) => x.sticker !== true)
    assert(photos.length > 0, '应识别出普通图片评论')
    assert(stickers.length > 0, '应识别出贴图（表情包）评论图片')
    for (const img of allImages) {
        assert(/^https:\/\//.test(img.url), `评论图片地址非 https：${img.url}`)
        const isStickerUrl = /[?&]s=sticker_comment(?:&|$)/.test(img.url) || /[?&]sc=sticker/i.test(img.url)
        assert(Boolean(img.sticker) === isStickerUrl, `贴图标记与源站 URL 参数不一致：sticker=${img.sticker} url=${img.url.slice(0, 120)}`)
    }
    assert(photos.some((x) => !String(x.content || '').trim()), '空正文的普通图片不应被标为贴图')

    return `count=${count} all=${all.items.length}/${all.total} hot=${hot.items.length} images=${allImages.length} photos=${photos.length} stickers=${stickers.length}`
}
