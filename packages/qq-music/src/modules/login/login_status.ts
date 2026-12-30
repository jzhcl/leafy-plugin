
import { cookieToJson } from '../../utils/cookie.ts'
import { toHttpsUrl } from '../../utils/url.ts'
import type { RequestResult } from '../../utils/request.ts'
import userDetail from '../user/user_detail.ts'

export interface AccountInfo {
    uin: string
    nickname: string
    avatarUrl: string
    vipStatus: 'vip' | 'nonVip' | 'unknown'
    vipTier?: 'svip' | 'vip'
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
        if (!avatarUrl) avatarUrl = toHttpsUrl(user.headurl || user.avatar) ?? ''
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
