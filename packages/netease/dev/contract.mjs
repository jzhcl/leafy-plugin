/** 宿主契约探针：用 leafy 真实 PluginInstance 加载本插件目录，验证清单注册与命令形状。 */
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const hostUrl = new URL('../../../../leafy/plugin-host/PluginInstance.mjs', import.meta.url)
const { PluginInstance } = await import(hostUrl.href)

const manifest = JSON.parse(await readFile(join(pluginDir, 'plugin.json'), 'utf8'))
const descriptor = {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    dirPath: pluginDir,
    main: manifest.main,
    commands: manifest.contributions.commands.map((c) => ({ command: c.command })),
    providers: [],
}

const logger = {
    info() {}, warn() {}, error() {}, debug() {},
    child() { return this },
}

const checks = []
const check = (label, condition, detail = '') => {
    checks.push({ label, pass: Boolean(condition), detail })
}

const instance = new PluginInstance({
    descriptor,
    dataDir: join(tmpdir(), 'leafy-plugin-contract'),
    logger,
})

await instance.activate()
check('activate', instance.status === 'active', instance.status)

const expected = descriptor.commands.map((c) => c.command).sort()
const actual = [...instance.commands.keys()].sort()
check(`注册 ${expected.length} 命令`, JSON.stringify(actual) === JSON.stringify(expected), actual.join(','))

const search = await instance.invoke('search', { keyword: '海阔天空', page: 1, pageSize: 2 })
check('invoke(search)', search.items?.length > 0 && search.items[0].duration > 0,
    `items=${search.items?.length} duration=${search.items?.[0]?.duration}`)
check('Song 不带 pluginId', search.items?.[0]?.pluginId === undefined,
    `pluginId=${search.items?.[0]?.pluginId}`)
check('Song 带 pluginSongId', typeof search.items?.[0]?.pluginSongId === 'string' && search.items[0].pluginSongId.length > 0,
    `pluginSongId=${search.items?.[0]?.pluginSongId}`)
check('Song.singer 是字符串', typeof search.items?.[0]?.singer === 'string',
    `type=${typeof search.items?.[0]?.singer}`)
check('Song.meta.qualityInfo 非空', Array.isArray(search.items?.[0]?.meta?.qualityInfo) && search.items[0].meta.qualityInfo.length > 0,
    `qualityInfo=${search.items?.[0]?.meta?.qualityInfo?.length}`)

const suggest = await instance.invoke('searchSuggest', { keyword: '海阔' })
check('invoke(searchSuggest)', Array.isArray(suggest.items), `items=${suggest.items?.length}`)

const hot = await instance.invoke('hotSearch', {})
check('invoke(hotSearch)', Array.isArray(hot.items) && hot.items.length > 0, `items=${hot.items?.length}`)

const recommendPlaylists = await instance.invoke('getRecommendPlaylists', { page: 1, pageSize: 2 })
check('invoke(getRecommendPlaylists)',
    Array.isArray(recommendPlaylists.items) && recommendPlaylists.items.length === 2 &&
    typeof recommendPlaylists.items[0]?.pluginPlaylistId === 'string' && typeof recommendPlaylists.isEnd === 'boolean',
    `items=${recommendPlaylists.items?.length} isEnd=${recommendPlaylists.isEnd}`)

const recommendDetail = await instance.invoke('getRecommendPlaylistDetail', {
    playlist: recommendPlaylists.items?.[0],
})
check('invoke(getRecommendPlaylistDetail)',
    recommendDetail.pluginPlaylistId === recommendPlaylists.items?.[0]?.pluginPlaylistId &&
    Array.isArray(recommendDetail.songs) && recommendDetail.songs.length > 0,
    `songs=${recommendDetail.songs?.length}`)

const lyric = await instance.invoke('getSongLyric', { song: { pluginSongId: '167882' } })
check('invoke(getSongLyric)', typeof lyric.lyric === 'string' && lyric.lyric.includes('[00:'),
    `lyric=${lyric.lyric?.length}`)
check('getSongLyric 无 success 字段', !('success' in lyric), `keys=${Object.keys(lyric).join(',')}`)

const commentCount = await instance.invoke('getSongCommentCount', { song: { pluginSongId: '186016' } })
check('invoke(getSongCommentCount)',
    typeof commentCount === 'number' && Number.isFinite(commentCount) && commentCount > 0,
    `count=${commentCount}`)

const commentPage = await instance.invoke('getSongComments', {
    song: { pluginSongId: '186016' },
    page: 1,
    pageSize: 3,
})
check('invoke(getSongComments)',
    Array.isArray(commentPage.items) && commentPage.items.length === 3 &&
    typeof commentPage.items[0]?.id === 'string' && typeof commentPage.items[0]?.content === 'string' &&
    commentPage.items.every((c) => c.replyTo === undefined) &&
    typeof commentPage.isEnd === 'boolean' && typeof commentPage.total === 'number',
    `items=${commentPage.items?.length} total=${commentPage.total} isEnd=${commentPage.isEnd}`)

const hotPage = await instance.invoke('getSongHotComments', {
    song: { pluginSongId: '186016' },
    page: 1,
    pageSize: 10,
})
check('invoke(getSongHotComments)',
    Array.isArray(hotPage.items) && hotPage.items.length === 10 &&
    hotPage.items.every((c) => typeof c.id === 'string' && c.replyTo === undefined) &&
    typeof hotPage.isEnd === 'boolean',
    `items=${hotPage.items?.length} isEnd=${hotPage.isEnd} topLiked=${hotPage.items?.[0]?.likedCount}`)

const replyRoot = hotPage.items?.find((c) => (c.replyCount ?? 0) > 0)
const commentReplies = await instance.invoke('getSongCommentReplies', {
    song: { pluginSongId: '186016' },
    commentId: replyRoot?.id ?? '0',
    page: 1,
    pageSize: 5,
})
check('invoke(getSongCommentReplies)',
    Boolean(replyRoot) &&
    Array.isArray(commentReplies.items) && commentReplies.items.length > 0 &&
    commentReplies.items.every((c) => c.replyTo && typeof c.replyTo.id === 'string' && typeof c.replyTo.nickname === 'string') &&
    typeof commentReplies.isEnd === 'boolean',
    `root=${replyRoot?.id} replyCount=${replyRoot?.replyCount} items=${commentReplies.items?.length} isEnd=${commentReplies.isEnd}`)

let link = null
let linkError = null
try {
    link = await instance.invoke('getSongLink', { song: { pluginSongId: '167882' }, quality: 'Standard' })
} catch (err) {
    linkError = err
}
const linkOk = Boolean(link) && typeof link === 'object' && typeof link.url === 'string' && link.url.length > 0
    && typeof link.isTrial === 'boolean' && typeof link.quality === 'string'
check('invoke(getSongLink)',
    linkOk || (linkError && typeof linkError.code === 'string'),
    linkOk ? `quality=${link.quality} isTrial=${link.isTrial} url=有` : `throw code=${linkError?.code} message=${linkError?.message}`)

await instance.dispose()
check('dispose', instance.status === 'disposed', instance.status)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
