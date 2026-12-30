import { load, assert } from './harness.mjs'

export const name = 'hotSearch'

export async function run(credential) {
    const commands = await load(credential)
    const res = await commands.get('hotSearch')({})
    assert(Array.isArray(res.items), 'items 不是数组')
    assert(res.items.length > 0, 'items 为空')
    assert(res.items.every((item) => typeof item === 'string' && item.length > 0), 'items 含非字符串')
    return `items=${res.items.length} first=${res.items[0]}`
}
