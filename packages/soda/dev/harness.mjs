import { setup } from '../src/index.ts'
import { contractErrors } from '../../../../leafy/plugin-host/errors.mjs'

const noopLogger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this } }

export function makeCtx(credential) {
    const commands = new Map()
    const viewHandlers = new Map()
    const pushes = []
    const store = new Map()
    if (credential) store.set('soda_credential', credential)
    const ctx = {
        dirPath: new URL('..', import.meta.url).pathname,
        dataDirPath: './dev/.dev-data',
        runtimeVersion: process.version,
        getInstalledPlugins: () => ['soda-music'],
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
