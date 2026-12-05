import { createRequire } from 'node:module'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const PKG = '@neteasecloudmusicapienhanced/api'
const require = createRequire(import.meta.url)

let pkgRoot = ''
let requestFn = null
let storage = null
let booted = false
const modules = new Map()

const pkgFile = (...parts) => join(pkgRoot, ...parts)
const tmpFile = (name) => join(tmpdir(), name)

/**
 * 轻量 bootstrap：替代 app.js 的 generateConfig()，不加载 main.js / server.js、不起端口。
 * 缺了 anonymous_token 会让 util/request.js 顶层 readFileSync 直接失败；
 * 缺了 xeapi_public_key 会让 song_url_v1 等 xeapi 接口报 "xeapi public key is missing"。
 */
export async function bootstrap(ctx) {
    if (booted) return
    pkgRoot = dirname(require.resolve(PKG))
    storage = ctx?.sdk?.storage ?? null

    if (!existsSync(tmpFile('anonymous_token'))) {
        writeFileSync(tmpFile('anonymous_token'), '', 'utf8')
    }

    if (!existsSync(tmpFile('xeapi_public_key'))) {
        global.deviceId ??= require(pkgFile('util', 'index.js')).generateDeviceId()
        const { getXeapiPublicKey } = require(pkgFile('util', 'xeapiKey.js'))
        const key = await getXeapiPublicKey({}, global.deviceId)
        writeFileSync(tmpFile('xeapi_public_key'), JSON.stringify(key), 'utf8')
    }

    requestFn = require(pkgFile('util', 'request.js'))
    booted = true
}

/** 命令首次调用时才加载对应 module/<name>.js 并缓存，注入 request 与登录态 cookie。 */
export async function call(moduleName, query = {}) {
    if (!booted) throw new Error('ncm: 未调用 bootstrap()')
    let fn = modules.get(moduleName)
    if (!fn) {
        fn = require(pkgFile('module', `${moduleName}.js`))
        modules.set(moduleName, fn)
    }
    const cookie = storage ? await storage.get('cookie') : undefined
    const args = cookie ? { ...query, cookie } : query
    return fn(args, requestFn)
}
