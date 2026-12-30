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
    info() {},
    warn() {},
    error() {},
    debug() {},
    child() {
        return this
    },
}

const checks = []
const check = (label, condition, detail = '') => {
    checks.push({ label, pass: Boolean(condition), detail })
}

const tmpData = join(tmpdir(), `leafy-plugin-kugou-contract-${Date.now()}`)
const instance = new PluginInstance({ descriptor, dataDir: tmpData, logger })

await instance.activate()
check('activate', instance.status === 'active', instance.status)

const expected = descriptor.commands.map((c) => c.command).sort()
const actual = [...instance.commands.keys()].sort()
check(`注册 ${expected.length} 命令`, JSON.stringify(actual) === JSON.stringify(expected), actual.join(','))

const search = await instance.invoke('search', { keyword: '晴天 周杰伦', page: 1, pageSize: 2 })
check('invoke(search)', search.items?.length > 0 && search.items[0].duration > 0, `items=${search.items?.length} duration=${search.items?.[0]?.duration}`)
check('Song 不带 pluginId', search.items?.[0]?.pluginId === undefined, `pluginId=${search.items?.[0]?.pluginId}`)
check('Song 带 pluginSongId', typeof search.items?.[0]?.pluginSongId === 'string' && search.items[0].pluginSongId.length > 0, `pluginSongId=${search.items?.[0]?.pluginSongId}`)
check('Song.singer 是字符串', typeof search.items?.[0]?.singer === 'string', `type=${typeof search.items?.[0]?.singer}`)
check('Song.meta.qualityInfo 非空', Array.isArray(search.items?.[0]?.meta?.qualityInfo) && search.items[0].meta.qualityInfo.length > 0, `qualityInfo=${search.items?.[0]?.meta?.qualityInfo?.length}`)
check('Song.meta.plugin[kugou-music] 存在', Boolean(search.items?.[0]?.meta?.plugin?.['kugou-music']?.mixSongId), `mixSongId=${search.items?.[0]?.meta?.plugin?.['kugou-music']?.mixSongId}`)

const suggest = await instance.invoke('searchSuggest', { keyword: '晴天' })
check('invoke(searchSuggest)', Array.isArray(suggest.items) && suggest.items.length > 0, `items=${suggest.items?.length}`)

const hot = await instance.invoke('hotSearch', {})
check('invoke(hotSearch)', Array.isArray(hot.items) && hot.items.length > 0, `items=${hot.items?.length}`)

const daily = await instance.invoke('getRecommendDaily', { page: 1, pageSize: 8 })
check('invoke(getRecommendDaily)',
    Array.isArray(daily.items) && daily.items.length === 8 && typeof daily.isEnd === 'boolean' &&
    typeof daily.items[0]?.pluginSongId === 'string' && Array.isArray(daily.items[0]?.meta?.qualityInfo),
    `items=${daily.items?.length} isEnd=${daily.isEnd}`)

const recPlaylists = await instance.invoke('getRecommendPlaylists', { page: 1, pageSize: 2 })
check('invoke(getRecommendPlaylists)',
    Array.isArray(recPlaylists.items) && recPlaylists.items.length === 2 &&
    typeof recPlaylists.items[0]?.pluginPlaylistId === 'string' && recPlaylists.items[0].pluginPlaylistId.length > 0 && typeof recPlaylists.isEnd === 'boolean',
    `items=${recPlaylists.items?.length} first=${recPlaylists.items?.[0]?.pluginPlaylistId}`)

const recDetail = await instance.invoke('getRecommendPlaylistDetail', { playlist: recPlaylists.items?.[0] })
check('invoke(getRecommendPlaylistDetail)',
    recDetail?.pluginPlaylistId === recPlaylists.items?.[0]?.pluginPlaylistId &&
    Array.isArray(recDetail.songs) && recDetail.songs.length > 0 &&
    typeof recDetail.songs[0]?.pluginSongId === 'string',
    `songs=${recDetail?.songs?.length} name=${recDetail?.name}`)

const recNew = await instance.invoke('getRecommendNewSongs', { page: 1, pageSize: 8 })
check('invoke(getRecommendNewSongs)',
    Array.isArray(recNew.items) && recNew.items.length === 8 &&
    Array.isArray(recNew.items[0]?.meta?.qualityInfo) && recNew.items[0].meta.qualityInfo.length > 0,
    `items=${recNew.items?.length} first=${recNew.items?.[0]?.name}`)

const topLists = await instance.invoke('getTopLists', { page: 1, pageSize: 2 })
check('invoke(getTopLists)',
    Array.isArray(topLists.items) && topLists.items.length === 2 &&
    Array.isArray(topLists.items[0]?.topSongs) && topLists.items[0].topSongs.length > 0 &&
    typeof topLists.items[0]?.group === 'string',
    `items=${topLists.items?.length} first=${topLists.items?.[0]?.name} topSongs=${topLists.items?.[0]?.topSongs?.length}`)

const topListDetail = await instance.invoke('getTopListDetail', { topList: topLists.items?.[0] })
check('invoke(getTopListDetail)',
    topListDetail?.pluginTopListId === topLists.items?.[0]?.pluginTopListId &&
    Array.isArray(topListDetail.songs) && topListDetail.songs.length > 0 &&
    typeof topListDetail.songs[0]?.pluginSongId === 'string',
    `songs=${topListDetail?.songs?.length} name=${topListDetail?.name}`)

const first = search.items?.[0]

const commentCount = await instance.invoke('getSongCommentCount', { song: first })
check('invoke(getSongCommentCount)', typeof commentCount === 'number' && commentCount > 0, `count=${commentCount}`)

const commentPage = await instance.invoke('getSongComments', { song: first, page: 1, pageSize: 3 })
check('invoke(getSongComments)',
    Array.isArray(commentPage.items) && commentPage.items.length === 3 &&
    commentPage.items.every((c) => typeof c.id === 'string' && typeof c.content === 'string' && c.replyTo === undefined) &&
    typeof commentPage.isEnd === 'boolean' && typeof commentPage.total === 'number',
    `items=${commentPage.items?.length} total=${commentPage.total} isEnd=${commentPage.isEnd}`)

const hotPage = await instance.invoke('getSongHotComments', { song: first, page: 1, pageSize: 10 })
check('invoke(getSongHotComments)',
    Array.isArray(hotPage.items) && hotPage.items.length > 0 &&
    hotPage.items.every((c) => typeof c.id === 'string' && c.replyTo === undefined) &&
    typeof hotPage.isEnd === 'boolean',
    `items=${hotPage.items?.length} isEnd=${hotPage.isEnd}`)

const recentHotPage = await instance.invoke('getSongRecentHotComments', { song: first, page: 1, pageSize: 10 })
check('invoke(getSongRecentHotComments)',
    Array.isArray(recentHotPage.items) && recentHotPage.items.length > 0 &&
    recentHotPage.items.every((c) => typeof c.id === 'string' && c.replyTo === undefined) &&
    typeof recentHotPage.isEnd === 'boolean',
    `items=${recentHotPage.items?.length} isEnd=${recentHotPage.isEnd} total=${recentHotPage.total}`)

const replyRoot = hotPage.items?.find((c) => (c.replyCount ?? 0) > 0) ?? commentPage.items?.find((c) => (c.replyCount ?? 0) > 0)
let commentReplies = null
if (replyRoot) {
    commentReplies = await instance.invoke('getSongCommentReplies', {
        song: first,
        commentId: replyRoot.id,
        page: 1,
        pageSize: 5,
    })
}
check('invoke(getSongCommentReplies)',
    Boolean(replyRoot) &&
    Array.isArray(commentReplies?.items) && commentReplies.items.length > 0 &&
    commentReplies.items.every((c) => c.replyTo && typeof c.replyTo.id === 'string' && typeof c.replyTo.nickname === 'string') &&
    typeof commentReplies.isEnd === 'boolean',
    `root=${String(replyRoot?.id).slice(-8)} replyCount=${replyRoot?.replyCount} items=${commentReplies?.items?.length} isEnd=${commentReplies?.isEnd}`)

const lyric = await instance.invoke('getSongLyric', { song: { pluginSongId: first?.pluginSongId } })
check('invoke(getSongLyric)', typeof lyric.lyric === 'string' && lyric.lyric.includes('[00:'), `lyric=${lyric.lyric?.length}`)
check('getSongLyric 无 success 字段', !('success' in lyric), `keys=${Object.keys(lyric).join(',')}`)
check('getSongLyric klyric 是逐字数组',
    Array.isArray(lyric.klyric) && lyric.klyric.length > 0 && Array.isArray(lyric.klyric[0]?.words),
    `klyric=${lyric.klyric?.length}`)

let link = null
let linkError = null
try {
    link = await instance.invoke('getSongLink', { song: first, quality: 'Standard' })
} catch (err) {
    linkError = err
}
const linkOk = Boolean(link) && typeof link === 'object' && typeof link.url === 'string' && link.url.length > 0 &&
    typeof link.isTrial === 'boolean' && typeof link.quality === 'string'
check('invoke(getSongLink)',
    linkOk || (linkError && typeof linkError.code === 'string'),
    linkOk
        ? `quality=${link.quality} isTrial=${link.isTrial}${link.trial ? ` trial=${link.trial.startMs}~${link.trial.endMs}ms` : ''} url=有`
        : `throw code=${linkError?.code} message=${linkError?.message}`)

await instance.dispose()
check('dispose', instance.status === 'disposed', instance.status)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
