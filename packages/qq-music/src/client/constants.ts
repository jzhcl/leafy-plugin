/**
 * 插件内共享常量
 * ------------------------------------------------------------------
 * PLUGIN_ID 出现在四处，必须一致（plugin.json.id / 视图 id 前缀 / 消息 action 前缀 /
 * 入库去重键）。改这里就要同步改 plugin.json。
 */

export const PLUGIN_ID = 'qq-music'
export const SETTINGS_VIEW_ID = 'qq-music.settings'
/** 视图消息 action 前缀 */
export const ACTION_PREFIX = 'qq:'
