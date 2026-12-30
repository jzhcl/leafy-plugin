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

check('汽水扫码入口', /id="btn-login"/.test(html) && /汽水音乐扫码登录/.test(html))
present('扫码走 soda:loginStart', /soda:loginStart/)
check('二维码图片读 qrImage', /l\.qrImage/.test(html))
check('二维码三态文案', /已扫码/.test(html) && /二维码已过期/.test(html) && /等待扫码/.test(html))
check('过期可刷新二维码', /id="btn-refresh"/.test(html))
present('取消登录走 soda:loginCancel', /soda:loginCancel/)
present('退出登录走 soda:logout', /soda:logout/)

check('二次验证面板：手机提示 + 验证码输入 + 发送/提交/取消按钮',
    /id="verify-box"/.test(html) && /id="verify-tip"/.test(html) && /id="verify-code"/.test(html) && /id="btn-send-code"/.test(html) && /id="btn-verify-submit"/.test(html) && /id="btn-verify-cancel"/.test(html))
check('verify 阶段隐藏二维码区、展示验证面板', /l\.phase === 'verify'/.test(html) && /show\('qr-box', !isVerify\)/.test(html) && /show\('verify-box', isVerify\)/.test(html))
present('发送验证码走 soda:sendVerifyCode', /'soda:sendVerifyCode'/)
present('提交验证码走 soda:submitVerifyCode', /'soda:submitVerifyCode'/)
check('验证码发送后倒计时重发', /startVerifyCountdown/.test(html) && /秒后重发/.test(html))
check('验证码客户端校验 4-8 位数字', /\^\\d\{4,8\}\$/.test(html))

check('账号区展示 uid', /a\.uid|l\.uid/.test(html))
present('订阅 soda:loginState', /sdk\.on\('soda:loginState'/)
present('订阅 soda:accountUpdated', /sdk\.on\('soda:accountUpdated'/)
present('订阅 soda:importProgress', /sdk\.on\('soda:importProgress'/)
present('首帧 soda:getStatus', /req\('soda:getStatus'\)/)
for (const action of ['soda:playlists', 'soda:playlistTracks', 'soda:hostPlaylists', 'soda:importStart', 'soda:importPlaylist', 'soda:importCancel']) {
    check(`调用 ${action}`, html.includes(`'${action}'`), '')
}
absent('没有旧酷狗动作前缀', /'kugou:|酷狗|userid/)
absent('不写死版本号', /\b0\.\d+\.\d+\b/)

let fail = 0
for (const c of checks) {
    if (!c.pass) fail += 1
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.label} ${c.detail}`)
}
console.log(`SUMMARY PASS=${checks.length - fail} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)
