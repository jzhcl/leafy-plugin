/**
 * QQ 原始数据 → 宿主契约（LP.Plugin.Song）
 * ------------------------------------------------------------------
 * 关键约束（宿主侧口径，见 light-player/src/shared/types/plugin.d.ts:162-190）：
 *   - `id` 必须是**字符串**，且是插件内稳定的原始 id（QQ 用 song mid）
 *   - `duration` 是**秒**（QQ 的 interval 就是秒，不用换算）
 *   - `supportQualities` 决定宿主会不会向你请求某个档位；声明了但给不出链接会导致降级
 *   - 宿主的 `song.meta` 就是这里返回对象的完整快照，取链接时只能靠它
 *     ⇒ mid / media_mid / 各档位体积 / pay 信息必须都塞进来
 *
 * 音质档位来自 Python 参考项目（qqmusic_api/modules/song.py:40-90）：
 *   Standard=M500(128k mp3)  HQ=M800(320k mp3)  SQ=F000(flac)
 *   Master=AI00(母带 flac)   Hi-Res 在 QQ 侧没有独立文件前缀（size_hires 实测恒为 0）→ 不声明
 */

import { PLUGIN_ID } from './constants'

export interface QQFileInfo {
    media_mid?: string
    size_128mp3?: number
    size_320mp3?: number
    size_flac?: number
    size_hires?: number
    size_try?: number
    /** size_new[0]=臻品母带, [1]=臻品音质, [5]=SQ OGG … */
    size_new?: number[]
}

export interface QQPayInfo {
    pay_play?: number
    pay_down?: number
    pay_month?: number
    price_track?: number
}

export interface QQSongRaw {
    id?: number | string
    mid?: string
    name?: string
    title?: string
    interval?: number
    singer?: { id?: number | string; mid?: string; name?: string }[]
    album?: { id?: number | string; mid?: string; name?: string }
    file?: QQFileInfo
    pay?: QQPayInfo
    songtype?: number
    [key: string]: unknown
}

/** QQ 封面地址模板（web 端同款，T002 = 专辑图） */
function coverUrl(albumMid: string | undefined, size = 300): string {
    if (!albumMid) return ''
    return `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${albumMid}.jpg`
}

function qualityList(file: QQFileInfo | undefined): LP.Plugin.Song['supportQualities'] {
    const list: LP.Plugin.Song['supportQualities'] = []
    if (!file) return list
    if ((file.size_128mp3 ?? 0) > 0) list.push({ type: 'Standard', size: file.size_128mp3 })
    if ((file.size_320mp3 ?? 0) > 0) list.push({ type: 'HQ', size: file.size_320mp3 })
    if ((file.size_flac ?? 0) > 0) list.push({ type: 'SQ', size: file.size_flac })
    // size_new[0] = 臻品母带（AI00 flac，非加密格式，VIP 账号可取到直链）
    if ((file.size_new?.[0] ?? 0) > 0) list.push({ type: 'Master', size: file.size_new?.[0] })
    return list
}

export function toLPSong(raw: QQSongRaw, pluginId: string = PLUGIN_ID): LP.Plugin.Song {
    const mid = String(raw.mid ?? '')
    const albumMid = raw.album?.mid
    const file = raw.file

    return {
        id: mid,
        name: String(raw.name || raw.title || ''),
        album: {
            id: String(raw.album?.mid || raw.album?.id || ''),
            name: String(raw.album?.name || ''),
        },
        singer: (raw.singer || []).map((s) => ({
            id: String(s?.mid || s?.id || ''),
            name: String(s?.name || ''),
        })),
        duration: Number(raw.interval) || 0,
        pic: coverUrl(albumMid),
        supportQualities: qualityList(file),
        pluginId,

        // ---- 以下只给插件自己用（宿主会原样放进 song.meta 回传） ----
        /** 媒体 mid：取直链的 filename 用它，和歌曲 mid 不一定相同 */
        mediaMid: String(file?.media_mid || mid),
        albumMid: String(albumMid || ''),
        songType: Number(raw.songtype) || 0,
        file: {
            size128: file?.size_128mp3 ?? 0,
            size320: file?.size_320mp3 ?? 0,
            sizeFlac: file?.size_flac ?? 0,
            sizeMaster: file?.size_new?.[0] ?? 0,
            sizeTry: file?.size_try ?? 0,
        },
        pay: {
            payPlay: raw.pay?.pay_play ?? 0,
            payDown: raw.pay?.pay_down ?? 0,
            payMonth: raw.pay?.pay_month ?? 0,
        },
    } as LP.Plugin.Song
}
