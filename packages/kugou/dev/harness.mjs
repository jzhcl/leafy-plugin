import { setup } from '../src/index.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const noopLogger = {
    info() {}, warn() {}, error() {}, debug() {},
    child() { return this },
}

/** 模拟 leafy 的 ctx：storage 同步；view/message/sdk 在 dev 里给 noop / 记录 stub。 */
export function makeCtx(credential) {
    const commands = new Map()
    const viewHandlers = new Map()
    const pushes = []
    const store = new Map()
    if (credential) store.set('kugou_credential', credential)
    const ctx = {
        dirPath: new URL('..', import.meta.url).pathname,
        dataDirPath: './dev/.dev-data',
        runtimeVersion: process.version,
        getInstalledPlugins: () => ['kugou-music'],
        logger: noopLogger,
        registerCommand(name, handler) {
            if (commands.has(name)) throw new Error(`重复注册命令 ${name}`)
            commands.set(name, handler)
        },
        registerProvider() {},
        storage: {
            get: (key) => store.get(key),
            set: (key, value) => { store.set(key, value) },
            delete: (key) => { store.delete(key) },
            keys: () => [...store.keys()],
        },
        message: { info() {}, warn() {}, success() {}, error() {} },
        view: {
            isVisible: async () => false,
            request: async () => ({ success: false, error: 'dev 无视图' }),
            send: (action, payload) => pushes.push({ action, payload }),
            handle: (action, handler) => viewHandlers.set(action, handler),
            onOpen() {}, onClose() {},
        },
        sdk: {
            errors: contractErrors,
            createSong: async () => ({ success: true, value: 'song-dev' }),
            createPlaylist: async () => ({ success: true, value: 'playlist-dev' }),
            addSongsToPlaylist: async () => ({ success: true, value: true }),
            getAllPlaylists: async () => ({ success: true, value: [] }),
            getSongs: async () => ({ success: true, value: [] }),
            updateSong: async () => ({ success: true, value: true }),
            updateSongLyric: async () => ({ success: true, value: true }),
        },
    }
    return { ctx, commands, viewHandlers, pushes, store }
}

export async function load(credential) {
    const { ctx, commands } = makeCtx(credential)
    await setup(ctx)
    return commands
}

export function assert(condition, message) {
    if (!condition) throw new Error(message)
}

/** KUGOU_CREDENTIAL（JSON 对象 {token,userid}）→ 凭据；未设置返回 undefined */
export function credentialFromEnv() {
    const raw = process.env.KUGOU_CREDENTIAL?.trim()
    if (!raw) return undefined
    try {
        const parsed = JSON.parse(raw)
        return parsed && parsed.token && parsed.userid ? parsed : undefined
    } catch {
        return undefined
    }
}

/**
 * 两段式：无凭据必须真跑；带凭据只在提供 KUGOU_CREDENTIAL 时跑，否则 SKIP。
 * SKIP 不计入 PASS，避免「假全绿」。
 */
export async function twoStage(name, run) {
    const credential = credentialFromEnv()
    const stages = [
        { label: 'anonymous', value: undefined },
        { label: 'authed', value: credential },
    ]
    const results = []
    for (const stage of stages) {
        if (stage.label === 'authed' && !stage.value) {
            results.push({ label: stage.label, status: 'SKIP', detail: '未设置 KUGOU_CREDENTIAL' })
            continue
        }
        try {
            const detail = await run(stage.value)
            results.push({ label: stage.label, status: 'PASS', detail })
        } catch (err) {
            results.push({ label: stage.label, status: 'FAIL', detail: String(err?.message ?? err) })
        }
    }
    return { name, results }
}
