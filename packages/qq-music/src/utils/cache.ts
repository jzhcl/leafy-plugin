/**
 * 带内存镜像的 storage 读写（leafy 适配版）
 *
 * 保持与旧插件相同的同步接口，落盘由 utils/storage.ts 异步完成；
 * 所有写入必须走 set / clear，绕过本模块直接改 host storage 不会刷新镜像。
 */
import { readSync, removeSync, writeSync } from './storage'

export interface CachedValue<T> {
    get(): T | undefined
    set(value: T): T
    clear(): void
}

export function cachedValue<T>(key: string): CachedValue<T> {
    return {
        get(): T | undefined {
            return readSync<T>(key)
        },
        set(next: T): T {
            writeSync(key, next)
            return next
        },
        clear(): void {
            removeSync(key)
        },
    }
}
