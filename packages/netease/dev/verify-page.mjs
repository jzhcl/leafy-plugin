/** 自定义页静态探针：新契约（sdk.js 通信 + 宿主主题变量 + 真数据 action）。 */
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

// ---- 宿主发现条件 ----
check('plugin.json 顶层 page: true', manifest.page === true, String(manifest.page))

// ---- 通信桥 ----
present('用标准相对路径引入 sdk.js（宿主负责 asset URL 正确性）', /<script[^>]+\bsrc\s*=\s*["']\.\/sdk\.js["']/)
present('sdk 提供 request', /request:\s*function/, sdk)
present('sdk 提供 handle', /handle:\s*function/, sdk)
present('sdk 提供 on（单向推送）', /on:\s*function/, sdk)
present('sdk 构造 Result', /success:\s*true[\s\S]*value:/, sdk)
absent('不依赖老 lpView / lp: 帧', /\blpView\b|\blp:init\b|\blp:request\b/)
absent('不直接访问 window.parent', /window\.parent\b/)
absent('不访问 opaque origin 禁用的存储', /\blocalStorage\b|\bsessionStorage\b|document\.cookie/)

// ---- 主题：用宿主注入的 --color-* ----
present('使用宿主 --color-page', /var\(--color-page/)
present('使用宿主 --color-text-primary', /var\(--color-text-primary/)
present('使用宿主 --color-primary', /var\(--color-primary/)
check('宿主变量带 fallback 保底', /var\(--color-[a-z-]+,/.test(html))
absent('不自带 data-theme 亮暗切换', /data-theme/)

// ---- 真数据 action（不再是内置示例） ----
check('调用真数据 action', ['ncm:getStatus', 'ncm:loginStart', 'ncm:playlists', 'ncm:playlistTracks', 'ncm:importStart', 'ncm:hostPlaylists'].every((a) => html.includes(a)))
check('订阅后端推送', ['ncm:loginState', 'ncm:accountUpdated', 'ncm:importProgress'].every((a) => html.includes(`sdk.on('${a}'`)))
absent('无内置示例歌单数据', /PLAYLISTS\s*=|DEMO_TRACKS|界面预览 · 数据待接入/)
absent('无本地假二维码', /buildQr\(\)/)

// ---- 布局：简洁卡片 + 单列滚动 ----
present('body 纵向 flex 不整页滚', /body\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow:\s*hidden/s)
present('主体自己滚', /main\s*\{[^}]*overflow-y:\s*auto/s)
present('卡片布局', /\.card\s*\{[^}]*border-radius:/s)
check('四区齐备（账号/歌单/详情/进度）', ['acct-guest', 'card-playlists', 'card-tracks', 'card-progress'].every((id) => html.includes(`id="${id}"`)))
absent('不画第二层对话框', /box-shadow\s*:/)

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
