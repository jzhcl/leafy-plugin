/** 推荐缓存探针：跨重启命中、6 小时过期、06:00 日切、详情绑定父级、失败不缓存与登录清缓存。 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { registerRecommendCommands, clearRecommendCache } from '../src/recommend.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

const DIR = mkdtempSync(join(tmpdir(), 'leafy-qq-cache-'))
const CACHE_FILE = join(DIR, 'recommend-cache.json')
const SIX_HOURS = 6 * 60 * 60 * 1000
const TZ_OFFSET = 8 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

const tick = () => new Promise((r) => setTimeout(r, 0))
const ok = (body) => ({ status: 200, body: { code: 0, ...body } })
const song = (mid, name) => ({ mid, name, singer: [{ mid: 's1', name: '歌手' }], duration: 180000, file: { size_128: 10000 } })

function makeCgi(overrides = {}) {
    const calls = new Map()
    const keyOf = (module, method) => `${module}/${method}`
    const cgi = async (module, method, param = {}) => {
        const key = keyOf(module, method)
        calls.set(key, (calls.get(key) ?? 0) + 1)
        if (overrides[key]) return overrides[key](param)
        switch (key) {
            case 'music.recommend.TrackRelationServer/GetRadarSong':
                return ok({
                    VecSongs: [{ Track: song('d1', '日推1'), RadioRecTag: { RecReasonTemplate: '根据你喜欢的歌推荐' } }],
                    HasMore: false,
                })
            case 'music.playlist.PlaylistSquare/GetRecommendFeed':
                return ok({
                    List: [{ Playlist: { basic: { tid: 10, title: '歌单1', song_cnt: 10 } } }],
                    HasMore: false,
                })
            case 'newsong.NewSongServer/get_new_song_info':
                return ok({ songlist: [song('n1', '新歌1')] })
            case 'music.musicToplist.Toplist/GetAll':
                return ok({
                    group: [{
                        groupName: '巅峰榜',
                        toplist: Array.from({ length: 6 }, (_, i) => ({
                            topId: 30 + i, title: `榜${i}`, updateTips: '每日更新',
                            song: [{ songId: 't' + i, title: '榜首' + i, singerName: '甲' }],
                        })),
                    }],
                })
            case 'music.musicToplist.Toplist/GetDetail':
                return ok({
                    data: { topId: param.topId ?? 30, title: '榜30', totalNum: 1 },
                    songInfoList: [song('t100', '榜首')],
                })
            case 'music.srfDissInfo.DissInfo/CgiGetDiss':
                return ok({
                    dirinfo: { id: param.disstid ?? 10, title: '歌单1' },
                    songlist: [song('p11', '曲目11')],
                    hasmore: 0,
                })
            default:
                throw new Error(`未预期的 CGI：${key}`)
        }
    }
    return { cgi, calls, total: () => [...calls.values()].reduce((a, b) => a + b, 0) }
}

const logs = []
const logger = {
    info: (text) => logs.push({ level: 'info', text }),
    warn: (text) => logs.push({ level: 'warn', text }),
    debug: (text) => logs.push({ level: 'debug', text }),
    error: (text) => logs.push({ level: 'error', text }),
}

function makeCommands(cgi) {
    const commands = new Map()
    registerRecommendCommands({
        dataDirPath: DIR,
        sdk: { errors: contractErrors },
        logger,
        registerCommand(name, handler) { commands.set(name, handler) },
    }, cgi)
    const cmd = (name) => commands.get(name)
    const firstPage = async () => {
        await cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
        await cmd('getRecommendDaily')({ page: 1, pageSize: 8 })
        await cmd('getTopLists')({ page: 1, pageSize: 6 })
        await cmd('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    }
    return { cmd, firstPage }
}

const readCache = () => JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
const writeCache = (data) => writeFileSync(CACHE_FILE, JSON.stringify(data) + '\n', 'utf8')

function nextBeijingSix(at) {
    const local = at + TZ_OFFSET
    const target = Math.floor(local / DAY) * DAY + 6 * 60 * 60 * 1000
    return (target > local ? target : target + DAY) - TZ_OFFSET
}

function ageOut(entries, shift) {
    const now = Date.now()
    for (const entry of Object.values(entries)) {
        entry.at -= shift
        entry.expireAt = Math.min(entry.expireAt - shift, now - 1000)
    }
}

{
    const { cgi, total } = makeCgi()
    const { cmd, firstPage } = makeCommands(cgi)
    await firstPage()
    await tick()
    check('首屏四类命令共 4 次回源', total() === 4, `实际 ${total()}`)

    await firstPage()
    check('同实例重复请求全部命中', total() === 4, `实际 ${total()}`)

    const entries = readCache().entries
    check('6 小时缓存时长', ['playlists:0:6', 'newsongs', 'toplists'].every((k) => entries[k].expireAt - entries[k].at === SIX_HOURS))
    check('每日推荐按北京时间 06:00 日切', entries.radar.expireAt === nextBeijingSix(entries.radar.at),
        `at=${entries.radar.at} expireAt=${entries.radar.expireAt}`)

    const second = makeCgi()
    const restarted = makeCommands(second.cgi)
    await restarted.firstPage()
    await restarted.cmd('getTopLists')({ page: 2, pageSize: 6 })
    check('跨重启命中磁盘缓存（含翻页）', second.total() === 0, `实际 ${second.total()}`)

    const aged = readCache()
    ageOut(aged.entries, SIX_HOURS + 1000)
    writeCache(aged)
    const third = makeCgi()
    await makeCommands(third.cgi).firstPage()
    await tick()
    check('过期后四类全部重新回源', third.total() === 4, `实际 ${third.total()}`)

    const detailCgi = makeCgi()
    const details = makeCommands(detailCgi.cgi)
    await details.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await details.cmd('getTopListDetail')({ topList: { pluginTopListId: '30' } })
    const afterFirst = detailCgi.calls.get('music.srfDissInfo.DissInfo/CgiGetDiss') + detailCgi.calls.get('music.musicToplist.Toplist/GetDetail')
    await details.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await details.cmd('getTopListDetail')({ topList: { pluginTopListId: '30' } })
    await tick()
    const afterSecond = detailCgi.calls.get('music.srfDissInfo.DissInfo/CgiGetDiss') + detailCgi.calls.get('music.musicToplist.Toplist/GetDetail')
    check('详情命令命中缓存', afterSecond === afterFirst, `${afterFirst} -> ${afterSecond}`)

    const detailRestart = makeCgi()
    const restartSession = makeCommands(detailRestart.cgi)
    await restartSession.firstPage()
    await restartSession.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    check('详情缓存跨重启命中', detailRestart.calls.get('music.srfDissInfo.DissInfo/CgiGetDiss') === undefined)

    const parentAged = readCache()
    ageOut(parentAged.entries, SIX_HOURS + 1000)
    writeCache(parentAged)
    const parentCgi = makeCgi()
    const parentSession = makeCommands(parentCgi.cgi)
    await parentSession.cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    await parentSession.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await tick()
    check('父级过期时详情缓存失效并回源',
        parentCgi.calls.get('music.playlist.PlaylistSquare/GetRecommendFeed') === 1 &&
        parentCgi.calls.get('music.srfDissInfo.DissInfo/CgiGetDiss') === 1,
        JSON.stringify([...parentCgi.calls]))
}

{
    clearRecommendCache()
    check('清缓存删除磁盘文件', !existsSync(CACHE_FILE))

    const failing = makeCgi({ 'music.playlist.PlaylistSquare/GetRecommendFeed': () => ({ status: 500, body: { code: 500 } }) })
    const { cmd } = makeCommands(failing.cgi)
    let error = null
    try { await cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 }) } catch (err) { error = err }
    await tick()
    check('请求失败抛 NetworkError', error?.code === 'network', `实际 ${error?.code ?? error}`)
    check('失败结果不落盘', !existsSync(CACHE_FILE) || readCache().entries['playlists:0:6'] === undefined)

    const recovered = makeCgi()
    await makeCommands(recovered.cgi).firstPage()
    await tick()
    check('失败后可正常回源并写入缓存', recovered.calls.get('music.playlist.PlaylistSquare/GetRecommendFeed') === 1 && existsSync(CACHE_FILE))
}

{
    clearRecommendCache()
    const fresh = makeCgi()
    await makeCommands(fresh.cgi).firstPage()
    await tick()
    check('清缓存后下一轮全部重新回源', fresh.total() === 4, `实际 ${fresh.total()}`)
}

{
    clearRecommendCache()
    let resolveSlow
    const slow = makeCgi({
        'music.playlist.PlaylistSquare/GetRecommendFeed': () =>
            new Promise((resolve) => { resolveSlow = () => resolve(ok({ List: [], HasMore: false })) }),
    })
    const { cmd } = makeCommands(slow.cgi)
    const pending = cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    await tick()
    clearRecommendCache()
    resolveSlow()
    await pending
    await tick()
    check('清缓存后的在途旧响应不写回缓存',
        !existsSync(CACHE_FILE) || readCache().entries['playlists:0:6'] === undefined)
}

{
    const has = (phrase) => logs.some((entry) => entry.text.includes(phrase))
    check('日志覆盖缓存命中与回源',
        has('推荐缓存命中') && has('推荐缓存回源') && has('详情缓存命中') && has('详情缓存回源'),
        `logs=${logs.length} hit=${has('推荐缓存命中')} load=${has('推荐缓存回源')} dhit=${has('详情缓存命中')} dload=${has('详情缓存回源')}`)
    check('清缓存输出 info 日志',
        logs.some((entry) => entry.level === 'info' && entry.text.includes('推荐缓存已清除')),
        `logs=${logs.length}`)
}

{
    const sessionSrc = await readFile(new URL('../src/session.ts', import.meta.url), 'utf8')
    const indexSrc = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
    check('登录成功、登出、登录失效均触发清缓存回调', (sessionSrc.match(/this\.onAuthChange\?\.\(\)/g) ?? []).length === 3)
    check('index.ts 将 clearRecommendCache 接入 Session',
        /new Session\(ctx, clearRecommendCache\)/.test(indexSrc))
}

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'} ${c.label}${c.detail ? ` (${c.detail})` : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length) process.exitCode = 1
