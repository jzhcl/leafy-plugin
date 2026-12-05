/**
 * 宿主契约命令
 * ------------------------------------------------------------------
 * 命令名写死（plugin.json 里已声明，改了宿主就不认）：
 *   search / searchSuggest / hotSearch / getSongLink / getSongLyric
 *
 * 返回结构口径：
 *   search        → { songs: LP.Plugin.Song[], total, isEnd }
 *   searchSuggest → { items: string[] }
 *   hotSearch     → { items: string[] }
 *   getSongLink   → Partial<Record<Quality, string>>
 *   getSongLyric  → { lyric, tlyric?, rlyric?, klyric? }
 */

import { resolveRequest } from '../modules/routes'
import type { RequestResult } from '../utils/request'
import { isLogin } from '../utils/credential'
import { errorText, logWarn } from './log'
import { toLPSong, type QQSongRaw } from './mapper'
import { parseLyricPlain, stripKanaLines } from './qrc'
import { getSettings } from './settings-store'

/** 接口业务码校验：CGI 用 0/200 表示成功，旧版 web 接口用 0 */
function assertOk(res: RequestResult, action: string): void {
    if (res.status !== 200) {
        throw new Error(`${action}失败：HTTP ${res.status}`)
    }
    const code = Number(res.body?.code)
    if (code !== 200 && code !== 0) {
        throw new Error(`${action}失败：${res.body?.msg || res.body?.message || `错误码 ${code}`}`)
    }
}

/**
 * 搜索歌曲。
 * 宿主调用：executePluginCommand(id, 'search', keyword, { page, pageSize })
 */
export async function search(
    keyword: string,
    options?: { page?: number; pageSize?: number }
): Promise<{ songs: LP.Plugin.Song[]; total: number; isEnd: boolean }> {
    const kw = String(keyword ?? '').trim()
    if (!kw) return { songs: [], total: 0, isEnd: true }

    const page = Math.max(Number(options?.page) || 1, 1)
    const limit = Math.max(Number(options?.pageSize) || 20, 1)

    const res = await resolveRequest(
        `/search?keywords=${encodeURIComponent(kw)}&page=${page}&limit=${limit}`
    )
    assertOk(res, '搜索')

    const rawSongs: QQSongRaw[] = Array.isArray(res.body?.songs) ? res.body.songs : []
    const songs = rawSongs
        .filter((s) => s && typeof s.mid === 'string' && s.mid.length > 0)
        .map((s) => toLPSong(s))

    const total = Number(res.body?.total) || songs.length
    // 显式给 isEnd：宿主尊重插件声明，不按「不满页」推断
    const isEnd = typeof res.body?.isEnd === 'boolean' ? res.body.isEnd : page * limit >= total

    return { songs, total, isEnd }
}

/** 搜索建议 → { items: string[] } */
export async function searchSuggest(keyword: string): Promise<{ items: string[] }> {
    const kw = String(keyword ?? '').trim()
    if (!kw) return { items: [] }
    const res = await resolveRequest(`/search/suggest?keywords=${encodeURIComponent(kw)}`)
    if (res.status !== 200) return { items: [] }
    const items = Array.isArray(res.body?.items) ? res.body.items.map(String) : []
    return { items }
}

/** 热搜榜 → { items: string[] } */
export async function hotSearch(): Promise<{ items: string[] }> {
    const res = await resolveRequest('/search/hot')
    if (res.status !== 200) return { items: [] }
    const items = Array.isArray(res.body?.items) ? res.body.items.map(String) : []
    return { items }
}

/** 合法音质档位（宿主 Quality 枚举，见 light-player/src/shared/types/plugin.d.ts） */
const QUALITIES: Quality[] = ['Standard', 'HQ', 'SQ', 'Hi-Res', 'Master']

interface SongMeta {
    mediaMid?: string
    file?: { size128?: number; size320?: number; sizeFlac?: number; sizeMaster?: number; sizeTry?: number }
    pay?: { payPlay?: number }
}

/**
 * 取播放链接契约。
 *
 * 一次请求把「这首歌真实存在的档位」全部带上，返回 音质 → URL 的映射，
 * 由宿主按用户偏好挑最近的一档（linkProviders.resolveFromPluginMap）。
 * 声明了 supportQualities 却没有对应键是合法的 —— 宿主会继续往下降级。
 */
export async function getSongLink(
    song: LP.Plugin.Song,
    options?: { quality?: Quality }
): Promise<Partial<Record<Quality, string>>> {
    const mid = typeof song?.id === 'string' ? song.id.trim() : ''
    try {
        if (!mid) throw new Error('缺少歌曲 mid，无法获取播放链接')

        const meta = song as unknown as SongMeta
        const mediaMid = meta.mediaMid || mid
        const file = meta.file || {}

        // 只请求体积 > 0 的档位：QQ 对不存在的档位返回空 purl，白多带几个 filename 没意义
        const tiers: string[] = []
        if ((file.size128 ?? 0) > 0) tiers.push('128')
        if ((file.size320 ?? 0) > 0) tiers.push('320')
        if ((file.sizeFlac ?? 0) > 0) tiers.push('flac')
        if ((file.sizeMaster ?? 0) > 0) tiers.push('master')
        if (tiers.length === 0) tiers.push('128')

        const requested: Quality =
            options?.quality && QUALITIES.includes(options.quality) ? options.quality : 'Standard'

        const base = `/song/url?mid=${encodeURIComponent(mid)}&mediaMid=${encodeURIComponent(mediaMid)}`
        const res = await resolveRequest(`${base}&tiers=${tiers.join(',')}`)
        assertOk(res, '获取播放链接')

        const urls = (res.body?.urls || {}) as Record<string, string>
        if (Object.keys(urls).length > 0) return urls as Partial<Record<Quality, string>>

        // 一档都没拿到：游客 / 非会员 / 无版权都会走到这里
        if (getSettings().allowTrial) {
            const trialRes = await resolveRequest(`${base}&tiers=try`)
            const trialUrl = trialRes.body?.urls?.Standard
            if (typeof trialUrl === 'string' && trialUrl) {
                // 试听片段按「Standard」交回：宿主只认 supportQualities 里声明过的档位
                return { Standard: trialUrl }
            }
        }

        const supported = Array.isArray(song?.supportQualities) ? song.supportQualities : []
        if (!isLogin()) {
            throw new Error(
                supported.length > 0
                    ? '该歌曲需要登录 QQ 音乐后才能播放（未登录时只有部分免费歌曲可用）'
                    : '未登录 QQ 音乐，暂无可用音源'
            )
        }
        if ((meta.pay?.payPlay ?? 0) > 0) throw new Error('该歌曲需要 QQ 音乐会员权限才能播放')
        throw new Error('该歌曲暂无可用音源（可能已下架或无版权）')
    } catch (err) {
        logWarn(
            `获取歌曲链接失败：id=${mid || '(空)'} 名称=${song?.name || '(未知)'}，${errorText(err)}`
        )
        throw err
    }
}

/**
 * 取歌词契约。
 *
 * 两次请求（口径同旧移植）：
 *   qrc=0 → 普通 LRC + 翻译 + 罗马音（这是 `lyric` 的正源）
 *   qrc=1 → QRC 加密 XML，解出来只用来产出 `klyric`（逐字）
 * 合成一次请求会二选一：qrc=1 时服务端只给 XML，没有可直接用的 LRC 文本。
 *
 * 无歌词不是错误 → 返回 `{ lyric: '' }`。
 */
export async function getSongLyric(song: LP.Plugin.Song): Promise<LP.Plugin.SongLyric> {
    const mid = typeof song?.id === 'string' ? song.id.trim() : ''
    if (!mid) throw new Error('缺少歌曲 mid，无法获取歌词')
    const encoded = encodeURIComponent(mid)

    // roma=1 必须显式带：不带的话服务端根本不返回罗马音（日语歌就只有翻译）
    const lrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=0&roma=1`)
    assertOk(lrcRes, '获取歌词')

    const result: LP.Plugin.SongLyric = { lyric: String(lrcRes.body?.lyric ?? '') }
    const trans = stripKanaLines(String(lrcRes.body?.tlyric ?? '')).trim()
    if (trans) result.tlyric = trans
    // 罗马音是 QRC XML（逐字），转成 LRC 文本再交给宿主；纯文本时原样给
    const romaRaw = String(lrcRes.body?.rlyric ?? '')
    if (romaRaw.trim()) {
        const romaParsed = parseLyricPlain(romaRaw)
        const romaText = romaParsed.lyric || romaRaw
        if (romaText.trim()) result.rlyric = romaText
    }

    const qrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=1`)
    if (qrcRes.status === 200) {
        const parsed = parseLyricPlain(String(qrcRes.body?.lyric ?? ''))
        if (parsed.klyric && parsed.klyric.length > 0) result.klyric = parsed.klyric
        // 没有普通 LRC 时用 QRC 反推（有些歌只给 XML）
        if (!result.lyric.trim() && parsed.lyric) result.lyric = parsed.lyric
    }

    return result
}

// 命令注册由 src/index.ts 的 setup(ctx) 通过 ctx.registerCommand 完成。
// 旧插件的 lp.commands.register 属于 LightPlayer SDK，迁移后不再使用。
