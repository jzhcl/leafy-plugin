import { load, assert } from './harness.mjs'

export const name = 'hotSearch'

export async function run() {
    const commands = await load()
    const hot = commands.get('hotSearch')

    const res = await hot({})
    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(res.items.length <= 50, `items 超过 50 条：${res.items.length}`)
    assert(res.items.every((s) => typeof s === 'string' && s.length > 0), 'items 存在非字符串项')
    assert(new Set(res.items).size === res.items.length, '热搜词存在重复')

    return `items=${res.items.length} first=${res.items[0]}`
}
