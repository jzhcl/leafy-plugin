import { setup } from '../index.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const noopLogger = {
    info() {}, warn() {}, error() {}, debug() {},
    child() { return this },
}

/** 模拟 leafy 的新 ctx：storage 同步；view/message/sdk 在 dev 里给 noop stub。 */
export function makeCtx(cookie) {
    const commands = new Map()
    const viewHandlers = new Map()
    const pushes = []
    const store = new Map()
    if (cookie) store.set('cookie', cookie)
    const ctx = {
        dirPath: new URL('..', import.meta.url).pathname,
        dataDirPath: './dev/.dev-data',
        runtimeVersion: process.version,
        getInstalledPlugins: () => ['netease-cloud-music'],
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
