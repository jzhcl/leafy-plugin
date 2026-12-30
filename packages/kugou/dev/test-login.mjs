import { makeCtx, assert } from './harness.mjs'
import { setup } from '../src/index.ts'

export const name = 'login/qr'

export async function run(credential) {
    const { ctx, viewHandlers, pushes } = makeCtx(credential)
    const handle = await setup(ctx)
    try {
        for (const action of ['kugou:getStatus', 'kugou:loginStart', 'kugou:loginCancel', 'kugou:logout']) {
            assert(typeof viewHandlers.get(action) === 'function', `缺少视图 action：${action}`)
        }

        const status = await viewHandlers.get('kugou:getStatus')({ payload: {} })
        assert(status && typeof status === 'object', 'getStatus 未返回快照')
        assert('account' in status, '快照缺少 account')
        assert(status.login && typeof status.login.phase === 'string', '快照缺少 login.phase')

        const qr = await viewHandlers.get('kugou:loginStart')({ payload: {} })
        assert(qr.phase === 'waiting', `应 waiting，实际 ${qr.phase}${qr.error ? '：' + qr.error : ''}`)
        assert(String(qr.qrImage || '').startsWith('data:image/png;base64,'), '二维码应是 png dataURL')
        assert(pushes.some((p) => p.action === 'kugou:loginState' && p.payload?.phase === 'waiting'), 'waiting 状态应通过 view.send 推给页面')

        await new Promise((r) => setTimeout(r, 2500))
        const snapshot = await viewHandlers.get('kugou:getStatus')({ payload: {} })
        assert(['waiting', 'expired', 'error'].includes(snapshot.login.phase), `轮询后状态异常：${snapshot.login.phase}`)

        const cancelled = await viewHandlers.get('kugou:loginCancel')({ payload: {} })
        assert(cancelled.phase === 'idle', `取消后应 idle，实际 ${cancelled.phase}`)

        const afterLogout = await viewHandlers.get('kugou:logout')({ payload: {} })
        assert(afterLogout.account === null, '未登录账号应为 null')
        assert(afterLogout.login.phase === 'idle', '登出后应为 idle')

        return `qrImage=${String(qr.qrImage).length}字符 cancel→${cancelled.phase} logout→${afterLogout.login.phase}`
    } finally {
        handle.dispose()
    }
}
