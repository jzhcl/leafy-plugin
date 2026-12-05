/**
 * 登录态校验 + 账号信息
 * ------------------------------------------------------------------
 * 判定顺序（实测口径 + 两个参考实现一致）：
 *   1. Cookie 里没有 uin 或没有 musickey → 直接判游客，不打接口
 *   2. `GetHomepageHeader`（主页头部）是昵称/头像/会员标识最可靠的来源 → 首选
 *   3. 昵称仍为空才补 `GetLoginUserInfo`（android），它有时只给 uin
 *
 * 为什么不全靠 `GetLoginUserInfo`：它对部分账号只返回 uin，昵称为空，
 * 界面就会退化成「QQ音乐用户 1234」——用户会认为「登录到了错误的账号」。
 * 这里返回 `source` 便于诊断到底是哪个接口给的数据。
 */

import { cookieToJson } from '../../utils/cookie'
import type { RequestResult } from '../../utils/request'
import userDetail from '../user/user_detail'

export interface AccountInfo {
    uin: string
    nickname: string
    avatarUrl: string
    vipStatus: 'vip' | 'nonVip' | 'unknown'
    vipTier?: 'svip' | 'vip'
    /** 资料实际来源，诊断用 */
    source: 'homepage' | 'userinfo' | 'fallback'
}

export default async function loginStatus(
    query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const cookieObj = cookieToJson(query.cookie)
    const cookieUin = cookieObj.uin || cookieObj.qqmusic_uin || cookieObj.musicid || cookieObj.wxuin || ''
    const hasKey = Boolean(cookieObj.qm_keyst || cookieObj.qqmusic_key || cookieObj.musickey)

    if (!cookieUin || !hasKey) {
        return { status: 200, body: { code: 200, isLogin: false, reason: !cookieUin ? 'no-uin' : 'no-key' }, cookie: [] }
    }

    // ---- 首选：主页头部 ----
    let nickname = ''
    let avatarUrl = ''
    let vipStatus: AccountInfo['vipStatus'] = 'unknown'
    let vipTier: AccountInfo['vipTier']
    let uin = cookieUin
    let source: AccountInfo['source'] = 'fallback'

    const detailRes = await userDetail({ uin: cookieUin, cookie: query.cookie }, request)
    const detail = detailRes.body?.data
    if (detail && detailRes.status === 200) {
        if (detail?.nick) {
            nickname = detail.nick
            source = 'homepage'
        }
        if (detail?.avatarUrl) avatarUrl = detail.avatarUrl
        if (detail?.vipStatus && detail.vipStatus !== 'unknown') {
            vipStatus = detail.vipStatus
            vipTier = detail.vipTier
        }
    }

    // ---- 兜底：GetLoginUserInfo ----
    if (!nickname) {
        const res = await request('music.UserInfo.userInfoServer', 'GetLoginUserInfo', {}, {
            cookie: query.cookie,
            platform: 'android',
        })
        const data = res.body || {}
        const user = data.user || data.userInfo || {}
        const apiUin = String(user.uin || user.encryptUin || '').trim()
        if (apiUin) uin = apiUin
        if (user.nick || user.nickname) {
            nickname = String(user.nick || user.nickname)
            source = 'userinfo'
        }
        if (!avatarUrl) avatarUrl = String(user.headurl || user.avatar || '')
    }

    const account: AccountInfo = {
        uin,
        nickname: nickname || `QQ音乐用户 ${uin.slice(-4)}`,
        avatarUrl,
        vipStatus,
        vipTier,
        source,
    }

    return { status: 200, body: { code: 200, isLogin: true, account }, cookie: [] }
}
