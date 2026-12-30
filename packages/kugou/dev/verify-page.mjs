import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(await readFile(join(pluginDir, 'plugin.json'), 'utf8'))
const html = await readFile(join(pluginDir, 'page.html'), 'utf8')
const sdk = await readFile(join(pluginDir, 'sdk.js'), 'utf8')

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })
const present = (label, pattern, src = html) => check(label, pattern.test(src))
const absent = (label, pattern, src = html) => {
    const hit = src.match(pattern)
    check(label, !hit, hit ? `误命中：${hit[0].slice(0, 60)}` : '')
}

check('plugin.json 顶层 page: true', manifest.page === true, String(manifest.page))

present('用标准相对路径引入 sdk.js', /<script\s+src\s*=\s*["']\.\/sdk\.js["']/)
check('sdk.request / handle / on 齐备', /request:\s*function/.test(sdk) && /handle:\s*function/.test(sdk) && /on:\s*function/.test(sdk))
present('sdk 构造 Result', /success:\s*true[\s\S]*value:/, sdk)
absent('不依赖老 lpView / lp: 帧', /\blpView\b|\blp:init\b|\blp:request\b/)
absent('不直接访问 window.parent', /window\.parent\b/)

check('使用宿主变量', ['--color-page', '--color-text-primary', '--color-primary'].every((v) => html.includes(`var(${v}`)))
check('宿主变量带 fallback', /var\(--color-[a-z-]+,/.test(html))
absent('不自带 data-theme 亮暗切换', /data-theme/)

check('酷狗扫码入口', /id="btn-login"/.test(html) && /酷狗扫码登录/.test(html))
present('扫码走 kugou:loginStart', /kugou:loginStart/)
check('二维码图片读 qrImage', /l\.qrImage/.test(html))
check('二维码三态文案', /已扫码/.test(html) && /二维码已过期/.test(html) && /等待扫码/.test(html))
check('过期可刷新二维码', /id="btn-refresh"/.test(html))
present('取消登录走 kugou:loginCancel', /kugou:loginCancel/)
present('退出登录走 kugou:logout', /kugou:logout/)

check('账号区展示 userid', /最新|userid/ && /a\.userid|userid/.test(html))
present('订阅 kugou:loginState', /sdk\.on\('kugou:loginState'/)
present('订阅 kugou:accountUpdated', /sdk\.on\('kugou:accountUpdated'/)
present('订阅 kugou:importProgress', /sdk\.on\('kugou:importProgress'/)
present('首帧 kugou:getStatus', /req\('kugou:getStatus'\)/)
for (const action of ['kugou:playlists', 'kugou:playlistTracks', 'kugou:hostPlaylists', 'kugou:importStart', 'kugou:importPlaylist', 'kugou:importCancel']) {
    check(`调用 ${action}`, html.includes(`'${action}'`), '')
}
absent('没有旧 QQ 动作前缀', /'qq:/)
absent('不写死版本号', /\b0\.\d+\.\d+\b/)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
