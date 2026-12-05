// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { setup } from '../dist/index.mjs'

/** 模拟 leafy 的 ctx：storage 与宿主同形（async get/set/delete/keys）。 */
export function makeCtx(credential) {
    const store = new Map()
    if (credential) store.set('qq_credential', credential)
    const commands = new Map()
    const warns = []
    const ctx = {
        sdk: {
            storage: {
                get: async (key) => store.get(key),
                set: async (key, value) => { store.set(key, value) },
                delete: async (key) => { store.delete(key) },
                keys: async () => [...store.keys()],
            },
        },
        logger: { warn: (...args) => warns.push(args.map(String).join(' ')) },
        registerCommand(name, handler) {
            if (commands.has(name)) throw new Error(`重复注册命令 ${name}`)
            commands.set(name, handler)
        },
    }
    return { ctx, commands, warns }
}

export async function load(credential) {
    const { ctx, commands, warns } = makeCtx(credential)
    const handle = await setup(ctx)
    return { commands, warns, dispose: () => handle.dispose() }
}

export function assert(condition, message) {
    if (!condition) throw new Error(message)
}

/** 两段式：无凭据必须真跑；带凭据需 QQ_CREDENTIAL（JSON）否则 SKIP，SKIP 不计 PASS。 */
export async function twoStage(name, run) {
    const raw = process.env.QQ_CREDENTIAL?.trim()
    let credential
    if (raw) {
        try { credential = JSON.parse(raw) } catch { credential = raw }
    }
    const stages = [
        { label: 'anonymous', value: undefined },
        { label: 'authed', value: credential },
    ]
    const results = []
    for (const stage of stages) {
        if (stage.label === 'authed' && !stage.value) {
            results.push({ label: stage.label, status: 'SKIP', detail: '未设置 QQ_CREDENTIAL' })
            continue
        }
        try {
            results.push({ label: stage.label, status: 'PASS', detail: await run(stage.value) })
        } catch (err) {
            results.push({ label: stage.label, status: 'FAIL', detail: String(err?.message ?? err) })
        }
    }
    return { name, results }
}
