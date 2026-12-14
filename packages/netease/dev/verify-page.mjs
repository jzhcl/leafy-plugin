/** 自定义页静态探针：钻取/分页/固定容器/滚动条/VIP过期/宿主主题变量。 */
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

// 通信桥
present('用标准相对路径引入 sdk.js', /<script\s+src\s*=\s*["']\.\/sdk\.js["']/)
check('sdk.request / handle / on 齐备', /request:\s*function/.test(sdk) && /handle:\s*function/.test(sdk) && /on:\s*function/.test(sdk))
present('sdk 构造 Result', /success:\s*true[\s\S]*value:/, sdk)
absent('不依赖老 lpView / lp: 帧', /\blpView\b|\blp:init\b|\blp:request\b/)
absent('不直接访问 window.parent', /window\.parent\b/)

// 主题：宿主 --color-* 变量
check('使用宿主变量', ['--color-page', '--color-text-primary', '--color-primary'].every((v) => html.includes(`var(${v}`)))
check('宿主变量带 fallback', /var\(--color-[a-z-]+,/.test(html))
absent('不自带 data-theme 亮暗切换', /data-theme/)

// 钻取语义：点行钻取 + 行尾整单导入
check('钻取与整单导入双入口', /data-pi=/.test(html) && /data-quick=/.test(html) && /整单导入/.test(html))
present('钻取请求带分页参数', /ncm:playlistTracks['"],\s*\{\s*id:[^}]*offset:[^}]*limit:/)
present('分页加载更多', /loadMore|加载更多/)

// 歌曲列表：封面 + 勾选 + 导入到已存在歌单
check('歌曲带封面（lazy）', /loading="lazy"/.test(html) && /s\.pic/.test(html))
check('导入目标下拉 + 新建', /target-select/.test(html) && /新建/.test(html))
absent('目标加载失败不再静默吞错', /\.catch\(function \(\) \{\}\)/)
present('目标错误有可见提示', /target-error/)

// 固定容器滚动 + 细滚动条
present('导入区固定高度容器', /\.imp-box\s*\{[^}]*height:\s*300px/s)
check('歌单/歌曲容器在内部滚动', /id="imp-list"[^>]*scroll/.test(html) && /id="track-rows"[^>]*scroll/.test(html))
check('细滚动条（webkit + firefox）', /::-webkit-scrollbar-thumb/.test(html) && /scrollbar-color/.test(html))

// VIP 过期（仅 VIP 显示）
check('VIP 标签与过期时间分离', /user-vip-exp/.test(html) && /vipExpireAt/.test(html))
check('过期时间仅在有时显示', /show\('user-vip-exp',\s*Boolean\(exp\)\)/.test(html))

// 真数据 action
check('调用真数据 action', ['ncm:getStatus', 'ncm:loginStart', 'ncm:playlists', 'ncm:playlistTracks', 'ncm:importStart', 'ncm:importPlaylist', 'ncm:hostPlaylists'].every((a) => html.includes(a)))
check('订阅后端推送', ['ncm:loginState', 'ncm:accountUpdated', 'ncm:importProgress'].every((a) => html.includes(`sdk.on('${a}'`)))
absent('无内置示例数据', /PLAYLISTS\s*=|DEMO_TRACKS|界面预览 · 数据待接入/)

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
