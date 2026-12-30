
import { readSync, removeSync, writeSync } from './storage.ts'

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
