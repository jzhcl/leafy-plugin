/**
 * 插件设置项
 * ------------------------------------------------------------------
 * schema 只在本文件定义一次，视图与命令层都从这里读。
 * 取链 / 取词每次调用都要读设置，所以走 cache.ts 的内存镜像。
 */

import { cachedValue } from '../utils/cache'

const STORAGE_KEY = 'qq_settings'

export interface PluginSettings {
    /**
     * 游客（未登录）或会员歌曲拿不到完整音源时，是否返回试听片段。
     * false = 直接报错，让宿主提示或换源。
     */
    allowTrial: boolean
}

const DEFAULTS: PluginSettings = {
    allowTrial: true,
}

const store = cachedValue<Partial<PluginSettings>>(STORAGE_KEY)

export function getSettings(): PluginSettings {
    const raw = store.get()
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).allowTrial : undefined
    return { allowTrial: typeof v === 'boolean' ? v : DEFAULTS.allowTrial }
}

/** 合并写入并返回写入后的完整设置（供视图回显，避免视图自己拼状态） */
export function updateSettings(patch: Partial<PluginSettings>): PluginSettings {
    const next: PluginSettings = {
        allowTrial: typeof patch.allowTrial === 'boolean' ? patch.allowTrial : getSettings().allowTrial,
    }
    store.set(next)
    return next
}
