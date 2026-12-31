/** 推荐缓存探针：跨重启命中、6 小时过期、06:00 日切、详情绑定父级、失败不缓存与登录清缓存。 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { registerRecommendCommands, clearRecommendCache } from '../recommend.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

const DIR = mkdtempSync(join(tmpdir(), 'leafy-ncm-cache-'))
const CACHE_FILE = join(DIR, 'recommend-cache.json')
const SIX_HOURS = 6 * 60 * 60 * 1000
const TZ_OFFSET = 8 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

const tick = () => new Promise((r) => setTimeout(r, 0))

function ok(body) {
    return { status: 200, body: { code: 200, ...body } }
}

function makeFetch(overrides = {}) {
    const calls = new Map()
    const fetchFn = async (moduleName, query = {}) => {
        calls.set(moduleName, (calls.get(moduleName) ?? 0) + 1)
        if (overrides[moduleName]) return overrides[moduleName](query)
        switch (moduleName) {
            case 'recommend_songs':
                return ok({
                    data: {
                        dailySongs: [{ id: 1, name: '日推1', dt: 180000, ar: [{ name: '甲' }], al: { name: '专辑A', picUrl: 'http://x/a.jpg' } }],
                        recommendReasons: [{ songId: 1, reason: '因为你喜欢' }],
                    },
                })
            case 'personalized':
                return ok({
                    result: [{ id: 10, name: '歌单1', picUrl: 'http://x/p.jpg', trackCount: 10, playCount: 100 }],
                })
            case 'personalized_newsong':
                return ok({
                    result: [{ song: { id: 20, name: '新歌1', dt: 200000, artists: [{ name: '乙' }], album: { name: '专辑B' } }, picUrl: 'http://x/n.jpg' }],
                })
            case 'toplist':
                return ok({
                    list: Array.from({ length: 6 }, (_, i) => ({
                        id: 30 + i, name: `榜${i}`, coverImgUrl: 'http://x/t.jpg', updateFrequency: '每天更新', trackCount: 100,
                    })),
                })
            case 'top_list':
                return ok({
                    playlist: {
                        id: query.id ?? 30,
                        name: '榜单详情',
                        tracks: [{ id: 100 + Number(query.id ?? 30), name: '榜首', ar: [{ name: '丙' }], al: { picUrl: 'http://x/s.jpg' } }],
                    },
                })
            case 'playlist_detail':
                return ok({
                    playlist: {
                        id: query.id ?? 10, name: '歌单1', coverImgUrl: 'http://x/p.jpg',
                        creator: { nickname: '作者', avatarUrl: 'http://x/c.jpg' },
                        tags: ['流行'], tracks: [{ id: 11, name: '曲目11' }],
                    },
                })
            default:
                throw new Error(`未预期的接口：${moduleName}`)
        }
    }
    return { fetchFn, calls, total: () => [...calls.values()].reduce((a, b) => a + b, 0) }
}

const logs = []

function makeCommands(fetchFn) {
    const commands = new Map()
    registerRecommendCommands({
        dataDirPath: DIR,
        sdk: { errors: contractErrors },
        logger: {
            info: (text) => logs.push({ level: 'info', text }),
            warn: (text) => logs.push({ level: 'warn', text }),
            debug: (text) => logs.push({ level: 'debug', text }),
            error: (text) => logs.push({ level: 'error', text }),
        },
        registerCommand(name, handler) { commands.set(name, handler) },
    }, fetchFn)
    const cmd = (name) => commands.get(name)
    const firstPage = async () => {
        await cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
        await cmd('getRecommendDaily')({ page: 1, pageSize: 8 })
        await cmd('getTopLists')({ page: 1, pageSize: 6 })
        await cmd('getRecommendNewSongs')({ page: 1, pageSize: 8 })
    }
    return { cmd, firstPage }
}

function readCache() {
    return JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
}

function writeCache(data) {
    writeFileSync(CACHE_FILE, JSON.stringify(data) + '\n', 'utf8')
}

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
    const { fetchFn, total } = makeFetch()
    const { cmd, firstPage } = makeCommands(fetchFn)
    await firstPage()
    await tick()
    check('首屏四类命令 + 6 个榜单预览共 10 次回源', total() === 10, `实际 ${total()}`)

    await firstPage()
    check('同实例重复请求全部命中', total() === 10, `实际 ${total()}`)

    const cache = readCache()
    const entries = cache.entries
    check('6 小时缓存时长', ['playlists', 'newsongs', 'toplists'].every((k) => entries[k].expireAt - entries[k].at === SIX_HOURS))
    check('榜单预览按榜单 ID 独立缓存', Object.keys(entries).filter((k) => k.startsWith('topPreview:')).length === 6)
    check('每日推荐按北京时间 06:00 日切', entries.daily.expireAt === nextBeijingSix(entries.daily.at),
        `at=${entries.daily.at} expireAt=${entries.daily.expireAt}`)

    const second = makeFetch()
    const restarted = makeCommands(second.fetchFn)
    await restarted.firstPage()
    await restarted.cmd('getTopLists')({ page: 2, pageSize: 6 })
    check('跨重启命中磁盘缓存（含翻页）', second.total() === 0, `实际 ${second.total()}`)

    const aged = readCache()
    ageOut(aged.entries, SIX_HOURS + 1000)
    writeCache(aged)
    const third = makeFetch()
    const afterExpiry = makeCommands(third.fetchFn)
    await afterExpiry.firstPage()
    await tick()
    check('6 小时过期后四类与预览全部重新回源', third.total() === 10, `实际 ${third.total()}`)

    const detailFetch = makeFetch()
    const details = makeCommands(detailFetch.fetchFn)
    await details.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await details.cmd('getTopListDetail')({ topList: { pluginTopListId: '30' } })
    const afterFirstDetail = detailFetch.calls.get('playlist_detail') + detailFetch.calls.get('top_list')
    await details.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await details.cmd('getTopListDetail')({ topList: { pluginTopListId: '30' } })
    await tick()
    const afterSecondDetail = detailFetch.calls.get('playlist_detail') + detailFetch.calls.get('top_list')
    check('详情命令命中缓存', afterSecondDetail === afterFirstDetail, `${afterFirstDetail} -> ${afterSecondDetail}`)

    const detailRestart = makeFetch()
    const detailSession = makeCommands(detailRestart.fetchFn)
    await detailSession.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await detailSession.cmd('getTopListDetail')({ topList: { pluginTopListId: '30' } })
    check('详情缓存跨重启命中', detailRestart.total() === 0, `实际 ${detailRestart.total()}`)

    const parentAged = readCache()
    ageOut(parentAged.entries, SIX_HOURS + 1000)
    writeCache(parentAged)
    const parentFetch = makeFetch()
    const parentSession = makeCommands(parentFetch.fetchFn)
    await parentSession.cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    await parentSession.cmd('getRecommendPlaylistDetail')({ playlist: { pluginPlaylistId: '10' } })
    await tick()
    check('父级过期时详情缓存失效并回源',
        parentFetch.calls.get('personalized') === 1 && parentFetch.calls.get('playlist_detail') === 1,
        JSON.stringify([...parentFetch.calls]))
    const refreshed = readCache()
    check('详情缓存重新绑定父级时间点',
        refreshed.entries['playlistDetail:10'].parentAt === refreshed.entries.playlists.at)
}

{
    clearRecommendCache()
    check('清缓存删除磁盘文件', !existsSync(CACHE_FILE))

    const failing = makeFetch({ personalized: () => ({ status: 500, body: { code: 500 } }) })
    const { cmd } = makeCommands(failing.fetchFn)
    let error = null
    try { await cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 }) } catch (err) { error = err }
    await tick()
    check('请求失败抛 NetworkError', error?.code === 'network', `实际 ${error?.code ?? error}`)
    check('失败结果不落盘', !existsSync(CACHE_FILE) || readCache().entries.playlists === undefined)

    const recovered = makeFetch()
    const okSession = makeCommands(recovered.fetchFn)
    await okSession.firstPage()
    await tick()
    check('失败后可正常回源并写入缓存', recovered.calls.get('personalized') === 1 && existsSync(CACHE_FILE))
}

{
    clearRecommendCache()
    const fresh = makeFetch()
    await makeCommands(fresh.fetchFn).firstPage()
    await tick()
    check('清缓存后下一轮全部重新回源', fresh.total() === 10, `实际 ${fresh.total()}`)
}

{
    clearRecommendCache()
    let resolveSlow
    const slow = makeFetch({
        personalized: () => new Promise((resolve) => { resolveSlow = () => resolve(ok({ result: [{ id: 99, name: '旧身份' }] })) }),
    })
    const { cmd } = makeCommands(slow.fetchFn)
    const pending = cmd('getRecommendPlaylists')({ page: 1, pageSize: 6 })
    await tick()
    clearRecommendCache()
    resolveSlow()
    await pending
    await tick()
    check('清缓存后的在途旧响应不写回缓存',
        !existsSync(CACHE_FILE) || readCache().entries.playlists === undefined)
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
    const sessionSrc = await readFile(new URL('../session.ts', import.meta.url), 'utf8')
    const indexSrc = await readFile(new URL('../index.ts', import.meta.url), 'utf8')
    check('登录成功、登出、登录失效均触发清缓存回调', (sessionSrc.match(/this\.onAuthChange\?\.\(\)/g) ?? []).length === 3)
    check('index.ts 将 clearRecommendCache 接入 Session',
        /new Session\(ctx as PluginContext, getCredentials\(\), clearRecommendCache\)/.test(indexSrc))
}

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'} ${c.label}${c.detail ? ` (${c.detail})` : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length) process.exitCode = 1
