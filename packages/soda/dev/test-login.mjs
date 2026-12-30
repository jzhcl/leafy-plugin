import { makeCtx, assert } from './harness.mjs'
import { setup } from '../src/index.ts'
import { Session } from '../src/session.ts'

export const name = 'login/qr'

export async function run() {
    const { ctx, viewHandlers, pushes } = makeCtx()
    const handle = await setup(ctx)
    try {
        for (const action of ['soda:getStatus', 'soda:loginStart', 'soda:loginCancel', 'soda:logout']) {
            assert(typeof viewHandlers.get(action) === 'function', `缺少视图 action：${action}`)
        }

        const status = await viewHandlers.get('soda:getStatus')({ payload: {} })
        assert(status && typeof status === 'object', 'getStatus 未返回快照')
        assert('account' in status, '快照缺少 account')
        assert(status.login && status.login.phase === 'idle', `初始应是 idle，实际 ${status.login?.phase}`)

        const qr = await viewHandlers.get('soda:loginStart')({ payload: {} })
        assert(qr.phase === 'waiting', `应 waiting，实际 ${qr.phase}${qr.error ? '：' + qr.error : ''}`)
        assert(String(qr.qrImage || '').startsWith('data:image/'), '二维码应是 dataURL 图片')
        assert(String(qr.qrImage).length > 500, `二维码图片异常小：${String(qr.qrImage).length}`)
        assert(pushes.some((p) => p.action === 'soda:loginState' && p.payload?.phase === 'waiting'), 'waiting 状态应通过 view.send 推给页面')

        await new Promise((r) => setTimeout(r, 2600))
        const snapshot = await viewHandlers.get('soda:getStatus')({ payload: {} })
        assert(['waiting', 'expired', 'error'].includes(snapshot.login.phase), `轮询后状态异常：${snapshot.login.phase}${snapshot.login.error ? '：' + snapshot.login.error : ''}`)

        const cancelled = await viewHandlers.get('soda:loginCancel')({ payload: {} })
        assert(cancelled.phase === 'idle', `取消后应 idle，实际 ${cancelled.phase}`)

        const afterLogout = await viewHandlers.get('soda:logout')({ payload: {} })
        assert(afterLogout.account === null, '未登录账号应为 null')
        assert(afterLogout.login.phase === 'idle', '登出后应为 idle')

        const { ctx: renewCtx, store: renewStore } = makeCtx({
            cookie: 'sessionid=old; sid_guard=old-guard; uid_tt=u1',
            uid: '',
        })
        const originalFetch = globalThis.fetch
        globalThis.fetch = async (url) => {
            assert(String(url).includes('/luna/pc/me'), `续期测试意外请求：${url}`)
            return new Response(
                JSON.stringify({ status_code: 0, my_info: { id: '96888000281', nickname: '空白格', is_vip: true } }),
                {
                    status: 200,
                    headers: {
                        'content-type': 'application/json',
                        'set-cookie':
                            'sid_guard=new-guard%7C1700000000%7C2592000%7CMon%2C+01-Jan-2024+00%3A00%3A00+GMT; Path=/; HttpOnly',
                    },
                },
            )
        }
        let renewed = null
        try {
            const session = new Session(renewCtx)
            renewed = await session.refreshAccount()
        } finally {
            globalThis.fetch = originalFetch
        }
        const saved = renewStore.get('soda_credential')
        assert(renewed && renewed.uid === '96888000281' && renewed.vipStatus === 'vip', '续期测试账号资料解析错')
        assert(saved && String(saved.cookie).includes('sessionid=old'), '续期不应丢掉原 sessionid')
        assert(String(saved?.cookie).includes('sid_guard=new-guard'), `续期后的 sid_guard 未写回：${saved?.cookie}`)
        assert(saved?.uid === '96888000281', 'uid 未写回凭据')

        return `qrImage=${String(qr.qrImage).length}字符 cancel→${cancelled.phase} logout→${afterLogout.login.phase} renew→${String(saved.cookie).includes('new-guard')}`
    } finally {
        handle.dispose()
    }
}
