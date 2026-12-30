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

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this } }
const checks = []
const check = (label, condition, detail = '') => checks.push({ label, pass: Boolean(condition), detail })

const tmpData = join(tmpdir(), `leafy-plugin-soda-contract-${Date.now()}`)
const instance = new PluginInstance({ descriptor, dataDir: tmpData, logger })

await instance.activate()
check('activate', instance.status === 'active', instance.status)

const expected = descriptor.commands.map((c) => c.command).sort()
const actual = [...instance.commands.keys()].sort()
check(`注册 ${expected.length} 命令`, JSON.stringify(actual) === JSON.stringify(expected), actual.join(','))

const search = await instance.invoke('search', { keyword: '晴天 周杰伦', page: 1, pageSize: 2 })
check('invoke(search)',
    search.items?.length === 2 && search.items[0].duration > 0 && search.items[0].duration < 3600,
    `items=${search.items?.length} first=${search.items?.[0]?.name}`)
check('Song 不带 pluginId', search.items?.[0]?.pluginId === undefined, `pluginId=${search.items?.[0]?.pluginId}`)
check('Song 带 pluginSongId', typeof search.items?.[0]?.pluginSongId === 'string' && search.items[0].pluginSongId.length > 0, `pluginSongId=${search.items?.[0]?.pluginSongId}`)
check('Song.singer 是字符串', typeof search.items?.[0]?.singer === 'string', `type=${typeof search.items?.[0]?.singer}`)
check('Song.meta.qualityInfo 非空', Array.isArray(search.items?.[0]?.meta?.qualityInfo) && search.items[0].meta.qualityInfo.length > 0, `qualityInfo=${search.items?.[0]?.meta?.qualityInfo?.length}`)
check('Song.meta.plugin[soda-music] 存在', Boolean(search.items?.[0]?.meta?.plugin?.['soda-music']?.trackId), `trackId=${search.items?.[0]?.meta?.plugin?.['soda-music']?.trackId}`)

const suggest = await instance.invoke('searchSuggest', { keyword: '晴天' })
check('invoke(searchSuggest)', Array.isArray(suggest.items) && suggest.items.length > 0 && suggest.items.length <= 10, `items=${suggest.items?.length}`)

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
    typeof recPlaylists.items[0]?.pluginPlaylistId === 'string' && typeof recPlaylists.isEnd === 'boolean',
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

const topDetail = await instance.invoke('getTopListDetail', { topList: topLists.items?.[0] })
check('invoke(getTopListDetail)',
    topDetail?.pluginTopListId === topLists.items?.[0]?.pluginTopListId &&
    Array.isArray(topDetail.songs) && topDetail.songs.length > 0 &&
    typeof topDetail.songs[0]?.pluginSongId === 'string',
    `songs=${topDetail?.songs?.length} name=${topDetail?.name}`)

const csong = { pluginSongId: '7079108541549643812' }
const commentCount = await instance.invoke('getSongCommentCount', { song: csong })
check('invoke(getSongCommentCount)', typeof commentCount === 'number' && commentCount > 0, `count=${commentCount}`)
const commentPage = await instance.invoke('getSongComments', { song: csong, page: 1, pageSize: 5 })
check('invoke(getSongComments)',
    Array.isArray(commentPage.items) && commentPage.items.length === 5 &&
    commentPage.items.every((c) => typeof c.id === 'string' && typeof c.content === 'string' && c.replyTo === undefined) &&
    typeof commentPage.isEnd === 'boolean' && typeof commentPage.total === 'number',
    `items=${commentPage.items?.length} total=${commentPage.total} isEnd=${commentPage.isEnd}`)
const hotPage = await instance.invoke('getSongHotComments', { song: csong, page: 1, pageSize: 5 })
check('invoke(getSongHotComments)',
    Array.isArray(hotPage.items) && hotPage.items.length === 5 &&
    hotPage.items.every((c) => typeof c.id === 'string' && c.replyTo === undefined) &&
    typeof hotPage.isEnd === 'boolean' && hotPage.total === undefined,
    `items=${hotPage.items?.length} isEnd=${hotPage.isEnd}`)

const lyric = await instance.invoke('getSongLyric', { song: csong })
check('invoke(getSongLyric)', typeof lyric.lyric === 'string' && lyric.lyric.includes('[00:'), `lyric=${lyric.lyric?.length}`)
check('getSongLyric 无 success 字段', !('success' in lyric), `keys=${Object.keys(lyric).join(',')}`)
check('getSongLyric klyric 是逐字数组',
    Array.isArray(lyric.klyric) && lyric.klyric.length > 0 && Array.isArray(lyric.klyric[0]?.words),
    `klyric=${lyric.klyric?.length}`)

let freeLink = null
let freeErr = null
try {
    freeLink = await instance.invoke('getSongLink', { song: { pluginSongId: '7079108477955622943' }, quality: 'Standard' })
} catch (err) {
    freeErr = err
}
check('invoke(getSongLink) 免费曲',
    Boolean(freeLink) && freeLink.isTrial === false && typeof freeLink.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/s\//.test(freeLink.url) && typeof freeLink.quality === 'string',
    freeLink ? `quality=${freeLink.quality} url=有` : `throw code=${freeErr?.code} message=${freeErr?.message}`)

// 代理 URL 必须能在「带页面 Referer」的请求下拿到音频（宿主 <audio> 的真实条件）
let proxyProbe = null
if (freeLink?.url) {
    try {
        const res = await fetch(freeLink.url, { headers: { Referer: 'http://localhost:1420/', Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000) })
        const buf = Buffer.from(await res.arrayBuffer())
        proxyProbe = { status: res.status, type: res.headers.get('content-type'), magic: buf.subarray(4, 8).toString('latin1') }
    } catch (err) {
        proxyProbe = { error: err?.message }
    }
}
check('代理 URL 带 Referer 可取到音频',
    Boolean(proxyProbe) && (proxyProbe.status === 200 || proxyProbe.status === 206) && proxyProbe.magic === 'ftyp',
    JSON.stringify(proxyProbe))

let trialLink = null
try {
    trialLink = await instance.invoke('getSongLink', { song: csong, quality: 'Standard' })
} catch (err) {
    trialLink = { error: err }
}
check('invoke(getSongLink) VIP 试听',
    Boolean(trialLink) && trialLink.isTrial === true && trialLink.trial && trialLink.trial.endMs > trialLink.trial.startMs,
    trialLink?.error ? `throw code=${trialLink.error.code}` : `trial=${trialLink?.trial?.startMs}~${trialLink?.trial?.endMs}`)

await instance.dispose()
check('dispose', instance.status === 'disposed', instance.status)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
