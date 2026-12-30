/**
 * 带内存镜像的 storage 读写（leafy 新 ctx 版）。
 *
 * ctx.storage 是同步的（JSON 文件 + 内存 cache），但高频变量（cookie / deviceId）
 * 仍走本模块的内存镜像，避免每次都触发 storage 的 JSON 序列化路径。
 *
 * 缓存只是 storage 的镜像：所有写入必须走 set / clear，
 * 绕过本模块直接 ctx.storage.set 不会刷新镜像。
 */

export interface CachedValue<T> {
    get(): T | undefined
    set(value: T): T
    clear(): void
}

export function createCachedValue<T>(storage: PluginStorage, key: string): CachedValue<T> {
    let loaded = false
    let value: T | undefined

    return {
        get(): T | undefined {
            if (!loaded) {
                loaded = true
                value = storage.get<T>(key)
            }
            return value
        },
        set(next: T): T {
            value = next
            loaded = true
            storage.set(key, next)
            return next
        },
        clear(): void {
            value = undefined
            loaded = true
            storage.delete(key)
        },
    }
}
