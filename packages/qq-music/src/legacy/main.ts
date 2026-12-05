/**
 * 插件入口
 * ------------------------------------------------------------------
 * 沙箱里 `module.exports = { activate, deactivate }`（esbuild 打包成 CJS 后自动如此）。
 * activate 里只做「注册」，不做网络请求 —— 它同步阻塞主进程。
 */

import { registerContractCommands } from './client/contract-commands'
import { registerSettingsView } from './client/settings-view'
import { cancelLogin, startSession, stopSession } from './client/session'

export function activate(): void {
    registerContractCommands()
    registerSettingsView()
    // 会话检查与 6 小时续期循环：异步，失败只会清凭据 —— 不阻塞 activate
    void startSession()
}

export function deactivate(): void {
    cancelLogin()
    stopSession()
}
