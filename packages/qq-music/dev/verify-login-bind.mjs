/** 登录绑定运行时冒烟探针：真实执行 view 脚本并触发 QQ / 微信扫码入口。 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const viewDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'view')
const read = (name) => readFile(join(viewDir, name), 'utf8')
const [icons, comp, js] = await Promise.all([
    read('icons.js'), read('components.js'), read('page.js'),
])

const events = new Map()
const requests = []
const el = (id) => ({
    id,
    hidden: false,
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener(type, fn) {
        if (type === 'click') events.set(`${id}:click`, fn)
    },
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null },
    insertAdjacentHTML() {}, appendChild() {}, removeChild() {},
    querySelector() { return null }, querySelectorAll() { return [] },
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 100, height: 30 } },
    innerHTML: '', textContent: '', value: '',
})
const cache = new Map()
const document = {
    documentElement: el('html'),
    body: el('body'),
    getElementById(id) {
        if (!cache.has(id)) cache.set(id, el(id))
        return cache.get(id)
    },
    querySelectorAll() { return [] },
    addEventListener() {},
}
const sdk = {
    request(action, payload) {
        requests.push({ action, payload })
        return Promise.resolve({ success: true, value: {} })
    },
    on() {},
}
const win = {
    document,
    window: null,
    innerHeight: 700,
    addEventListener() {},
    getComputedStyle() { return { getPropertyValue() { return '' } } },
    sdk,
    Promise,
    console,
}
win.window = win

for (const [name, src] of [['icons.js', icons], ['components.js', comp], ['page.js', js]]) {
    try {
        runInNewContext(src, win, { filename: name })
    } catch (err) {
        console.error(`FAIL  ${name} 执行异常：${err?.message ?? err}`)
        process.exit(1)
    }
}

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

for (const type of ['qq', 'wx']) {
    const handler = events.get(`btn-login-${type}:click`)
    check(`btn-login-${type} 已绑定点击事件`, typeof handler === 'function')
    const mainHandler = events.get(`btn-login-${type}-main:click`)
    check(`btn-login-${type}-main 已绑定点击事件`, typeof mainHandler === 'function')
    if (handler) handler()
    if (mainHandler) mainHandler()
}
check('QQ / 微信入口均发出 qq:loginStart 及对应 type',
    ['qq', 'wx'].every((t) => requests.some((r) => r.action === 'qq:loginStart' && r.payload?.type === t)),
    JSON.stringify(requests.filter((r) => r.action === 'qq:loginStart')))
check('bindEvents 后续按钮未因异常漏绑', typeof events.get('btn-logout:click') === 'function' &&
    typeof events.get('btn-import-playlist:click') === 'function')

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? `  — ${c.detail}` : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
