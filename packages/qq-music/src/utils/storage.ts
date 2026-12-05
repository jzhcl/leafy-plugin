/**
 * leafy 宿主存储适配层
 *
 * LightPlayer 的 lp.storage 是同步 API，leafy 的 ctx.sdk.storage 是 async。
 * 为了不把上层所有 cachedValue().get() 改成 await，这里在 setup 时一次性
 * 把插件的全部 key 预加载进内存；之后读是同步的，写是「内存立即生效 + 异步落盘」。
 */

export interface StorageLike {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
    keys(): Promise<string[]>
}

let store: StorageLike | null = null
const memory = new Map<string, unknown>()
const pending: Promise<unknown>[] = []

/** setup 时调用一次：把持久化值读进内存镜像。 */
export async function initStorage(next: StorageLike): Promise<void> {
    store = next
    memory.clear()
    for (const key of await next.keys()) {
        memory.set(key, await next.get(key))
    }
}

export function readSync<T>(key: string): T | undefined {
    return memory.get(key) as T | undefined
}

export function writeSync<T>(key: string, value: T): void {
    memory.set(key, value)
    if (store) pending.push(store.set(key, value).catch(() => undefined))
}

export function removeSync(key: string): void {
    memory.delete(key)
    if (store) pending.push(store.delete(key).catch(() => undefined))
}

/** dispose 时调用：确保异步落盘完成，不丢设置/凭据。 */
export async function flushStorage(): Promise<void> {
    await Promise.all(pending.splice(0))
}
