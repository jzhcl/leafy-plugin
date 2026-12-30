import { load, assert } from './harness.mjs'

export const name = 'searchSuggest'

export async function run(credential) {
    const commands = await load(credential)
    const res = await commands.get('searchSuggest')({ keyword: '海阔' })
    assert(Array.isArray(res.items), 'items 不是数组')
    assert(res.items.length > 0, 'items 为空')
    assert(res.items.every((item) => typeof item === 'string' && item.length > 0), 'items 含非字符串')
    assert(res.items.every((item) => !item.includes('<')), 'items 残留高亮标签')

    const empty = await commands.get('searchSuggest')({ keyword: '  ' })
    assert(Array.isArray(empty.items) && empty.items.length === 0, '空关键词应返回空 items')

    return `items=${res.items.length} sample=${res.items.slice(0, 3).join('/')}`
}
