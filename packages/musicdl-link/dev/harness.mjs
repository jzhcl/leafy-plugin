import { setup } from '../src/index.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const noopLogger = {
    info() {}, warn() {}, error() {}, debug() {},
    child() { return this },
}

/** 模拟 leafy 的 ctx：只给本插件用到的 registerProvider / logger / sdk.errors；storage / view 等为 noop */
export function makeCtx() {
    const providers = []
    const ctx = {
        dirPath: new URL('..', import.meta.url).pathname,
        dataDirPath: './dev/.dev-data',
        runtimeVersion: process.version,
        getInstalledPlugins: () => ['qq-music', 'netease-cloud-music', 'musicdl-link'],
        logger: noopLogger,
        registerProvider(targetPluginId, command, handler) {
            providers.push({ targetPluginId, command, handler })
        },
        registerCommand() {
            throw new Error('musicdl-link 不应注册命令')
        },
        storage: { get() {}, set() {}, delete() {}, keys: () => [] },
        message: { info() {}, warn() {}, success() {}, error() {} },
        view: {
            isVisible: async () => false,
            request: async () => ({ success: false, error: 'dev 无视图' }),
            send() {},
            handle() {},
            onOpen() {},
            onClose() {},
        },
        sdk: { errors: contractErrors },
    }
    return { ctx, providers }
}

export async function load() {
    const { ctx, providers } = makeCtx()
    const handle = await setup(ctx)
    const handlerOf = (target) => {
        const hit = providers.find((p) => p.targetPluginId === target && p.command === 'getSongLink')
        if (!hit) throw new Error(`未注册 provider ${target}:getSongLink`)
        return hit.handler
    }
    return {
        providers,
        handle,
        qq: handlerOf('qq-music'),
        netease: handlerOf('netease-cloud-music'),
    }
}

export function assert(condition, message) {
    if (!condition) throw new Error(message)
}

export const QUALITY_ORDER = ['Standard', 'HQ', 'SQ', 'Hi-Res']
export const qualityRank = (q) => QUALITY_ORDER.indexOf(q)

/** 期望抛契约错误：返回 { code, message }；没抛或不是期望 code 直接断言失败 */
export async function expectContractError(fn, code, label) {
    let err = null
    try {
        await fn()
    } catch (e) {
        err = e
    }
    assert(err, `${label}：应抛契约错误 ${code}，但正常返回了`)
    assert(err.code === code, `${label}：应抛 ${code}，实际 ${err.code ?? '(无 code)'} ${err.message ?? err}`)
    assert(typeof err.message === 'string' && err.message.length > 0, `${label}：错误缺少用户提示文案`)
    return err
}
