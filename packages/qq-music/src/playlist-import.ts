import { fetchPlaylistTracks } from './playlist-source.ts'
import { PLUGIN_ID } from './mapper.ts'

const HISTORY_KEY = 'qq:importHistory'
const BINDINGS_KEY = 'qq:syncBindings'
const LAST_SYNC_KEY = 'qq:lastSyncAt'
const HISTORY_LIMIT = 30
const MAX_FAILED_SONGS = 500
const PROGRESS_INTERVAL_MS = 150
const SDK_CHUNK = 500
const MAX_REASONS = 5
const FETCH_PAGE_SIZE = 300
export const AUTO_SYNC_COOLDOWN_MS = 3 * 60 * 60 * 1000
const AUTO_SYNC_DELAY_MS = 1000

export interface ImportTarget {
    playlistId?: string
    name?: string
    pic?: string
    description?: string
    pluginPlaylistId?: string
    meta?: Record<string, unknown>
}
export interface ImportPlaylistInfo {
    id: string
    name: string
    coverUrl?: string
    description?: string
    creator?: string
    tags?: string[]
    trackCount?: number
}
export interface ImportSource { id?: string; name?: string }
export type ImportPhase = 'running' | 'done' | 'cancelled' | 'error'
export type ImportStage = 'fetch' | 'import'
export type ImportMode = 'import' | 'sync' | 'retry'
export interface ImportProgress {
    phase: ImportPhase
    mode?: ImportMode
    stage?: ImportStage
    done: number
    total: number
    added: number
    failed: number
    skipped?: number
    playlistId?: string
    playlistName?: string
    historyId?: string
    message?: string
    reasons?: string[]
}
export interface ImportHistoryEntry {
    id: string
    at: number
    sourceId?: string
    sourceName: string
    sources?: ImportSource[]
    targetId: string
    targetName?: string
    total: number
    added: number
    failed: number
    skipped: number
    failedIds: string[]
    failedSongs?: leafy.Plugin.Song[]
    reasons: string[]
    mode: ImportMode
}
export interface SyncBinding {
    sourceId: string
    sourceName: string
    targetPlaylistId: string
    targetName?: string
    lastSyncAt?: number
    seen: string[]
    lastResult?: { at: number; added: number; failed: number; skipped: number }
}
export type PublicBinding = Omit<SyncBinding, 'seen'> & { seenCount: number }

interface RunOptions {
    mode: ImportMode
    sourceId?: string
    sourceName?: string
    sources?: ImportSource[]
    existingIds?: Set<string>
    onSongSuccess?: (song: leafy.Plugin.Song) => void
    onFinish?: (result: ImportProgress) => void
}

const errorText = (err: unknown): string => String((err as { message?: string })?.message ?? err)

export class PlaylistImporter {
    private running = false
    private cancelRequested = false
    private ctx: PluginContext
    private historySeq = 0
    private autoSyncTimer: ReturnType<typeof setTimeout> | null = null

    constructor(ctx: PluginContext) {
        this.ctx = ctx
    }

    /** 插件激活时安排一次延迟自动同步；冷却期内整个运行期不再安排。 */
    scheduleAutoSync(): () => void {
        if (this.autoSyncTimer) return () => {}
        const last = this.lastGlobalSyncAt()
        if (last != null && Date.now() - last < AUTO_SYNC_COOLDOWN_MS) {
            this.ctx.logger.debug(`自动同步处于 ${AUTO_SYNC_COOLDOWN_MS / 3600000} 小时冷却期，本次不安排`)
            return () => {}
        }
        this.ctx.logger.info(`已安排自动同步（${AUTO_SYNC_DELAY_MS}ms 后执行）`)
        const timer = setTimeout(() => {
            this.autoSyncTimer = null
            void this.autoSync().catch((err) => this.ctx.logger.warn('自动同步失败', err))
        }, AUTO_SYNC_DELAY_MS)
        this.autoSyncTimer = timer
        return () => {
            clearTimeout(timer)
            if (this.autoSyncTimer === timer) {
                this.autoSyncTimer = null
                this.ctx.logger.debug('自动同步定时器已取消')
            }
        }
    }

    private async autoSync(): Promise<void> {
        if (!this.readBindings().length) {
            this.ctx.logger.debug('自动同步：无同步绑定，跳过')
            return
        }
        try {
            await this.syncAll()
            this.ctx.logger.info('自动同步完成')
        } finally {
            this.touchGlobalSyncAt()
        }
    }

    cancelImport(): void {
        if (!this.running) return
        this.cancelRequested = true
        this.ctx.logger.info('取消导入')
    }

    private push(progress: ImportProgress): void {
        this.ctx.view.send('qq:importProgress', progress)
    }

    private readHistory(): ImportHistoryEntry[] {
        try {
            const list = this.ctx.storage.get<ImportHistoryEntry[]>(HISTORY_KEY)
            return Array.isArray(list) ? list : []
        } catch {
            return []
        }
    }

    private saveHistory(list: ImportHistoryEntry[]): void {
        try {
            this.ctx.storage.set(HISTORY_KEY, list.slice(0, HISTORY_LIMIT))
        } catch (err) {
            this.ctx.logger.warn('保存导入历史失败', err)
        }
    }

    private addHistory(entry: Omit<ImportHistoryEntry, 'id' | 'at'>): string {
        const id = `${Date.now()}-${++this.historySeq}`
        const list = [{ ...entry, id, at: Date.now() }, ...this.readHistory()]
        this.saveHistory(list)
        return id
    }

    private lastGlobalSyncAt(): number | undefined {
        const v = this.ctx.storage.get<number>(LAST_SYNC_KEY)
        return typeof v === 'number' && Number.isFinite(v) ? v : undefined
    }

    private touchGlobalSyncAt(): void {
        try {
            this.ctx.storage.set(LAST_SYNC_KEY, Date.now())
        } catch (err) {
            this.ctx.logger.warn('保存同步时间失败', err)
        }
    }

    getHistory(): ImportHistoryEntry[] {
        return this.readHistory()
    }

    clearHistory(): void {
        this.saveHistory([])
        this.ctx.logger.info('导入记录已清除')
    }

    private readBindings(): SyncBinding[] {
        try {
            const list = this.ctx.storage.get<SyncBinding[]>(BINDINGS_KEY)
            return Array.isArray(list) ? list : []
        } catch {
            return []
        }
    }

    private saveBindings(list: SyncBinding[]): void {
        try {
            this.ctx.storage.set(BINDINGS_KEY, list)
        } catch (err) {
            this.ctx.logger.warn('保存同步绑定失败', err)
        }
    }

    getBindings(): PublicBinding[] {
        return this.readBindings().map((b) => {
            const { seen, ...rest } = b
            return { ...rest, seenCount: seen.length }
        })
    }

    bindSync(sourceId: string, sourceName: string, targetPlaylistId: string, targetName?: string): PublicBinding[] {
        if (!sourceId || !targetPlaylistId) throw new Error('同步绑定缺少歌单 ID')
        const list = this.readBindings()
        const existing = list.find((b) => b.sourceId === sourceId)
        if (existing) {
            if (existing.targetPlaylistId !== targetPlaylistId) {
                existing.targetPlaylistId = targetPlaylistId
                existing.targetName = targetName
                existing.seen = []
                existing.lastSyncAt = undefined
                existing.lastResult = undefined
            }
            existing.sourceName = sourceName || existing.sourceName
        } else {
            list.push({ sourceId, sourceName, targetPlaylistId, targetName, seen: [] })
        }
        this.saveBindings(list)
        this.ctx.logger.info(`已绑定同步关系：${sourceName || sourceId} → ${targetName || targetPlaylistId}`)
        return this.getBindings()
    }

    unbindSync(sourceId: string): PublicBinding[] {
        this.saveBindings(this.readBindings().filter((b) => b.sourceId !== sourceId))
        this.ctx.logger.info(`已解除同步绑定：${sourceId}`)
        return this.getBindings()
    }

    private async targetNameOf(playlistId: string): Promise<string> {
        const r = await this.ctx.sdk.getAllPlaylists()
        if (!r.success) return '(未知)'
        return r.value.find((p) => p.id === playlistId)?.name || '(未知)'
    }

    private async describeTarget(target: ImportTarget, fallbackName: string): Promise<string> {
        if (!target.playlistId) return `目标歌单 ${target.name || fallbackName}（新建）`
        return `目标歌单 ${await this.targetNameOf(target.playlistId)}`
    }

    private async runTask(task: () => Promise<void>): Promise<boolean> {
        if (this.running) return false
        this.running = true
        this.cancelRequested = false
        try {
            await task()
            return true
        } finally {
            this.running = false
            this.cancelRequested = false
        }
    }

    private async fetchAllTracks(id: string): Promise<leafy.Plugin.Song[]> {
        const songs: leafy.Plugin.Song[] = []
        let offset = 0
        for (;;) {
            if (this.cancelRequested) throw new Error('__cancelled__')
            const page = await fetchPlaylistTracks(id, offset, FETCH_PAGE_SIZE)
            songs.push(...page.songs)
            offset += page.songs.length
            if (page.songs.length === 0 || !page.hasMore) break
        }
        return songs
    }

    /** 按 (pluginId, pluginSongId) 分批查 songs 表，返回已入库的宿主歌曲 id。 */
    private async hostSongIds(pluginSongIds: string[]): Promise<Map<string, string>> {
        const found = new Map<string, string>()
        for (let i = 0; i < pluginSongIds.length; i += SDK_CHUNK) {
            const chunk = pluginSongIds.slice(i, i + SDK_CHUNK)
            const r = await this.ctx.sdk.getSongIds(PLUGIN_ID, chunk)
            if (!r.success) throw new Error(r.error)
            chunk.forEach((id, idx) => {
                const hit = r.value[idx]
                if (hit) found.set(String(id), hit)
            })
        }
        return found
    }

    /** 读目标歌单存量歌曲的源站标识用于去重；读不到时退回空集（同步路径单独判失败）。 */
    private async targetSongIds(playlistId: string): Promise<Set<string>> {
        const r = await this.ctx.sdk.getPlaylistSongs(playlistId)
        if (!r.success) return new Set()
        return new Set(r.value.map((s) => String(s.pluginSongId)).filter(Boolean))
    }

    private async runImport(
        songs: leafy.Plugin.Song[],
        target: ImportTarget,
        opts: RunOptions,
    ): Promise<ImportProgress> {
        const unique = new Map<string, leafy.Plugin.Song>()
        let dupSkipped = 0
        for (const s of songs) {
            if (!s || !s.pluginSongId) continue
            const key = String(s.pluginSongId)
            if (unique.has(key)) { dupSkipped++; continue }
            unique.set(key, s)
        }
        const deduped = [...unique.values()]
        if (deduped.length === 0) throw new Error('没有可导入的歌曲')

        let playlistId = target.playlistId
        let playlistName = target.playlistId ? await this.targetNameOf(target.playlistId) : (target.name || 'QQ音乐歌单')
        const existing = playlistId
            ? (opts.existingIds ?? await this.targetSongIds(playlistId))
            : new Set<string>()
        const candidates = deduped.filter((s) => !existing.has(String(s.pluginSongId)))
        const skipped = dupSkipped + (deduped.length - candidates.length)
        const total = deduped.length
        this.ctx.logger.debug(`导入去重：输入 ${songs.length} 首，重复 ${dupSkipped} 首，目标存量跳过 ${deduped.length - candidates.length} 首`)
        let done = skipped
        let added = 0
        let failed = 0
        let lastPush = 0
        const reasons: string[] = []
        const failedIds: string[] = []
        const failedSongs: leafy.Plugin.Song[] = []
        const mode = opts.mode
        const base = { mode, playlistId, playlistName, skipped }

        const finish = (result: ImportProgress): ImportProgress => {
            const line = `${mode} 结束(${result.phase})：新增 ${result.added}，跳过 ${result.skipped}，失败 ${result.failed}，目标 ${playlistName}`
            if (result.phase === 'error') this.ctx.logger.warn(line)
            else this.ctx.logger.info(line)
            opts.onFinish?.(result)
            this.push(result)
            return result
        }
        const recordHistory = (): string => this.addHistory({
            sourceId: opts.sourceId,
            sourceName: opts.sourceName || '手动选择歌曲',
            sources: opts.sources,
            targetId: playlistId || '',
            targetName: playlistName,
            total, added, failed, skipped, failedIds, failedSongs, reasons, mode,
        })

        try {
            if (!playlistId && candidates.length) {
                const created = await this.ctx.sdk.createPlaylist({
                    name: target.name || 'QQ音乐歌单',
                    ...(target.pic ? { pic: target.pic } : {}),
                    ...(target.description ? { description: target.description } : {}),
                    ...(target.pluginPlaylistId ? { pluginPlaylistId: target.pluginPlaylistId } : {}),
                    ...(target.meta && Object.keys(target.meta).length ? { meta: target.meta } : {}),
                    pluginId: PLUGIN_ID,
                })
                if (!created.success || !created.value) throw new Error('创建歌单失败')
                playlistId = created.value
                base.playlistId = playlistId
                this.ctx.logger.info(`已创建目标歌单：${playlistName} (${playlistId})`)
            }

            if (!candidates.length) {
                const historyId = recordHistory()
                return finish({
                    ...base, phase: 'done', stage: 'import', done: total, total,
                    added: 0, failed: 0, skipped, historyId, message: `已跳过 ${skipped} 首`,
                })
            }

            this.push({ ...base, phase: 'running', stage: 'import', done, total, added: 0, failed: 0 })
            const known = await this.hostSongIds(candidates.map((s) => String(s.pluginSongId)))
            const resolved: { song: leafy.Plugin.Song; songId: string }[] = []

            // 宿主按传入数组正序把新歌插到歌单首部，因此这里必须保持源歌单顺序
            for (const song of candidates) {
                if (this.cancelRequested) {
                    const historyId = recordHistory()
                    return finish({
                        ...base, phase: 'cancelled', stage: 'import', done, total,
                        added, failed, skipped, historyId, message: `已取消（完成 ${done} / ${total}）`, reasons,
                    })
                }
                const key = String(song.pluginSongId)
                try {
                    let songId = known.get(key)
                    if (!songId) {
                        const created = await this.ctx.sdk.createSong({ ...song, pluginId: PLUGIN_ID })
                        if (!created.success) throw new Error(created.error || '创建歌曲失败')
                        if (!created.value) throw new Error('创建歌曲失败')
                        songId = created.value
                    }
                    resolved.push({ song, songId })
                } catch (err) {
                    failed++
                    failedIds.push(key)
                    if (failedSongs.length < MAX_FAILED_SONGS) failedSongs.push(song)
                    if (reasons.length < MAX_REASONS) {
                        reasons.push(`${song.name || key}：${errorText(err)}`)
                    }
                }
                done++
                const now = Date.now()
                if (now - lastPush >= PROGRESS_INTERVAL_MS || done === total) {
                    lastPush = now
                    this.push({ ...base, phase: 'running', stage: 'import', done, total, added, failed })
                }
            }

            let written = 0
            let writeError = ''
            for (let i = 0; i < resolved.length && !this.cancelRequested; i += SDK_CHUNK) {
                const chunk = resolved.slice(i, i + SDK_CHUNK)
                try {
                    const addedR = await this.ctx.sdk.addSongsToPlaylist(
                        playlistId!, chunk.map((x) => x.songId),
                    )
                    if (!addedR.success) throw new Error(addedR.error)
                    added += chunk.length
                    written += chunk.length
                    chunk.forEach((x) => opts.onSongSuccess?.(x.song))
                } catch (err) {
                    writeError = errorText(err)
                    break
                }
            }
            for (const item of resolved.slice(written)) {
                failed++
                failedIds.push(String(item.song.pluginSongId))
                if (failedSongs.length < MAX_FAILED_SONGS) failedSongs.push(item.song)
                if (reasons.length < MAX_REASONS) {
                    reasons.push(`${item.song.name || item.song.pluginSongId}：${writeError || '已取消'}`)
                }
            }

            const cancelled = this.cancelRequested
            const phase: ImportPhase = cancelled ? 'cancelled' : 'done'
            const head = reasons.length ? `；首个错误：${reasons[0]}` : ''
            const message = cancelled
                ? `已取消（完成 ${done} / ${total}）`
                : failed ? `成功 ${added} 首，跳过 ${skipped} 首，失败 ${failed} 首${head}`
                    : `已导入 ${added} 首，跳过 ${skipped} 首`
            const historyId = recordHistory()
            return finish({
                ...base, phase, stage: 'import', done: total, total, added, failed,
                skipped, historyId, message, reasons,
            })
        } catch (err) {
            const message = errorText(err)
            return finish({
                ...base, phase: 'error', stage: 'import', done, total, added, failed, skipped,
                message, reasons,
            })
        }
    }

    async importSongs(
        songs: leafy.Plugin.Song[],
        target: ImportTarget,
        sources?: ImportSource[],
    ): Promise<void> {
        await this.runTask(async () => {
            const list = songs.filter((s) => s && s.pluginSongId)
            if (list.length === 0) throw new Error('没有可导入的歌曲')
            const from = sources ?? []
            const sourceName = from.length > 1
                ? `${from[0].name || '未知来源'} 等 ${from.length} 个来源`
                : (from[0]?.name || '手动选择歌曲')
            this.ctx.logger.info(`导入歌曲：已选 ${list.length} 首，${await this.describeTarget(target, 'QQ音乐歌单')}`)
            await this.runImport(list, target, {
                mode: 'import',
                sourceId: from[0]?.id,
                sourceName,
                sources: from,
            })
        })
    }

    /** 整单导入恒以源歌单信息新建歌单，不接受目标歌单参数。 */
    async importWholePlaylist(info: ImportPlaylistInfo): Promise<void> {
        await this.runTask(async () => {
            try {
                const id = info.id, name = info.name || 'QQ音乐歌单'
                this.ctx.logger.info(`整单导入开始：${name} (${id})`)
                this.push({ phase: 'running', mode: 'import', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0, skipped: 0 })
                const songs = await this.fetchAllTracks(id)
                if (songs.length === 0) throw new Error('该歌单没有可导入的歌曲')
                this.ctx.logger.info(`整单导入：已拉取 ${songs.length} 首曲目`)
                const meta: Record<string, unknown> = {}
                if (info.creator) meta.creator = info.creator
                if (info.tags?.length) meta.tags = info.tags
                if (info.trackCount) meta.trackCount = info.trackCount
                await this.runImport(songs, {
                    name,
                    ...(info.coverUrl ? { pic: info.coverUrl } : {}),
                    ...(info.description ? { description: info.description } : {}),
                    pluginPlaylistId: id,
                    ...(Object.keys(meta).length ? { meta } : {}),
                }, {
                    mode: 'import', sourceId: id, sourceName: name,
                    sources: [{ id, name }],
                })
            } catch (err) {
                const cancelled = errorText(err) === '__cancelled__'
                const msg = cancelled ? '已取消（正在拉取歌曲）' : errorText(err)
                if (cancelled) this.ctx.logger.info(`整单导入${msg}`)
                else this.ctx.logger.warn(`整单导入失败：${msg}`)
                this.push({
                    phase: cancelled ? 'cancelled' : 'error',
                    mode: 'import', stage: 'fetch', done: 0, total: 0,
                    added: 0, failed: 0, skipped: 0, message: msg,
                })
            }
        })
    }

    async importRetry(historyId: string): Promise<void> {
        await this.runTask(async () => {
            try {
                const entry = this.readHistory().find((h) => h.id === historyId)
                if (!entry) throw new Error('未找到该导入记录')
                let songs: leafy.Plugin.Song[] = Array.isArray(entry.failedSongs)
                    ? entry.failedSongs.filter((s) => s && s.pluginSongId)
                    : []
                if (!songs.length && entry.sourceId) {
                    const wanted = new Set(entry.failedIds)
                    const all = await this.fetchAllTracks(entry.sourceId)
                    songs = all.filter((s) => wanted.has(String(s.pluginSongId)))
                }
                if (!songs.length) throw new Error('该记录没有可重试的歌曲')
                this.ctx.logger.info(`重试导入：${songs.length} 首 → ${entry.targetName || entry.targetId}`)
                await this.runImport(songs, { playlistId: entry.targetId }, {
                    mode: 'retry', sourceId: entry.sourceId, sourceName: entry.sourceName,
                    sources: entry.sources,
                })
            } catch (err) {
                const msg = errorText(err)
                this.ctx.logger.warn(`重试导入失败：${msg}`)
                this.push({ phase: 'error', mode: 'retry', done: 0, total: 0, added: 0, failed: 0, skipped: 0, message: msg })
            }
        })
    }

    async syncBinding(sourceId: string): Promise<void> {
        await this.runTask(async () => {
            try {
                const bindings = this.readBindings()
                const binding = bindings.find((b) => b.sourceId === sourceId)
                if (!binding) throw new Error('未找到同步绑定')
                this.ctx.logger.info(`同步开始：${binding.sourceName || sourceId} → ${binding.targetName || binding.targetPlaylistId}`)
                const base = { mode: 'sync' as const, playlistId: binding.targetPlaylistId, playlistName: binding.targetName }
                this.push({ ...base, phase: 'running', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0, skipped: 0 })

                const targetSongs = await this.ctx.sdk.getPlaylistSongs(binding.targetPlaylistId)
                if (!targetSongs.success) {
                    this.ctx.logger.warn(`目标歌单不存在，已放弃同步：${binding.targetPlaylistId}`)
                    throw new Error('目标歌单不存在，已放弃同步')
                }
                const existing = new Set(targetSongs.value.map((s) => String(s.pluginSongId)).filter(Boolean))
                const all = await this.fetchAllTracks(sourceId)
                const fresh = all.filter((s) => s && s.pluginSongId && !existing.has(String(s.pluginSongId)))
                const seen = new Set([...binding.seen, ...existing])

                if (!fresh.length) {
                    binding.seen = [...seen]
                    binding.lastSyncAt = Date.now()
                    binding.lastResult = { at: Date.now(), added: 0, failed: 0, skipped: all.length }
                    this.touchGlobalSyncAt()
                    this.saveBindings(bindings)
                    this.ctx.logger.info(`同步完成：无新歌，跳过 ${all.length} 首`)
                    this.push({
                        ...base, phase: 'done', stage: 'import', done: all.length, total: all.length,
                        added: 0, failed: 0, skipped: all.length,
                        message: `目标歌单已包含全部歌曲，跳过 ${all.length} 首`,
                    })
                    return
                }

                await this.runImport(all, { playlistId: binding.targetPlaylistId }, {
                    mode: 'sync',
                    sourceId,
                    sourceName: binding.sourceName,
                    sources: [{ id: sourceId, name: binding.sourceName }],
                    existingIds: existing,
                    onSongSuccess: (s) => seen.add(String(s.pluginSongId)),
                    onFinish: (result) => {
                        binding.seen = [...seen]
                        binding.lastSyncAt = Date.now()
                        if (result.phase === 'done' || result.phase === 'cancelled') {
                            binding.lastResult = {
                                at: Date.now(), added: result.added,
                                failed: result.failed, skipped: result.skipped || 0,
                            }
                        }
                        this.touchGlobalSyncAt()
                        this.saveBindings(bindings)
                    },
                })
            } catch (err) {
                const cancelled = errorText(err) === '__cancelled__'
                const msg = cancelled ? '已取消（正在拉取歌曲）' : errorText(err)
                this.ctx.logger.warn(`同步失败(${sourceId})：${msg}`)
                this.push({ phase: 'error', mode: 'sync', done: 0, total: 0, added: 0, failed: 0, skipped: 0, message: msg })
            }
        })
    }

    async syncAll(): Promise<void> {
        const bindings = this.readBindings()
        if (!bindings.length) throw new Error('还没有同步绑定')
        this.ctx.logger.info(`开始同步全部 ${bindings.length} 个绑定`)
        for (const b of bindings) {
            await this.syncBinding(b.sourceId)
        }
    }
}
