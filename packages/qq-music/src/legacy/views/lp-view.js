/**
 * LightPlayer 插件视图 SDK（前端）
 * ------------------------------------------------------------------
 * 把 iframe ⇄ 宿主的 postMessage 协议封装成方法调用。视图页面里：
 *
 *   <script src="lp-view.js"></script>
 *   <script>
 *     lpView.handle('qq:loginStart', function (event) {
 *       return { key: '...' }          // 返回值即响应
 *     })
 *     lpView.request('qq:getStatus').then(function (status) { ... })
 *   </script>
 *
 * 做什么：
 *   - 收 lp:init（拿 viewId / pluginId / 初始载荷）
 *   - 自动应用主题变量、注入主题目录下的插件样式
 *   - request ↔ reply 的 id 对账与超时
 *   - 后端 request 的分发与回执（handler 返回值即响应，throw 即失败）
 */
;(function (global) {
    'use strict'

    var SDK_VERSION = 1
    /** 与宿主保持一致：视图请求后端 10s，后端请求视图 15s */
    var REQUEST_TIMEOUT = 10000
    var STYLE_ID = 'lp-plugin-style'

    var state = {
        viewId: '',
        pluginId: '',
        data: null,
    }

    var seq = 0
    var pending = {}    // id -> { resolve, reject, timer }
    var handlers = {}   // action -> fn（后端 request 的处理器）
    var listeners = {}  // action -> fn[]（后端 send / 宿主事件的监听）

    var resolveReady
    var readyPromise = new Promise(function (resolve) { resolveReady = resolve })
    var readyDone = false

    function post(msg) {
        global.parent.postMessage(msg, '*')
    }

    function reply(id, ok, data, error) {
        post({ type: 'lp:reply', id: id, ok: ok, data: data, error: error })
    }

    function dispatch(action, event) {
        var list = listeners[action]
        if (!list || list.length === 0) return
        for (var i = 0; i < list.length; i++) {
            try {
                list[i](event)
            } catch (e) {
                if (global.console) global.console.error('[lpView] 监听 ' + action + ' 出错:', e)
            }
        }
    }

    function applyVars(vars) {
        var root = document.documentElement
        for (var k in vars) {
            if (Object.prototype.hasOwnProperty.call(vars, k)) root.style.setProperty(k, vars[k])
        }
    }

    function injectStyle(css) {
        var el = document.getElementById(STYLE_ID)
        if (!el) {
            el = document.createElement('style')
            el.id = STYLE_ID
            document.head.appendChild(el)
        }
        // 主题切换会重发同一份内容，替换而不是追加，避免越积越多
        el.textContent = css
    }

    global.addEventListener('message', function (e) {
        var m = e.data
        if (!m || typeof m !== 'object' || typeof m.type !== 'string') return

        if (m.type === 'lp:init') {
            state.viewId = m.viewId || state.viewId
            state.pluginId = m.pluginId || state.pluginId
            state.data = m.data === undefined ? null : m.data
            if (!readyDone) {
                readyDone = true
                resolveReady(state.data)
            }
            return
        }

        if (m.type === 'lp:theme' && m.vars) {
            applyVars(m.vars)
            dispatch('@theme', { action: '@theme', payload: m.vars, viewId: state.viewId, pluginId: state.pluginId, timestamp: Date.now() })
            return
        }

        if (m.type === 'lp:plugin-style' && typeof m.css === 'string') {
            injectStyle(m.css)
            return
        }

        if (m.type === 'lp:push') {
            dispatch(m.action, {
                action: m.action,
                payload: m.payload,
                pluginId: state.pluginId,
                viewId: state.viewId,
                timestamp: Date.now(),
            })
            return
        }

        if (m.type === 'lp:request') {
            var handler = handlers[m.action]
            if (!handler) {
                reply(m.id, false, undefined, '视图未注册 handle("' + m.action + '")')
                return
            }
            var event = {
                action: m.action,
                payload: m.payload,
                pluginId: state.pluginId,
                viewId: state.viewId,
                timestamp: Date.now(),
            }
            Promise.resolve()
                .then(function () { return handler(event) })
                .then(function (data) { reply(m.id, true, data) })
                .catch(function (err) {
                    reply(m.id, false, undefined, String(err && err.message ? err.message : err))
                })
            return
        }

        if (m.type === 'lp:reply') {
            var p = pending[m.id]
            if (!p) return
            delete pending[m.id]
            clearTimeout(p.timer)
            if (m.ok) p.resolve(m.data)
            else p.reject(new Error(m.error || '请求失败'))
        }
    })

    var lpView = {
        /** SDK 协议版本（宿主可据此做兼容判断） */
        version: SDK_VERSION,

        get viewId() { return state.viewId },
        get pluginId() { return state.pluginId },
        /** showView 传入的初始载荷（握手完成后才有值） */
        get data() { return state.data },

        /** 握手完成（lp:init 到达）时 resolve，值为初始载荷 */
        ready: function () { return readyPromise },

        /** 单向发给插件后端，不关心结果 */
        send: function (action, payload) {
            post({ type: 'lp:send', action: action, payload: payload })
        },

        /** 监听后端 send / 宿主事件（@theme / @opened / @closed） */
        on: function (action, fn) {
            if (typeof fn !== 'function') return
            if (!listeners[action]) listeners[action] = []
            listeners[action].push(fn)
        },

        /** 请求插件后端并等回执（失败/超时 reject） */
        request: function (action, payload) {
            return new Promise(function (resolve, reject) {
                var id = 'v' + (++seq)
                var timer = setTimeout(function () {
                    delete pending[id]
                    reject(new Error('请求超时：' + action))
                }, REQUEST_TIMEOUT)
                pending[id] = { resolve: resolve, reject: reject, timer: timer }
                post({ type: 'lp:request', id: id, action: action, payload: payload })
            })
        },

        /** 处理后端发起的 request：返回值即响应，throw 即失败响应 */
        handle: function (action, fn) {
            if (typeof fn !== 'function') return
            handlers[action] = fn
        },

        /** 打开另一个视图（被占用会返回 rejected） */
        open: function (targetViewId, options) {
            return lpView.request('@open', { viewId: targetViewId, options: options })
        },

        /** 关闭自己 */
        close: function () {
            return lpView.request('@close')
        },
    }

    global.lpView = lpView
})(window)
