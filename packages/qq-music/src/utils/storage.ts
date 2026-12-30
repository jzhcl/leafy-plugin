/**
 * 宿主存储适配层（同步）。
 *
 * leafy 的 ctx.storage 本身就是同步接口（get / set / delete / keys，落盘由宿主异步完成），
 * setup 时把引用交给这里；上层 utils/cache.ts 的 cachedValue() 仍按同步读写。
 */

let store: PluginStorage | null = null

export function useStorage(next: PluginStorage): void {
    store = next
}

function current(): PluginStorage {
    if (!store) throw new Error('storage 尚未初始化')
    return store
}

export function readSync<T>(key: string): T | undefined {
    return current().get<T>(key)
}

export function writeSync<T>(key: string, value: T): void {
    current().set(key, value)
}

export function removeSync(key: string): void {
    current().delete(key)
}
