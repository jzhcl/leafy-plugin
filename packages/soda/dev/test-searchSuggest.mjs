import { load, assert } from './harness.mjs'

export const name = 'searchSuggest'

export async function run() {
    const commands = await load()
    const suggest = commands.get('searchSuggest')

    const res = await suggest({ keyword: '周杰' })
    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(res.items.length <= 10, `建议词超过 10 条：${res.items.length}`)
    assert(res.items.every((s) => typeof s === 'string' && s.length > 0), 'items 存在非字符串项')
    assert(new Set(res.items).size === res.items.length, '建议词存在重复')

    const empty = await suggest({ keyword: '   ' })
    assert(Array.isArray(empty.items) && empty.items.length === 0, '空关键词应返回空 items')

    return `items=${res.items.length} first=${res.items[0]}`
}
