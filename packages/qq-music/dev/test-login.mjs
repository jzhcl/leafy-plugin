import { makeCtx, assert } from './harness.mjs'
import { setup } from '../src/index.ts'

export const name = 'login/qr'

export async function run(credential) {
    const { ctx, viewHandlers, pushes } = makeCtx(credential)
    const handle = await setup(ctx)
    try {
        for (const action of ['qq:getStatus', 'qq:loginStart', 'qq:loginCancel', 'qq:logout']) {
            assert(typeof viewHandlers.get(action) === 'function', `缺少视图 action：${action}`)
        }

        const status = await viewHandlers.get('qq:getStatus')({ payload: {} })
        assert(status && typeof status === 'object', 'getStatus 未返回快照')
        assert('account' in status, '快照缺少 account')
        assert(status.login && typeof status.login.phase === 'string', '快照缺少 login.phase')

        const qq = await viewHandlers.get('qq:loginStart')({ payload: { type: 'qq' } })
        assert(qq.phase === 'waiting', `QQ 应 waiting，实际 ${qq.phase}${qq.error ? '：' + qq.error : ''}`)
        assert(qq.type === 'qq', `QQ 登录 type 应为 qq，实际 ${qq.type}`)
        assert(String(qq.qrImage || '').startsWith('data:image/png;base64,'), 'QQ 二维码应是 png dataURL')
        assert(
            pushes.some((p) => p.action === 'qq:loginState' && p.payload?.phase === 'waiting'),
            'waiting 状态应通过 view.send 推给页面',
        )

        const wx = await viewHandlers.get('qq:loginStart')({ payload: { type: 'wx' } })
        assert(wx.phase === 'waiting', `微信应 waiting，实际 ${wx.phase}${wx.error ? '：' + wx.error : ''}`)
        assert(wx.type === 'wx', `微信登录 type 应为 wx，实际 ${wx.type}`)
        assert(
            typeof wx.qrUrl === 'string' && wx.qrUrl.startsWith('https://open.weixin.qq.com/connect/qrcode/'),
            `微信二维码地址非法：${wx.qrUrl || '(空)'}`,
        )

        const cancelled = await viewHandlers.get('qq:loginCancel')({ payload: {} })
        assert(cancelled.phase === 'idle', `取消后应 idle，实际 ${cancelled.phase}`)
        assert(cancelled.type === '', '取消后 type 应清空')

        const fallback = await viewHandlers.get('qq:loginStart')({ payload: { type: 'other' } })
        assert(fallback.type === 'qq', `未知 type 应回退 qq，实际 ${fallback.type}`)
        await viewHandlers.get('qq:loginCancel')({ payload: {} })

        return `qqQr=${String(qq.qrImage).length}字符 wx=${wx.qrUrl} cancel→${cancelled.phase}`
    } finally {
        handle.dispose()
    }
}
