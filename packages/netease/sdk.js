/**
 * 插件自定义页面 SDK（页面侧）。
 *
 * 页面通过它与插件后端通信：
 *   - sdk.handle(action, handler)  → 处理后端 ctx.view.request 发来的请求
 *   - sdk.request(action, payload) → 主动请求后端（对应后端 ctx.view.handle）
 *
 * Result 由本文件构造：{success:true,value} / {success:false,error}。
 * 通信走 postMessage（lv:* 帧）；iframe 是 opaque origin，targetOrigin 只能是 '*'，
 * 来源校验由宿主用 event.source 完成，页面只需核对帧类型。
 *
 * 用法：在 page.html 里 <script src="./sdk.js"></script>，然后全局 sdk 可用。
 */
;(function (global) {
    'use strict'

    /** 跨进程调用统一返回结构 */
    function ok(value) { return { success: true, value: value } }
    function fail(error) { return { success: false, error: String(error) } }

    var handlers = Object.create(null)
    var pending = Object.create(null)
    var seq = 1

    function post(frame) {
        global.parent.postMessage(frame, '*')
    }

    // 后端单向推送的处理器（ctx.view.send → lv:push）
    var pushHandlers = Object.create(null)

    // 接收宿主下发的帧
    global.addEventListener('message', function (event) {
        var d = event.data
        if (!d || typeof d !== 'object') return

        // 宿主注入主题变量：写到 :root，页面 CSS 直接用 var(--color-*)
        if (d.type === 'lv:theme' && d.vars && typeof d.vars === 'object') {
            var root = global.document && global.document.documentElement
            if (root) {
                Object.keys(d.vars).forEach(function (name) {
                    if (/^--color-[a-z-]+$/.test(name)) root.style.setProperty(name, d.vars[name])
                })
            }
            return
        }

        // 后端单向推送：按 action 分发到页面注册的 handler
        if (d.type === 'lv:push' && typeof d.action === 'string') {
            var pushHandler = pushHandlers[d.action]
            if (typeof pushHandler === 'function') {
                try { pushHandler(d.payload) } catch (e) { /* 页面 handler 错误不影响其它推送 */ }
            }
            return
        }

        if (d.type === 'lv:request' && typeof d.id === 'string' && typeof d.action === 'string') {
            var handler = handlers[d.action]
            if (typeof handler !== 'function') {
                post({ type: 'lv:reply', id: d.id, ok: false, error: '页面未注册处理器：' + d.action })
                return
            }
            try {
                var out = handler(d.payload)
                // 允许 handler 返回 Promise
                if (out && typeof out.then === 'function') {
                    out.then(
                        function (v) { post({ type: 'lv:reply', id: d.id, ok: true, data: v }) },
                        function (e) { post({ type: 'lv:reply', id: d.id, ok: false, error: String(e && e.message || e) }) },
                    )
                } else {
                    post({ type: 'lv:reply', id: d.id, ok: true, data: out })
                }
            } catch (e) {
                post({ type: 'lv:reply', id: d.id, ok: false, error: String(e && e.message || e) })
            }
            return
        }

        if (d.type === 'lv:reply' && typeof d.id === 'string') {
            var slot = pending[d.id]
            if (!slot) return
            delete pending[d.id]
            clearTimeout(slot.timer)
            slot.resolve(d.ok === true ? ok(d.data) : fail(d.error || '后端返回失败'))
        }
    })

    var sdk = {
        /**
         * 注册处理器：对应后端 ctx.view.request(action, payload)。
         * handler 的返回值（或 Promise 的 resolve 值）作为 Result.value。
         */
        handle: function (action, handler) {
            if (typeof action !== 'string' || typeof handler !== 'function') return
            handlers[action] = handler
        },

        /**
         * 订阅后端单向推送：对应后端 ctx.view.send(action, payload)。
         * 同名覆盖；推送到达即调用 handler(payload)。
         */
        on: function (action, handler) {
            if (typeof action !== 'string' || typeof handler !== 'function') return
            pushHandlers[action] = handler
        },

        /**
         * 主动请求后端：对应后端 ctx.view.handle(action, handler)。
         * @returns Promise<Result<T>>
         */
        request: function (action, payload) {
            var id = 'vc:' + (seq++)
            return new Promise(function (resolve) {
                var timer = setTimeout(function () {
                    delete pending[id]
                    resolve(fail('后端响应超时（3s）'))
                }, 3000)
                pending[id] = { resolve: resolve, timer: timer }
                post({ type: 'lv:call', id: id, action: action, payload: payload })
            })
        },
    }

    global.sdk = Object.freeze(sdk)
})(window)
