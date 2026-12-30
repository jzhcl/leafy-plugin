import { load, assert } from './harness.mjs'

export const name = 'searchSuggest'

export async function run(credential) {
    const commands = await load(credential)
    const res = await commands.get('searchSuggest')({ keyword: '晴天' })
    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(res.items.length <= 10, `建议词最多 10 条（与网易云/QQ 同口径），实际 ${res.items.length}`)
    assert(res.items.every((s) => typeof s === 'string' && s.length > 0), 'items 存在非字符串项')
    assert(new Set(res.items).size === res.items.length, 'items 存在重复项')

    const empty = await commands.get('searchSuggest')({ keyword: '  ' })
    assert(Array.isArray(empty.items) && empty.items.length === 0, '空关键词应返回空 items')

    return `items=${res.items.length} first=${res.items[0]}`
}
