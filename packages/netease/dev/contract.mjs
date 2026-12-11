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
check('注册 5 命令', JSON.stringify(actual) === JSON.stringify(expected), actual.join(','))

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

// ⚠️ 入参按**宿主的真实 payload** 构造：主键在顶层 `pluginSongId`。
// 早先这里传 `{ meta: { id } }`（插件自己的旧假设），结果探针全绿、真实播放链路全断。
const lyric = await instance.invoke('getSongLyric', { pluginSongId: '167882', meta: {} })
check('invoke(getSongLyric)', typeof lyric.lyric === 'string' && lyric.lyric.includes('[00:'),
    `lyric=${lyric.lyric?.length}`)

const link = await instance.invoke('getSongLink', { pluginSongId: '167882', meta: {}, quality: 'Standard' })
check('invoke(getSongLink)', link === null || typeof link === 'string', `url=${link ? '有' : 'null'}`)

await instance.dispose()
check('dispose', instance.status === 'disposed', instance.status)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
