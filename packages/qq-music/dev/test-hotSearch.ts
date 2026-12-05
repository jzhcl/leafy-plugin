// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { load, assert } from './harness.ts'

export const name = 'hotSearch'

export async function run(credential) {
    const { commands, dispose } = await load(credential)
    try {
        const res = await commands.get('hotSearch')({})
        assert(Array.isArray(res.items), 'items 不是数组')
        assert(res.items.length > 0, 'items 为空')
        return `items=${res.items.length} first=${res.items[0]}`
    } finally { await dispose() }
}
