// 登录流程探针：真网验证二维码生成 + 状态机 waiting/cancel，不依赖真人扫码
import { assert, makeCtx } from './harness.mjs'
import { setup } from '../index.ts'

export const name = 'login/qr'

export async function run(cookie) {
    const { ctx, viewHandlers, pushes } = makeCtx(cookie)
    const handle = await setup(ctx)

    try {
        // 1. getStatus：快照结构（有 cookie 时验证登录态）
        const status = await viewHandlers.get('ncm:getStatus')({ payload: {} })
        assert(typeof status.account.loggedIn === 'boolean', 'loggedIn 应为布尔')
        assert(status.login.phase === 'idle', '初始 phase=idle')

        // 2. loginStart：真网取 key + 生成 qrimg，phase=waiting，并推给视图
        const login = await viewHandlers.get('ncm:loginStart')({ payload: {} })
        assert(login.phase === 'waiting', `应 waiting，实际 ${login.phase}`)
        assert(
            String(login.qrDataUrl || '').startsWith('data:image/'),
            'qrimg 应是图片 dataURL',
        )
        assert(
            pushes.some((p) => p.action === 'ncm:loginState' && p.payload.phase === 'waiting'),
            'waiting 状态应通过 view.send 推给页面',
        )

        // 3. cancel：回 idle
        const cancelled = viewHandlers.get('ncm:loginCancel')({ payload: {} })
        assert(cancelled.phase === 'idle', '取消后应 idle')

        return `qrimg=${String(login.qrDataUrl).length}字符 waiting→idle ok`
    } finally {
        handle.dispose()
    }
}
