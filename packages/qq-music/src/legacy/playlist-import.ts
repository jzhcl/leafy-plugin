/**
 * 歌单导入：把 QQ 音乐歌单写进宿主库
 * ------------------------------------------------------------------
 * 两条判据（都是从踩过的坑里总结的）：
 *   1. **倒序写入**：`lp.playlist.addSong` 把新歌插到最前，正序循环写进去歌单是反的。
 *   2. 单首失败不中断整批：封面下载、落库都可能单独出错，只报「失败 N 首」等于没报，
 *      要保留前几条原因。
 */

import { PLUGIN_ID, SETTINGS_VIEW_ID } from './constants'
import { errorText, logDebug, logInfo, logWarn } from './log'

export interface ImportTarget {
    /** 已有歌单 id（含内置 'liked'）；缺省则新建 */
    playlistId?: string
    name?: string
    pic?: string
}

/** 来源歌单（视图带上，用于日志） */
export interface ImportSource {
    id?: string
    name?: string
    /** 来源歌单的歌曲总数（整单导入时直接取列表里的值） */
    trackCount?: number
}

export interface ImportOptions {
    source?: ImportSource
    /** true = 整单导入（列表上点「导入」）；false = 钻取后勾选导入 */
    whole?: boolean
}

export type ImportPhase = 'running' | 'done' | 'cancelled' | 'error'

export interface ImportProgress {
    phase: ImportPhase
    done: number
    total: number
    added: number
    failed: number
    playlistId?: string
    message?: string
    reasons?: string[]
}

const PROGRESS_INTERVAL_MS = 150
const MAX_REASONS = 5

let running = false
let cancelRequested = false

function push(progress: ImportProgress): void {
    lp.ui.send(SETTINGS_VIEW_ID, 'qq:importProgress', progress)
}

export function cancelImport(): void {
    if (!running) return
    cancelRequested = true
    logInfo('取消导入')
}

/** 目标歌单名称：只给了 id 时向宿主反查 */
async function targetNameOf(playlistId: string): Promise<string> {
    try {
        const list = await lp.playlist.getAll()
        return list.find((p) => p.id === playlistId)?.name || '(未知)'
    } catch {
        return '(未知)'
    }
}

async function describeTarget(target: ImportTarget): Promise<string> {
    if (!target.playlistId) return `目标歌单 ${target.name || 'QQ音乐歌单'}（新建）`
    return `目标歌单 id=${target.playlistId} 名称=${await targetNameOf(target.playlistId)}`
}

/**
 * 导入一批歌曲。
 * @param songs 已规范化的插件歌曲（LP.Plugin.Song）
 */
export async function importSongs(
    songs: LP.Plugin.Song[],
    target: ImportTarget,
    options: ImportOptions = {}
): Promise<ImportProgress> {
    if (running) throw new Error('已有导入任务在进行中')

    const list = (Array.isArray(songs) ? songs : []).filter((s) => s && typeof s.id === 'string' && s.id)
    if (list.length === 0) throw new Error('没有可导入的歌曲')

    running = true
    cancelRequested = false

    const total = list.length
    let done = 0
    let added = 0
    let failed = 0
    let playlistId = target.playlistId
    let lastPush = 0
    const reasons: string[] = []

    try {
        const { source, whole } = options
        if (whole) {
            const count = source?.trackCount ?? total
            logInfo(
                `导入歌单：id=${source?.id || '(未知)'} 名称=${source?.name || '(未知)'}，共 ${count > 0 ? `${count} 首` : '未知数量'}`
            )
        } else {
            const sourceText =
                source && (source.id || source.name)
                    ? `来源歌单 id=${source.id || '(未知)'} 名称=${source.name || '(未知)'}，`
                    : ''
            logInfo(`导入歌曲：${sourceText}已选 ${total} 首，${await describeTarget(target)}`)
        }

        if (!playlistId) {
            const created = await lp.playlist.create({
                name: target.name || 'QQ音乐歌单',
                pic: target.pic,
                pluginId: PLUGIN_ID,
            })
            if (!created) throw new Error('创建歌单失败（宿主未返回歌单 id）')
            playlistId = created
            logDebug(`新建歌单 id=${playlistId}`)
        }

        push({ phase: 'running', done: 0, total, added: 0, failed: 0, playlistId })

        // 倒序写入，保证最终顺序与源歌单一致
        for (let i = total - 1; i >= 0; i--) {
            if (cancelRequested) {
                const result: ImportProgress = {
                    phase: 'cancelled',
                    done,
                    total,
                    added,
                    failed,
                    playlistId,
                    message: `已取消（完成 ${done} / ${total}）`,
                    reasons,
                }
                logDebug(`导入已取消：done=${done}/${total}`)
                push(result)
                return result
            }

            const song = list[i]
            try {
                const songId = await lp.song.create({ ...song, pluginId: PLUGIN_ID } as LP.Plugin.Song)
                if (!songId) {
                    failed++
                    if (reasons.length < MAX_REASONS) reasons.push(`${song.name || song.id}：宿主未返回歌曲 id`)
                    logDebug(`导入失败（无 id）：id=${song.id} name=${song.name}`)
                } else {
                    await lp.playlist.addSong(playlistId, songId)
                    added++
                }
            } catch (err) {
                failed++
                if (reasons.length < MAX_REASONS) reasons.push(`${song.name || song.id}：${errorText(err)}`)
                logDebug(`导入失败：id=${song.id} name=${song.name} err=${errorText(err)}`)
            }

            done++
            const now = Date.now()
            if (now - lastPush >= PROGRESS_INTERVAL_MS || done === total) {
                lastPush = now
                push({ phase: 'running', done, total, added, failed, playlistId })
            }
        }

        const head = reasons.length > 0 ? `；首个错误：${reasons[0]}` : ''
        const result: ImportProgress = {
            phase: 'done',
            done,
            total,
            added,
            failed,
            playlistId,
            message: failed > 0 ? `成功 ${added} 首，失败 ${failed} 首${head}` : `已导入 ${added} 首`,
            reasons,
        }
        logDebug(`导入完成：total=${total} added=${added} failed=${failed} playlistId=${playlistId}`)
        push(result)
        return result
    } catch (err) {
        const result: ImportProgress = {
            phase: 'error',
            done,
            total,
            added,
            failed,
            playlistId,
            message: errorText(err),
            reasons,
        }
        logWarn(`导入失败：${errorText(err)}`)
        push(result)
        return result
    } finally {
        running = false
        cancelRequested = false
    }
}
