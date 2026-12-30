/** 宿主契约探针：用 leafy 真实 PluginInstance 加载本插件目录，验证 provider 声明注册与调用形状。 */
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const hostUrl = new URL('../../../../leafy/plugin-host/PluginInstance.mjs', import.meta.url)
const { PluginInstance } = await import(hostUrl.href)

const manifest = JSON.parse(await readFile(join(pluginDir, 'plugin.json'), 'utf8'))

const descriptorProviders = (manifest.contributions?.providers ?? []).map((p) => ({
    toPluginId: p.targetPlugin ?? p.targetPluginId,
    command: p.command,
    title: p.title ?? p.command,
    enable: true,
}))
const descriptor = {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    dirPath: pluginDir,
    main: manifest.main,
    commands: manifest.contributions?.commands ?? [],
    providers: descriptorProviders,
}

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this } }
const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

const instance = new PluginInstance({
    descriptor,
    dataDir: join(tmpdir(), 'leafy-plugin-musicdl-contract'),
    logger,
})
await instance.activate()
check('activate', instance.status === 'active', instance.status)
check('不注册命令', instance.commands.size === 0, `commands=${[...instance.commands.keys()].join(',') || '(无)'}`)
check('注册 2 个 provider', instance.providers.length === 2, `providers=${instance.providers.length}`)
for (const [target, command] of [['qq-music', 'getSongLink'], ['netease-cloud-music', 'getSongLink']]) {
    const p = instance.providers.find((x) => x.targetPluginId === target && x.command === command)
    check(
        `provider ${target}:${command}`,
        p && p.providerPluginId === manifest.id && p.priority === 0 && typeof p.handler === 'function',
        p ? `priority=${p.priority}` : '缺失',
    )
}

const handlerOf = (target) => instance.providers.find((x) => x.targetPluginId === target)?.handler

let qqLink = null
let qqError = null
try {
    qqLink = await handlerOf('qq-music')({ song: { pluginSongId: '0039MnYb0qxYhV', duration: 269 }, quality: 'HQ' })
} catch (err) {
    qqError = err
}
check(
    'invoke(qq-music:getSongLink)',
    qqLink?.isTrial === false && qqLink?.quality === 'HQ' && /^https:\/\//.test(qqLink?.url ?? ''),
    qqError ? `throw ${qqError.code} ${qqError.message}` : `quality=${qqLink?.quality} url=${String(qqLink?.url ?? '').slice(0, 48)}`,
)

let neLink = null
let neError = null
try {
    neLink = await handlerOf('netease-cloud-music')({ song: { pluginSongId: '1357374736', duration: 240 }, quality: 'SQ' })
} catch (err) {
    neError = err
}
check(
    'invoke(netease-cloud-music:getSongLink)',
    neLink?.isTrial === false && neLink?.quality === 'SQ' && /^https:\/\//.test(neLink?.url ?? ''),
    neError ? `throw ${neError.code} ${neError.message}` : `quality=${neLink?.quality} url=${String(neLink?.url ?? '').slice(0, 48)}`,
)

let badCode = null
try {
    await handlerOf('qq-music')({ song: {}, quality: 'HQ' })
} catch (err) {
    badCode = err?.code
}
check('缺主键抛 bad-request', badCode === 'bad-request', `code=${badCode}`)

await instance.dispose()
check('dispose', instance.status === 'disposed', instance.status)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
