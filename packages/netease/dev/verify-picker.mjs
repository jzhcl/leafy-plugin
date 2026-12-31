/** SelectPicker 运行时行为探针：真实执行 components.js，验证不过滤 / 等宽 / 选中 / 图标态。 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const comp = await readFile(join(pluginDir, 'view/components.js'), 'utf8')
const css = await readFile(join(pluginDir, 'view/page.css'), 'utf8')

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })

function makeClassList() {
    const set = new Set()
    return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        toggle: (c, on) => (on === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (on ? set.add(c) : set.delete(c), on)),
    }
}
function makeEl(rect) {
    return {
        hidden: true, innerHTML: '', value: '', title: '', style: {},
        classList: makeClassList(), attrs: {}, listeners: {},
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) },
        setAttribute(k, v) { this.attrs[k] = v },
        getBoundingClientRect() { return rect || { left: 100, top: 400, bottom: 430, right: 310, width: 210 } },
        querySelectorAll(sel) {
            const count = sel === '.picker-option'
                ? (this.innerHTML.match(/class="picker-option/g) || []).length : 0
            return Array.from({ length: count }, () => ({ click() {}, classList: makeClassList(), scrollIntoView() {} }))
        },
        blur() {},
    }
}
const rootEl = makeEl({ left: 100, top: 400, bottom: 430, right: 310, width: 210 })
const input = makeEl(), toggle = makeEl(), menu = makeEl(), thumb = makeEl()
const appended = []
const win = {
    document: { body: { appendChild(el) { appended.push(el) } } },
    innerWidth: 960, innerHeight: 680,
    NcmIcon: () => '<svg class="bi"></svg>',
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
}
win.window = win
runInNewContext(comp, win)

const options = [
    { id: '1', name: '我喜欢', pic: 'https://example.com/a.jpg' },
    { id: '2', name: '华语精选', pic: 'https://example.com/b.jpg' },
    { id: '3', name: '深夜电台', pic: '' },
]
const picker = new win.NcmUI.SelectPicker({
    root: rootEl, input, toggle, menu, thumb,
    mode: 'editable', direction: 'up', options,
    createLabel: (q) => '新建：' + q,
})

picker.selectExisting(options[0])
check('选中已有歌单写入名称与封面', input.value === '我喜欢' && !thumb.hidden && thumb.innerHTML.includes('<img'))
check('有封面时选择器带 has-thumb（左内边距 30px）', rootEl.classList.contains('has-thumb'))
picker.setThumb('')
check('无封面时移除 has-thumb 与图片占位', !rootEl.classList.contains('has-thumb') && thumb.hidden)
picker.selectExisting(options[0])

input.value = '我喜欢'
picker.open()
check('输入后展开仍显示全部存量歌单', options.every((p) => menu.innerHTML.includes('data-pick-id="' + p.id + '"')))
check('输入态包含「新建：我喜欢」', menu.innerHTML.includes('新建：我喜欢'))
check('菜单宽度与选择器等宽', menu.style.width === '210px', String(menu.style.width))
check('菜单挂载到 body', appended.includes(menu) && menu.hidden === false)
check('展开态 toggle 为朝上状态', toggle.classList.contains('is-open'))
check('选择器无弹出动画', !/animation:/.test(css.match(/\.picker-menu\s*\{[^}]*\}/)?.[0] || ''))
check('选择器无图时左侧不留图片占位、有图时留 30px',
    /input\.picker-input\s*\{\s*width:\s*100%;\s*padding:\s*5px 30px 5px 9px/.test(css) &&
    /\.picker\.has-thumb input\.picker-input\s*\{\s*padding-left:\s*30px/.test(css))

picker.close()
check('收起态 toggle 恢复朝下', !toggle.classList.contains('is-open') && menu.hidden)

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
