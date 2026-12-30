// 登录流程探针：真网验证二维码生成 + 状态机 waiting/cancel，不依赖真人扫码
import { assert, makeCtx } from './harness.mjs'
import { setup } from '../index.ts'
import { extractVipExpire } from '../session.ts'

export const name = 'login/qr'

export async function run(cookie) {
    assert(
        extractVipExpire({ data: { associator: { expireTime: 1797523199000 }, redplus: { expireTime: 0 } } }) === 1797523199000,
        'associator.expireTime 应被提取',
    )
    assert(
        extractVipExpire({ data: { musicPackage: { expireTime: 1797523199000 } } }) === 1797523199000,
        'musicPackage.expireTime 应被提取',
    )
    assert(
        extractVipExpire({ data: { associator: { expireTime: 1797523199 } } }) === 1797523199000,
        '秒级时间戳应补成毫秒',
    )
    assert(extractVipExpire({ data: { redplus: { expireTime: 0 } } }) === 0, '全为 0 应返回 0')

    const { ctx, viewHandlers, pushes } = makeCtx(cookie)
    const handle = await setup(ctx)

    try {
        const status = await viewHandlers.get('ncm:getStatus')({ payload: {} })
        assert(typeof status.account.loggedIn === 'boolean', 'loggedIn 应为布尔')
        assert(status.login.phase === 'idle', '初始 phase=idle')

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

        const cancelled = viewHandlers.get('ncm:loginCancel')({ payload: {} })
        assert(cancelled.phase === 'idle', '取消后应 idle')

        return `qrimg=${String(login.qrDataUrl).length}字符 waiting→idle ok`
    } finally {
        handle.dispose()
    }
}
