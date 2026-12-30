
import { credentialFromPayload, getCredential, type Credential } from '../../utils/credential.ts'
import type { RequestResult } from '../../utils/request.ts'

interface Attempt {
    name: string
    run: () => Promise<RequestResult>
}

function log(message: string): void {
    try {
        console.debug(`[qq:session] ${message}`)
    } catch {
    }
}

export default async function loginRefresh(
    _query: Record<string, any>,
    request: (arg1: string, arg2?: any, arg3?: any, arg4?: any) => Promise<RequestResult>
): Promise<RequestResult> {
    const cred: Credential = getCredential()
    if (!cred.musicid || !cred.musickey) {
        return { status: 400, body: { code: 400, msg: '缺少 uin 或 musickey，无法续期' }, cookie: [] }
    }

    const loginType = cred.loginType || 2
    const uinNumber = Number(cred.musicid) || 0

    const qqLogin: Attempt = {
        name: 'qqlogin',
        run: () =>
            request(
                'QQConnectLogin.LoginServer',
                'QQLogin',
                { expired_in: 7_776_000, musicid: uinNumber, musickey: cred.musickey },
                { platform: 'android', comm: { tmeLoginType: 2 } }
            ),
    }

    const refreshTokenFlow: Attempt = {
        name: 'login-refresh-token',
        run: () =>
            request(
                'music.login.LoginServer',
                'Login',
                {
                    openid: cred.openid,
                    access_token: cred.accessToken,
                    refresh_token: cred.refreshToken,
                    refresh_key: cred.refreshKey,
                    musicid: uinNumber,
                    str_musicid: cred.musicid,
                    musickey: cred.musickey,
                    loginMode: 2,
                },
                { platform: 'android', comm: { tmeLoginType: loginType } }
            ),
    }

    // QQ 扫码优先 QQLogin；移动端/微信优先 refresh_token
    const attempts: Attempt[] = loginType === 2 ? [qqLogin, refreshTokenFlow] : [refreshTokenFlow, qqLogin]

    const diag: Record<string, unknown>[] = []
    for (const attempt of attempts) {
        const res = await attempt.run()
        const next = { ...credentialFromPayload(res.body, res.cookie), loginType }
        const gotNewKey = Boolean(next.musickey) && next.musickey !== cred.musickey
        diag.push({
            step: attempt.name,
            status: res.status,
            code: res.body?.code,
            hasKey: Boolean(next.musickey),
            changed: gotNewKey,
        })

        if (gotNewKey && next.musicid) {
            log(`续期成功（${attempt.name}）`)
            return { status: 200, body: { code: 200, credential: next }, cookie: res.cookie }
        }
        // 没换到新 key 就继续试下一条；服务端「静默成功」不可信，不做乐观假设
    }

    return {
        status: 500,
        body: { code: 500, msg: '两条续期路径都没有返回新的 musickey', step: 'refresh', detail: diag },
        cookie: [],
    }
}
