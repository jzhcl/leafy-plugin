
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
