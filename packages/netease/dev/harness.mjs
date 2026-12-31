import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    const songRows = new Map()
    const songsById = new Map()
    const playlistRows = new Map([['playlist-dev', {
        id: 'playlist-dev', name: '探针目标歌单', pluginId: 'netease-cloud-music',
        createdAt: '', updatedAt: '',
    }]])
    const playlistSongs = new Map()
    const ctx = {
        dirPath: new URL('..', import.meta.url).pathname,
        dataDirPath: mkdtempSync(join(tmpdir(), 'leafy-ncm-dev-')),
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
            createSong: async (song) => {
                const id = `song-${String(song.pluginSongId)}`
                songRows.set(String(song.pluginSongId), id)
                songsById.set(id, { ...song, id })
                return { success: true, value: id }
            },
            createPlaylist: async (playlist) => {
                const id = `playlist-${playlistRows.size + 1}`
                playlistRows.set(id, { ...playlist, id })
                return { success: true, value: id }
            },
            addSongsToPlaylist: async (playlistId, songIds) => {
                if (!playlistRows.has(playlistId)) return { success: false, error: '歌单不存在' }
                playlistSongs.set(playlistId, [...(playlistSongs.get(playlistId) || []), ...songIds])
                return { success: true, value: true }
            },
            getAllPlaylists: async () => ({ success: true, value: [...playlistRows.values()] }),
            getPlaylistSongs: async (playlistId) => {
                if (!playlistRows.has(playlistId)) return { success: false, error: '歌单不存在' }
                const ids = playlistSongs.get(playlistId) || []
                return { success: true, value: ids.map((id) => songsById.get(id)).filter(Boolean) }
            },
            getSongIds: async (pluginId, pluginSongIds) => ({
                success: true,
                value: pluginSongIds.map((id) => pluginId === 'netease-cloud-music' ? songRows.get(String(id)) : undefined),
            }),
            getSongs: async (songIds) => ({ success: true, value: songIds.map((id) => songsById.get(id)).filter(Boolean) }),
            updateSong: async () => ({ success: true, value: true }),
            updateSongLyric: async () => ({ success: true, value: true }),
        },
    }
    return { ctx, commands, viewHandlers, pushes, store, songRows, playlistRows, playlistSongs }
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
