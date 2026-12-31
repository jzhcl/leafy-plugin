/** 自动同步调度探针：冷却期判定、仅安排一次、不在 setup 内同步执行、dispose 可取消。 */
import { PlaylistImporter, AUTO_SYNC_COOLDOWN_MS } from '../playlist-import.ts'

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

const origSetTimeout = globalThis.setTimeout
const origClearTimeout = globalThis.clearTimeout
const timers = []
const cleared = []
globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length }
globalThis.clearTimeout = (h) => cleared.push(h)

function makeImporter(lastSyncAt, bindings = []) {
    const store = new Map()
    if (lastSyncAt != null) store.set('ncm:lastSyncAt', lastSyncAt)
    if (bindings.length) store.set('ncm:syncBindings', bindings)
    const sends = []
    const ctx = {
        storage: {
            get: (k) => store.get(k),
            set: (k, v) => store.set(k, v),
            delete: (k) => store.delete(k),
            keys: () => [...store.keys()],
        },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        view: { send: (action, payload) => sends.push({ action, payload }) },
        sdk: {
            getPlaylistSongs: async () => ({ success: false, error: '歌单不存在' }),
            getSongIds: async (_p, ids) => ({ success: true, value: ids.map(() => 'song-1') }),
            createSong: async () => { throw new Error('不应调用 createSong') },
            addSongsToPlaylist: async () => ({ success: true, value: true }),
            getAllPlaylists: async () => ({ success: true, value: [] }),
        },
    }
    return { importer: new PlaylistImporter(ctx, { getAccount: async () => ({ loggedIn: false }) }), store, sends }
}

check('冷却期为 3 小时', AUTO_SYNC_COOLDOWN_MS === 3 * 60 * 60 * 1000)

timers.length = 0
{
    const { importer, store, sends } = makeImporter(undefined)
    importer.scheduleAutoSync()
    check('无上次同步时间时安排一次延迟同步', timers.length === 1 && timers[0].ms === 1000)
    check('安排时不执行同步（不在 setup 中同步）', sends.length === 0 && !store.has('ncm:lastSyncAt'))
    timers[0].fn()
    await new Promise((r) => origSetTimeout(r, 30))
    check('无绑定时延迟任务直接返回，不写冷却时间', sends.length === 0 && !store.has('ncm:lastSyncAt'))
}

timers.length = 0
{
    const { importer } = makeImporter(Date.now() - 60 * 60 * 1000)
    importer.scheduleAutoSync()
    check('冷却期内不安排同步', timers.length === 0)
}

timers.length = 0
{
    const { importer } = makeImporter(Date.now() - AUTO_SYNC_COOLDOWN_MS - 1)
    const cancel = importer.scheduleAutoSync()
    check('超过冷却期安排同步', timers.length === 1)
    importer.scheduleAutoSync()
    check('重复调用仍只安排一次', timers.length === 1)
    cancel()
    check('取消函数清理定时器', cleared.length === 1)
}

timers.length = 0
{
    const bindings = [{ sourceId: '24381616', sourceName: '探针源', targetPlaylistId: 'missing', seen: [] }]
    const { importer, store, sends } = makeImporter(undefined, bindings)
    importer.scheduleAutoSync()
    check('有绑定时安排延迟任务', timers.length === 1)
    timers[0].fn()
    await new Promise((r) => origSetTimeout(r, 30))
    check('延迟任务执行同步且目标不存在时放弃',
        sends.length > 0 && sends[sends.length - 1].payload?.phase === 'error' &&
        /目标歌单不存在/.test(sends[sends.length - 1].payload?.message || ''),
        JSON.stringify(sends[sends.length - 1]?.payload))
    check('自动同步后写入冷却时间', typeof store.get('ncm:lastSyncAt') === 'number')
}

globalThis.setTimeout = origSetTimeout
globalThis.clearTimeout = origClearTimeout

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
