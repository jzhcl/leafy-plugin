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

check('QQ + 微信双登录按钮', /id="btn-login-qq"/.test(html) && /id="btn-login-wx"/.test(html))
present('QQ 扫码按钮走 qq', /startLogin\('qq'\)/)
present('微信扫码按钮走 wx', /startLogin\('wx'\)/)
check('二维码图片兼容 qrImage / qrUrl', /l\.qrImage \|\| l\.qrUrl/.test(html))
check('二维码三态文案', /已扫码/.test(html) && /二维码已过期/.test(html) && /等待扫码/.test(html))
check('过期可刷新二维码', /id="btn-refresh"/.test(html) && /startLogin\(S\.lastType\)/.test(html))
present('取消登录走 qq:loginCancel', /qq:loginCancel/)

check('昵称 / 头像 / VIP 档位', /user-avatar/.test(html) && /vipTier === 'svip'/.test(html) && /nickname/.test(html))
check('登录成功先用 uin 顶住已登录态', /l\.phase === 'success'/.test(html) && /l\.uin/.test(html))
present('退出登录走 qq:logout', /qq:logout/)
present('错误提示可见', /id="acct-error"/)
present('账号推送错误提示被使用', /p\.accountError/)

check('调用真数据 action', ['qq:getStatus', 'qq:loginStart', 'qq:loginCancel', 'qq:logout'].every((a) => html.includes(a)))
check('订阅后端推送', ['qq:loginState', 'qq:accountUpdated'].every((a) => html.includes(`sdk.on('${a}'`)))
absent('无内置示例数据', /DEMO_|界面预览 · 数据待接入/)

check('钻取与整单导入双入口', /data-pi=/.test(html) && /data-quick=/.test(html) && /整单导入/.test(html))
present('钻取请求带分页参数', /qq:playlistTracks['"],\s*\{\s*id:[^}]*offset:[^}]*limit:/)
present('分页加载更多', /loadMore|加载更多/)
check('歌曲带封面（lazy）', /loading="lazy"/.test(html) && /s\.pic/.test(html))
check('导入目标下拉 + 新建', /target-select/.test(html) && /新建/.test(html))
present('目标错误有可见提示', /target-error/)
present('导入区固定高度容器', /\.imp-box\s*\{[^}]*height:\s*300px/s)
check('歌单/歌曲容器在内部滚动', /id="imp-list"[^>]*scroll/.test(html) && /id="track-rows"[^>]*scroll/.test(html))
check('细滚动条（webkit + firefox）', /::-webkit-scrollbar-thumb/.test(html) && /scrollbar-color/.test(html))
check('「我喜欢」标识', /我喜欢的音乐/.test(html) && /p\.liked/.test(html))
check('调用真数据 action（歌单）', ['qq:playlists', 'qq:playlistTracks', 'qq:hostPlaylists', 'qq:importStart', 'qq:importPlaylist', 'qq:importCancel'].every((a) => html.includes(a)))
present('订阅导入进度推送', /sdk\.on\('qq:importProgress'/)

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
