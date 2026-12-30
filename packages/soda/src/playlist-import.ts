
import { fetchPlaylistTracks } from './playlist-source.ts'
import { PLUGIN_ID } from './mapper.ts'

export interface ImportTarget {
    /** 已有歌单 id（含内置 'liked'）；缺省则新建 */
    playlistId?: string
    name?: string
    pic?: string
}

export type ImportPhase = 'running' | 'done' | 'cancelled' | 'error'
export type ImportStage = 'fetch' | 'import'

export interface ImportProgress {
    phase: ImportPhase
    stage?: ImportStage
    done: number
    total: number
    added: number
    failed: number
    playlistId?: string
    message?: string
    reasons?: string[]
}

const PROGRESS_INTERVAL_MS = 150
const FETCH_PAGE_SIZE = 300
const MAX_REASONS = 5
const DEFAULT_PLAYLIST_NAME = '汽水歌单'

const errorText = (err: unknown): string => String((err as { message?: string } | null)?.message ?? err)

export class PlaylistImporter {
    private running = false
    private cancelRequested = false
    private ctx: PluginContext
    private cookie: () => string

    constructor(ctx: PluginContext, cookieProvider: () => string = () => '') {
        this.ctx = ctx
        this.cookie = cookieProvider
    }

    cancelImport(): void {
        if (!this.running) return
        this.cancelRequested = true
        this.ctx.logger.info('取消导入')
    }

    private push(progress: ImportProgress): void {
        this.ctx.view.send('soda:importProgress', progress)
    }

    private async targetNameOf(playlistId: string): Promise<string> {
        const r = await this.ctx.sdk.getAllPlaylists()
        if (!r.success) return '(未知)'
        return r.value.find((p) => p.id === playlistId)?.name || '(未知)'
    }

    private async describeTarget(target: ImportTarget, fallbackName: string): Promise<string> {
        if (!target.playlistId) return `目标歌单 ${target.name || fallbackName}（新建）`
        return `目标歌单 id=${target.playlistId} 名称=${await this.targetNameOf(target.playlistId)}`
    }

    private async runImport(songs: leafy.Plugin.Song[], target: ImportTarget): Promise<ImportProgress> {
        const list = songs.filter((s) => s && s.pluginSongId)
        if (list.length === 0) throw new Error('没有可导入的歌曲')

        const total = list.length
        let done = 0
        let added = 0
        let failed = 0
        let playlistId = target.playlistId
        let lastPush = 0
        const reasons: string[] = []

        try {
            if (!playlistId) {
                const created = await this.ctx.sdk.createPlaylist({
                    name: target.name || DEFAULT_PLAYLIST_NAME,
                    ...(target.pic ? { pic: target.pic } : {}),
                    pluginId: PLUGIN_ID,
                })
                if (!created.success) throw new Error(`创建歌单失败：${created.error}`)
                if (!created.value) throw new Error('创建歌单失败（宿主未返回歌单 id）')
                playlistId = created.value
                this.ctx.logger.debug(`新建歌单 id=${playlistId}`)
            }

            this.push({ phase: 'running', stage: 'import', done: 0, total, added: 0, failed: 0, playlistId })

            for (let i = total - 1; i >= 0; i--) {
                if (this.cancelRequested) {
                    const result: ImportProgress = {
                        phase: 'cancelled',
                        stage: 'import',
                        done,
                        total,
                        added,
                        failed,
                        playlistId,
                        message: `已取消（完成 ${done} / ${total}）`,
                        reasons,
                    }
                    this.ctx.logger.debug(`导入已取消：done=${done}/${total}`)
                    this.push(result)
                    return result
                }

                const song = list[i]
                try {
                    const created = await this.ctx.sdk.createSong({ ...song, pluginId: PLUGIN_ID })
                    if (!created.success) throw new Error(created.error)
                    const addedR = await this.ctx.sdk.addSongsToPlaylist(playlistId, [created.value])
                    if (!addedR.success) throw new Error(addedR.error)
                    added++
                } catch (err) {
                    failed++
                    if (reasons.length < MAX_REASONS) {
                        reasons.push(`${song.name || song.pluginSongId}：${errorText(err)}`)
                    }
                    this.ctx.logger.debug(`导入失败：id=${song.pluginSongId} name=${song.name} err=${errorText(err)}`)
                }

                done++
                const now = Date.now()
                if (now - lastPush >= PROGRESS_INTERVAL_MS || done === total) {
                    lastPush = now
                    this.push({ phase: 'running', stage: 'import', done, total, added, failed, playlistId })
                }
            }

            const head = reasons.length ? `；首个错误：${reasons[0]}` : ''
            const result: ImportProgress = {
                phase: 'done',
                stage: 'import',
                done,
                total,
                added,
                failed,
                playlistId,
                message: failed ? `成功 ${added} 首，失败 ${failed} 首${head}` : `已导入 ${added} 首`,
                reasons,
            }
            this.ctx.logger.debug(`导入完成：total=${total} added=${added} failed=${failed} playlistId=${playlistId}`)
            this.push(result)
            return result
        } catch (err) {
            const result: ImportProgress = {
                phase: 'error',
                stage: 'import',
                done,
                total,
                added,
                failed,
                playlistId,
                message: errorText(err),
                reasons,
            }
            this.ctx.logger.warn(`导入失败：${errorText(err)}`)
            this.push(result)
            return result
        }
    }

    async importSongs(songs: leafy.Plugin.Song[], target: ImportTarget): Promise<ImportProgress> {
        if (this.running) throw new Error('已有导入任务在进行中')
        const list = (Array.isArray(songs) ? songs : []).filter((s) => s && typeof s.pluginSongId === 'string' && s.pluginSongId)
        if (list.length === 0) throw new Error('没有可导入的歌曲')
        this.running = true
        this.cancelRequested = false
        try {
            this.ctx.logger.info(`导入歌曲：已选 ${list.length} 首，${await this.describeTarget(target, DEFAULT_PLAYLIST_NAME)}`)
            return await this.runImport(list, target)
        } finally {
            this.running = false
            this.cancelRequested = false
        }
    }

    async importWholePlaylist(id: string, name: string, coverUrl?: string): Promise<ImportProgress> {
        if (this.running) throw new Error('已有导入任务在进行中')
        this.running = true
        this.cancelRequested = false
        try {
            this.ctx.logger.info(`导入歌单：id=${id || '(未知)'} 名称=${name || '(未知)'}`)
            this.push({ phase: 'running', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0 })
            const songs: leafy.Plugin.Song[] = []
            let offset = 0
            const cookie = this.cookie()
            for (;;) {
                if (this.cancelRequested) {
                    const result: ImportProgress = {
                        phase: 'cancelled',
                        stage: 'fetch',
                        done: 0,
                        total: songs.length,
                        added: 0,
                        failed: 0,
                        message: '已取消',
                    }
                    this.push(result)
                    return result
                }
                const page = await fetchPlaylistTracks(id, offset, FETCH_PAGE_SIZE, cookie)
                songs.push(...page.songs)
                offset += page.songs.length
                if (page.songs.length === 0 || !page.hasMore) break
            }
            if (songs.length === 0) throw new Error('该歌单没有可导入的歌曲')
            return await this.runImport(songs, { name, ...(coverUrl ? { pic: coverUrl } : {}) })
        } catch (err) {
            const result: ImportProgress = {
                phase: 'error',
                stage: 'fetch',
                done: 0,
                total: 0,
                added: 0,
                failed: 0,
                message: errorText(err),
            }
            this.ctx.logger.warn(`导入失败：${errorText(err)}`)
            this.push(result)
            return result
        } finally {
            this.running = false
            this.cancelRequested = false
        }
    }
}
