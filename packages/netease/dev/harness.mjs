import { setup } from '../index.mjs'

const noopLogger = {
    info() {}, warn() {}, error() {}, debug() {},
    child() { return this },
}

/** 模拟 leafy 的 ctx：storage 与宿主同形（async get/set/delete/keys）。 */
export function makeCtx(cookie) {
    const commands = new Map()
    const store = new Map()
    if (cookie) store.set('cookie', cookie)
    const ctx = {
        pluginId: 'netease-cloud-music',
        name: '网易云音乐',
        version: '0.1.0',
        dirPath: new URL('..', import.meta.url).pathname,
        paths: { pluginDir: '.', dataDir: './dev/.dev-data' },
        logger: noopLogger,
        registerCommand(name, handler) {
            if (commands.has(name)) throw new Error(`重复注册命令 ${name}`)
            commands.set(name, handler)
        },
        registerProvider() {},
        sdk: {
            storage: {
                get: async (key) => store.get(key),
                set: async (key, value) => { store.set(key, value) },
                delete: async (key) => { store.delete(key) },
                keys: async () => [...store.keys()],
            },
        },
    }
    return { ctx, commands }
}

export async function load(cookie) {
    const { ctx, commands } = makeCtx(cookie)
    await setup(ctx)
    return commands
}

export function assert(condition, message) {
    if (!condition) throw new Error(message)
}

export function hasCookie() {
    return Boolean(process.env.NCM_COOKIE?.trim())
}

/**
 * 两段式：无 cookie 必须真跑；带 cookie 只在提供 NCM_COOKIE 时跑，否则 SKIP。
 * SKIP 不计入 PASS，避免「假全绿」。
 */
export async function twoStage(name, run) {
    const cookie = process.env.NCM_COOKIE?.trim()
    const stages = [
        { label: 'anonymous', cookie: undefined },
        { label: 'authed', cookie },
    ]
    const results = []
    for (const stage of stages) {
        if (stage.label === 'authed' && !stage.cookie) {
            results.push({ label: stage.label, status: 'SKIP', detail: '未设置 NCM_COOKIE' })
            continue
        }
        try {
            const detail = await run(stage.cookie)
            results.push({ label: stage.label, status: 'PASS', detail })
        } catch (err) {
            results.push({ label: stage.label, status: 'FAIL', detail: String(err?.message ?? err) })
        }
    }
    return { name, results }
}
