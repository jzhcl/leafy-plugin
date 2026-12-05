// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { load, assert } from './harness.ts'

export const name = 'searchSuggest'

export async function run(credential) {
    const { commands, dispose } = await load(credential)
    try {
        const res = await commands.get('searchSuggest')({ keyword: '海阔' })
        assert(Array.isArray(res.items), 'items 不是数组')
        assert(res.items.length > 0, 'items 为空')
        assert(res.items.every((x) => typeof x === 'string' && x.length > 0), 'items 含非字符串')
        return `items=${res.items.length} sample=${res.items.slice(0, 3).join('/')}`
    } finally { await dispose() }
}
