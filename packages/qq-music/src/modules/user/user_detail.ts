/**
 * 用户资料（昵称 / 头像 / 会员标识）
 * ------------------------------------------------------------------
 * `music.UnifiedHomepage.UnifiedHomepageSrv/GetHomepageHeader`（android）返回
 * 主页头部信息，昵称与头像在 `Info.BaseInfo`；会员标识挂在 `Info.Icons`
 * 的图标 URL 上（`nvip3.png` / `svip5.png` 这种）。这里只做展示用判断，
 * 不参与任何播放权限决策。
 */

import { cookieToJson } from '../../utils/cookie.ts'
import { toHttpsUrl } from '../../utils/url.ts'
import type { RequestResult } from '../../utils/request.ts'

export interface HomepageDetail {
    nick: string
    avatarUrl: string
    vipStatus: 'vip' | 'nonVip' | 'unknown'
    vipTier?: 'svip' | 'vip'
}

function parseVipFromIcons(icons: any[]): { vipStatus: 'vip' | 'nonVip'; vipTier?: 'svip' | 'vip' } {
    for (const item of icons || []) {
        if (!item) continue
        // GreyURL 非空 = 灰掉的图标（当前账号没有该特权）
        if (item.GreyURL && String(item.GreyURL).trim().length > 0) continue
        const url = String(item.srcUrl || item.IconURL || '')
        const m = /(?:^|\/)(s?vip)(\d+)\.(?:png|webp)/i.exec(url)
        if (m) {
            return { vipStatus: 'vip', vipTier: m[1].toLowerCase() === 'svip' ? 'svip' : 'vip' }
        }
    }
    return { vipStatus: 'nonVip' }
}

export default async function userDetail(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const cookieObj = cookieToJson(query.cookie)
    const uin =
        query.uin?.toString() ||
        cookieObj.uin ||
        cookieObj.qqmusic_uin ||
        cookieObj.musicid ||
        cookieObj.wxuin ||
        '0'

    const res = await request(
        'music.UnifiedHomepage.UnifiedHomepageSrv',
        'GetHomepageHeader',
        { uin, IsQueryTabDetail: 1 },
        { uin, cookie: query.cookie, platform: 'android' }
    )

    const data = res.body?.data || res.body || {}
    const info = data.Info || data.info || {}
    const base = info.BaseInfo || info.base_info || {}
    const icons = info.Icons || info.icons || []
    const vip = parseVipFromIcons(Array.isArray(icons) ? icons : [])

    const detail: HomepageDetail = {
        nick: String(base.Name || base.name || '').trim(),
        // QQ 头像大量返回 http://（混合内容会被渲染层拦），统一升级 https
        avatarUrl: toHttpsUrl(base.BigAvatar || base.Avatar || base.avatar) ?? '',
        vipStatus: vip.vipStatus,
        vipTier: vip.vipTier,
    }

    return {
        status: res.status,
        body: { code: 200, data: detail, raw: data },
        cookie: res.cookie,
    }
}
