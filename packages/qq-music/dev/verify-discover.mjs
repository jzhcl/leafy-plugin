/** QQ 发现能力真网探针：热门曲风标签、歌单搜索与分页、分享链接解析。 */
import { setup } from '../src/index.ts'
import { makeCtx, assert } from './harness.mjs'

const { ctx, viewHandlers } = makeCtx()
const handle = await setup(ctx)
const view = (action, payload) => {
    const handler = viewHandlers.get(action)
    assert(handler, `未注册 view action ${action}`)
    return handler({ payload })
}

const results = []
const run = async (label, fn) => {
    try {
        const detail = await fn()
        results.push({ label, pass: true, detail: detail || '' })
    } catch (err) {
        results.push({ label, pass: false, detail: String(err?.message ?? err) })
    }
}

try {
    await run('qq:discoverCategories 返回热门曲风标签', async () => {
        const c = await view('qq:discoverCategories')
        assert(Array.isArray(c.hot) && c.hot.length >= 10, `hot=${c.hot?.length}`)
        return `hot=${c.hot.length}`
    })

    await run('qq:discoverPlaylists 曲风搜索与分页', async () => {
        const p1 = await view('qq:discoverPlaylists', { cat: '民谣', offset: 0, limit: 5 })
        assert(p1.playlists.length === 5 && p1.total > 5 && p1.more, JSON.stringify({ n: p1.playlists.length, total: p1.total, more: p1.more }))
        assert(p1.playlists.every((p) => /^\d+$/.test(p.id) && p.name), '歌单形状非法')
        const p2 = await view('qq:discoverPlaylists', { cat: '民谣', offset: 5, limit: 5 })
        assert(p2.playlists.length >= 3, `第二页条目过少：${p2.playlists.length}`)
        assert(!p2.playlists.some((a) => p1.playlists.some((b) => a.id === b.id)), '两页出现重复歌单')
        return `total=${p1.total}`
    })

    await run('qq:searchPlaylists 关键词搜索与高亮清理', async () => {
        const p = await view('qq:searchPlaylists', { keyword: '周杰伦', offset: 0, limit: 5 })
        assert(p.playlists.length > 0 && p.total > 0, `playlists=${p.playlists.length} total=${p.total}`)
        assert(p.playlists.every((s) => !/<[^>]+>/.test(s.name)), '歌单名残留高亮标签')
        return `n=${p.playlists.length} total=${p.total}`
    })

    await run('qq:playlistDetail 分享链接/纯 ID 解析', async () => {
        const byUrl = await view('qq:playlistDetail', { input: 'https://y.qq.com/n/ryqq/playlist/8057512716' })
        const byId = await view('qq:playlistDetail', { input: '8057512716' })
        assert(byUrl.id === '8057512716' && byUrl.name && byUrl.trackCount > 0, JSON.stringify(byUrl))
        assert(byId.id === byUrl.id && byId.name === byUrl.name, '链接与 ID 解析结果不一致')
        return `id=${byUrl.id} name=${byUrl.name} tracks=${byUrl.trackCount}`
    })
} finally {
    handle.dispose()
}

let fail = 0
for (const r of results) {
    if (!r.pass) fail += 1
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.label} ${r.detail}`)
}
console.log(`SUMMARY PASS=${results.length - fail} FAIL=${fail}`)
process.exit(fail ? 1 : 0)
