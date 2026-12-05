// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { load, assert } from './harness.ts'

export const name = 'getSongLink'

export async function run(credential) {
    const { commands, warns, dispose } = await load(credential)
    try {
        const found = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 1 })
        assert(found.songs?.length > 0, '搜索无结果，无法取链')
        const res = await commands.get('getSongLink')({
            meta: found.songs[0],
            quality: 'Standard',
        })
        const shapeOk = res === null || typeof res === 'string' ||
            (res && typeof res === 'object' && Object.values(res).every((v) => typeof v === 'string'))
        assert(shapeOk, 'getSongLink 返回形状错误')
        // 匿名态拿不到直链是 QQ 平台的已知限制，wrapper 会记日志并返回 null
        const note = res === null ? `null（未登录/无版权，warn=${warns.length}）` : '有链接'
        return `link=${note}`
    } finally { await dispose() }
}
