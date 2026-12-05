/**
 * 请求选项归一化 + CGI comm 构造
 * ------------------------------------------------------------------
 * 与参考项目 qqmusic-api-enhanced/util/option.ts 的语义一致，只保留插件需要的部分。
 */

import { cookieToJson } from './cookie'
import { getGtk, getGuid, getStableGuid } from './crypto'
import { USER_AGENT } from './config'

export type PlatformType = 'web' | 'android' | 'desktop'

export interface RequestOptions {
    platform?: PlatformType
    /** 是否走 zzc 签名（musics.fcg）。插件目前不用，保留口子 */
    sign?: boolean
    cookie?: string | Record<string, string>
    guid?: string
    uin?: string | number
    musickey?: string
    headers?: Record<string, string>
    timeout?: number
    /** 覆盖 comm 里的任意字段（tmeLoginType 等） */
    comm?: Record<string, any>
}

export interface NormalizedOptions {
    platform: PlatformType
    sign: boolean
    cookie: Record<string, string>
    guid: string
    uin: string
    musickey: string
    headers: Record<string, string>
    timeout: number
    comm?: Record<string, any>
}

/**
 * 把 query 里的请求相关字段收敛成 NormalizedOptions。
 *
 * guid 的取值优先级：显式传入 > Cookie 里的 guid > 由账号种子派生的稳定值 > 随机。
 * 不能「每次请求随机 guid」——同一账号会被当成新设备（参考实现里已有注释说明）。
 */
export function createOption(
    query: Record<string, any> = {},
    defaultPlatform: PlatformType = 'web'
): NormalizedOptions {
    const cookie = cookieToJson(query.cookie)
    const accountSeed = cookie.uin || cookie.qqmusic_uin || cookie.musicid || cookie.wxuin || ''
    const guid =
        query.guid ||
        cookie.guid ||
        (accountSeed ? getStableGuid(`${accountSeed}:${cookie.openid ?? ''}`) : getGuid())

    const uin =
        query.uin?.toString() ||
        cookie.uin ||
        cookie.qqmusic_uin ||
        cookie.wxuin ||
        cookie.musicid ||
        '0'

    const musickey =
        query.musickey || cookie.qm_keyst || cookie.qqmusic_key || cookie.musickey || ''

    const platform: PlatformType = query.platform || defaultPlatform

    const headers: Record<string, string> = {
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent': platform === 'android' ? 'QQMusic 20090008(android 14)' : USER_AGENT,
        ...(query.headers || {}),
    }

    return {
        platform,
        sign: Boolean(query.sign),
        cookie,
        guid,
        uin: uin.replace(/\D/g, '') || '0',
        musickey,
        headers,
        timeout: query.timeout || 10_000,
        comm: query.comm,
    }
}

/** 构造 CGI 的 comm 字段（按平台区分，字段口径来自参考实现） */
export function buildComm(options: NormalizedOptions): Record<string, any> {
    const gTk = options.musickey ? getGtk(options.musickey) : 5381

    let baseComm: Record<string, any>
    if (options.platform === 'android') {
        baseComm = {
            ct: 11,
            cv: 20090008,
            v: 20090008,
            chid: '10003505',
            qq: options.uin !== '0' ? options.uin : undefined,
            authst: options.musickey || undefined,
            tmeAppID: 'qqmusic',
            guid: options.guid,
        }
    } else if (options.platform === 'desktop') {
        baseComm = {
            ct: 19,
            cv: 2201,
            guid: options.guid,
            uin: Number(options.uin) || 0,
        }
    } else {
        baseComm = {
            ct: 24,
            cv: 4747474,
            platform: 'yqq.json',
            chid: '0',
            uin: Number(options.uin) || 0,
            g_tk: gTk,
            g_tk_new_20200303: gTk,
            format: 'json',
            inCharset: 'utf-8',
            outCharset: 'utf-8',
            notice: 0,
            need_new_code: 1,
        }
    }

    if (options.comm) {
        for (const [k, v] of Object.entries(options.comm)) {
            if (v === undefined || v === null) delete baseComm[k]
            else baseComm[k] = v
        }
    }

    return baseComm
}
