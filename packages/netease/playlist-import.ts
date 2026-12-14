/**
 * 歌单导入编排（leafy 新 ctx 版）。
 *
 * 两条入口：importSongs（视图勾选）/ importWholePlaylist（整单，后端分页拉全量）。
 * 两个判据（移植自参考）：
 *   1. 倒序写入——宿主 addSongsToPlaylist 把新歌插到最前，正序会倒。
 *   2. 逐首记失败原因——只报「失败 N 首」等于没报。
 *
 * 差异：lp.song.create / playlist.addSong → ctx.sdk.*（Result 解包），
 *       进度推送 lp.ui.send → ctx.view.send。
 */

import { fetchPlaylistTracks } from './playlist-source.ts'

const PLUGIN_ID = 'netease-cloud-music'

export interface ImportTarget {
    playlistId?: string
    name?: string
    pic?: string
}
export interface ImportSource { id?: string; name?: string }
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

/** 进度推送最小间隔（ms）：太频繁会淹没视图消息队列 */
const PROGRESS_INTERVAL_MS = 150
/** 整单导入每次拉取多少首 */
const FETCH_PAGE_SIZE = 500
const MAX_REASONS = 5

/** 导入编排器：running/cancel 是实例状态，不跨插件共享 */
export class PlaylistImporter {
    private running = false
    private cancelRequested = false
    private ctx: PluginContext

    constructor(ctx: PluginContext, _session: { getAccount(): Promise<unknown> }) {
        this.ctx = ctx
        // session 仅用于类型对齐；歌单列表由视图传入 uid，导入本身不读账号
        void _session
    }

    cancelImport(): void {
        if (!this.running) return
        this.cancelRequested = true
        this.ctx.logger.info('取消导入')
    }

    private push(progress: ImportProgress): void {
        this.ctx.view.send('ncm:importProgress', progress)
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
                    name: target.name || '网易云歌单',
                    ...(target.pic ? { pic: target.pic } : {}),
                    pluginId: PLUGIN_ID,
                })
                if (!created.success || !created.value) throw new Error('创建歌单失败')
                playlistId = created.value
            }

            this.push({ phase: 'running', stage: 'import', done: 0, total, added: 0, failed: 0, playlistId })

            // 倒序：addSongsToPlaylist 落在 position 0，倒着写顺序才对
            for (let i = total - 1; i >= 0; i--) {
                if (this.cancelRequested) {
                    const result: ImportProgress = {
                        phase: 'cancelled', stage: 'import', done, total, added, failed, playlistId,
                        message: `已取消（完成 ${done} / ${total}）`, reasons,
                    }
                    this.push(result)
                    return result
                }

                const song = list[i]
                try {
                    const created = await this.ctx.sdk.createSong({ ...song, pluginId: PLUGIN_ID })
                    if (!created.success) throw new Error(created.error)
                    const addedR = await this.ctx.sdk.addSongsToPlaylist(playlistId!, [created.value])
                    if (!addedR.success) throw new Error(addedR.error)
                    added++
                } catch (err) {
                    failed++
                    if (reasons.length < MAX_REASONS) {
                        reasons.push(`${song.name || song.pluginSongId}：${String((err as Error)?.message ?? err)}`)
                    }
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
                phase: 'done', stage: 'import', done, total, added, failed, playlistId,
                message: failed ? `成功 ${added} 首，失败 ${failed} 首${head}` : `已导入 ${added} 首`,
                reasons,
            }
            this.push(result)
            return result
        } catch (err) {
            const result: ImportProgress = {
                phase: 'error', stage: 'import', done, total, added, failed, playlistId,
                message: String((err as Error)?.message ?? err), reasons,
            }
            this.push(result)
            return result
        }
    }

    /** 入口一：视图已勾选的歌曲 */
    async importSongs(songs: leafy.Plugin.Song[], target: ImportTarget): Promise<ImportProgress> {
        if (this.running) throw new Error('已有导入任务在进行')
        const list = songs.filter((s) => s && s.pluginSongId)
        if (list.length === 0) throw new Error('没有可导入的歌曲')
        this.running = true
        this.cancelRequested = false
        try {
            this.ctx.logger.info(`导入歌曲：已选 ${list.length} 首，${await this.describeTarget(target, '网易云歌单')}`)
            return await this.runImport(list, target)
        } finally {
            this.running = false
            this.cancelRequested = false
        }
    }

    /** 入口二：整单导入（后端分页拉全量，视图不必先渲染歌曲） */
    async importWholePlaylist(id: string, name: string, coverUrl?: string): Promise<ImportProgress> {
        if (this.running) throw new Error('已有导入任务在进行')
        this.running = true
        this.cancelRequested = false
        try {
            this.push({ phase: 'running', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0 })
            const songs: leafy.Plugin.Song[] = []
            let offset = 0
            for (;;) {
                if (this.cancelRequested) {
                    const result: ImportProgress = {
                        phase: 'cancelled', stage: 'fetch', done: 0, total: songs.length,
                        added: 0, failed: 0, message: '已取消（正在拉取歌曲）',
                    }
                    this.push(result)
                    return result
                }
                const page = await fetchPlaylistTracks(id, offset, FETCH_PAGE_SIZE)
                songs.push(...page.songs)
                offset += page.songs.length
                if (page.isEnd) break
            }
            if (songs.length === 0) throw new Error('该歌单没有可导入的歌曲')
            return await this.runImport(songs, { name, pic: coverUrl })
        } catch (err) {
            const result: ImportProgress = {
                phase: 'error', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0,
                message: String((err as Error)?.message ?? err),
            }
            this.push(result)
            return result
        } finally {
            this.running = false
            this.cancelRequested = false
        }
    }
}
