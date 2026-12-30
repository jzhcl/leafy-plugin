import { load, assert } from './harness.mjs'

export const name = 'hotSearch'

export async function run(credential) {
    const commands = await load(credential)
    const res = await commands.get('hotSearch')({})
    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(res.items.every((s) => typeof s === 'string' && s.length > 0), 'items 存在非字符串项')
    assert(res.items.length <= 50, `items 超过上限：${res.items.length}`)

    return `items=${res.items.length} first=${res.items[0]}`
}
