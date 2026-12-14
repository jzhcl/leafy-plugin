import { createRequire } from 'node:module'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Credentials, type CredentialUtil } from './credential.ts'

const PKG = '@neteasecloudmusicapienhanced/api'
const require = createRequire(import.meta.url)

/** 第三方包是纯 JS，没有可用类型声明；只在这一层收敛成宽松形状 */
type AnyModule = Record<string, any>
/** 命令模块导出的是一个可调用函数（args, request）=> response */
type CommandFn = (args: Record<string, unknown>, request: AnyModule | null) => Promise<NcmResponse>

let pkgRoot = ''
let requestFn: AnyModule | null = null
let credentials: Credentials | null = null
let booted = false
const modules = new Map<string, CommandFn>()

const pkgFile = (...parts: string[]) => join(pkgRoot, ...parts)
const tmpFile = (name: string) => join(tmpdir(), name)

/** 第三方包返回的响应：两层 body + set-cookie 数组 */
export interface NcmResponse {
    status?: number
    body?: any
    cookie?: string[]
}

/**
 * 轻量 bootstrap：替代 app.js 的 generateConfig()，不加载 main.js / server.js、不起端口。
 * 缺了 anonymous_token 会让 util/request.js 顶层 readFileSync 直接失败；
 * 缺了 xeapi_public_key 会让 song_url_v1 等 xeapi 接口报 "xeapi public key is missing"。
 */
export async function bootstrap(ctx: { storage: PluginStorage }): Promise<void> {
    if (booted) return
    // api-enhanced 的 song_url_v1 等模块 require('dotenv').config()，dotenv v17 会往 stdout
    // 打 tip 日志污染插件协议道，这里在首次 require 前静默
    process.env.DOTENV_CONFIG_QUIET ??= 'true'
    pkgRoot = dirname(require.resolve(PKG))

    const util = require(pkgFile('util', 'index.js')) as CredentialUtil
    credentials = new Credentials(ctx.storage, util)

    if (!existsSync(tmpFile('anonymous_token'))) {
        writeFileSync(tmpFile('anonymous_token'), '', 'utf8')
    }

    if (!existsSync(tmpFile('xeapi_public_key'))) {
        const g = globalThis as { deviceId?: string }
        g.deviceId ??= util.generateDeviceId()
        const { getXeapiPublicKey } = require(pkgFile('util', 'xeapiKey.js'))
        const key = await getXeapiPublicKey({}, g.deviceId)
        writeFileSync(tmpFile('xeapi_public_key'), JSON.stringify(key), 'utf8')
    }

    requestFn = require(pkgFile('util', 'request.js'))
    booted = true
}

/** 取凭据容器（bootstrap 后可用） */
export function getCredentials(): Credentials {
    if (!credentials) throw new Error('ncm: 未调用 bootstrap()')
    return credentials
}

/**
 * 命令首次调用时才加载对应 module/<name>.js 并缓存，注入 request 与登录态 cookie。
 * 响应带 set-cookie（answer.cookie），登录流程据此粘滞 MUSIC_U。
 */
export async function call(
    moduleName: string,
    query: Record<string, unknown> = {},
): Promise<NcmResponse> {
    if (!booted || !credentials) throw new Error('ncm: 未调用 bootstrap()')
    let fn: CommandFn | undefined = modules.get(moduleName)
    if (!fn) {
        fn = require(pkgFile('module', `${moduleName}.js`)) as CommandFn
        modules.set(moduleName, fn)
    }
    const cookie = credentials.getCookie()
    const hasCookie = Object.keys(cookie).length > 0
    const args = hasCookie ? { ...query, cookie } : query
    return fn(args, requestFn)
}
