/** 自定义页静态探针：组件化结构 / Bootstrap Icons / 主题 hover / 9 项交互要求 / SDK 合规。 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFile(join(pluginDir, name), 'utf8')
const [manifestRaw, entryHtml, html, css, icons, comp, js, sdk, source] = await Promise.all([
    read('plugin.json'), read('page.html'), read('view/page.html'), read('view/page.css'),
    read('view/icons.js'), read('view/components.js'), read('view/page.js'),
    read('sdk.js'), read('src/playlist-discover.ts'),
])
const manifest = JSON.parse(manifestRaw)
const all = [html, css, icons, comp, js].join('\n')

const checks = []
const check = (label, pass, detail = '') => checks.push({ label, pass: Boolean(pass), detail })
const present = (label, pattern, src = all) => check(label,
    typeof pattern === 'boolean' ? pattern : pattern.test(typeof src === 'string' ? src : all))
const absent = (label, pattern, src = all) => {
    const hit = src.match(pattern)
    check(label, !hit, hit ? `误命中：${hit[0].slice(0, 60)}` : '')
}

check('plugin.json 顶层 page: true', manifest.page === true, String(manifest.page))
present('根 page.html 跳转到 view/page.html', /location\.replace\('\.\/view\/page\.html'\)/, entryHtml)
present('view/page.html 相对路径引入 sdk.js', /<script\s+src\s*=\s*["']\.\.\/sdk\.js["']/, html)
check('sdk.request / handle / on 齐备', /request:\s*function/.test(sdk) && /handle:\s*function/.test(sdk) && /on:\s*function/.test(sdk))
present('sdk 构造 Result', /success:\s*true[\s\S]*value:/, sdk)
absent('不依赖老 lpView / lp: 帧', /\blpView\b|\blp:init\b|\blp:request\b/, entryHtml + html + js)
absent('不直接访问 window.parent', /window\.parent\b/, entryHtml + js)

/* 组件化拆分与 Bootstrap Icons */
check('页面核心拆分为 view/page.html / page.css / icons / components / page.js',
    /<link rel="stylesheet" href="\.\/page\.css">/.test(html) &&
    ['../sdk.js', './icons.js', './components.js', './page.js'].every((s) => html.includes(`src="${s}"`)))
check('入口跳转与 view/page.html 的相对资源均存在', (() => {
    const jump = [...entryHtml.matchAll(/location\.replace\('([^']+)'\)/g)].map((m) => resolve(pluginDir, m[1]))
    const assets = [...html.matchAll(/(?:src|href)="(\.[^"]+)"/g)].map((m) => resolve(pluginDir, 'view', m[1]))
    return jump.length === 1 && assets.length >= 6 && [...jump, ...assets].every((p) => existsSync(p))
})())
present('图标来自 Bootstrap Icons 本地模块', /Bootstrap Icons 1\.13\.2/.test(icons) && /SPDX-License-Identifier: MIT/.test(icons) && /PATHS = \{/.test(icons))
check('Bootstrap Icons 路径数量充足', (icons.match(/"[a-z-]+":\s*"<path/g) || []).length >= 20)
absent('无外部 CDN 资源', /https?:\/\/(cdn|unpkg|fonts|use\.fontawesome)/i, html + css)
present('组件模块导出 QqUI 与 SelectPicker', /root\.QqUI\s*=/.test(comp) && /function SelectPicker/.test(comp))
present('组件模块提供 cover / iconBtn / checkboxHtml / toAssetUrl',
    ['cover:', 'iconBtn:', 'checkboxHtml:', 'toAssetUrl:'].every((k) => comp.includes(k)))
present('图标按钮使用 Bootstrap x 图标', /iconBtn\([\s\S]{0,200}icon: 'x'/.test(js))
check('页面脚本无行首 [ 触发的 ASI 下标陷阱', (() => {
    const lines = js.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
        const cur = lines[i].trim()
        if (!cur.startsWith('[') || cur.startsWith(';[')) continue
        let prev = ''
        for (let j = i - 1; j >= 0; j--) {
            const t = lines[j].trim()
            if (t && !t.startsWith('//')) { prev = t; break }
        }
        if (!/[(,=[:]$/.test(prev.slice(-1))) return false
    }
    return true
})())
present('QQ / 微信登录绑定显式断句', /;\['qq', 'wx'\]\.forEach/.test(js))

/* 1. 主题健壮性：表面色与文字色同源派生，任何主题变量组合下都可读 */
check('页面在启动时与收到 lv:theme 后重算主题', /UI\.applyTheme\(\)/.test(js) && /type === 'lv:theme'/.test(js))
check('components.js 提供对比度感知的 applyTheme',
    /function applyTheme\(\)/.test(comp) && /function contrast\(/.test(comp) && /applyTheme:/.test(comp))
absent('CSS 不含深色硬编码 fallback', /#2a2a30|#222227/, css)
absent('不依赖宿主可能缺失的 hover / tint 变量',
    /var\(--color-hover-weak\)|var\(--color-border-weak\)|var\(--color-hover-strong\)|var\(--color-border-strong\)|var\(--color-tint-08\)/, css)
absent('hover 不用 filter brightness 压暗文字', /filter:\s*brightness/, css)
absent('不自带 data-theme 亮暗切换', /data-theme/, all)

const { runInNewContext } = await import('node:vm')
const parseRgb = (s) => {
    const v = String(s).trim()
    if (v[0] === '#') {
        let h = v.slice(1)
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
        return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    }
    return v.match(/[\d.]+/g).slice(0, 3).map(Number)
}
const lum = (s) => parseRgb(s).map((x) => {
    const v = x / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}
const themeCases = {
    '浅色宿主缺 surface/fill': {
        '--color-text-primary': 'rgba(32, 30, 27, 0.90)',
        '--color-page': '#FFFFFF',
        '--color-primary': 'rgb(46, 190, 107)',
        '--color-accent': '#178444',
    },
    '深色宿主全量变量': {
        '--color-text-primary': 'rgba(242, 242, 244, 0.92)',
        '--color-surface': 'rgb(42, 42, 48)',
        '--color-fill': 'rgb(34, 34, 39)',
        '--color-primary': 'rgb(255, 113, 131)',
        '--color-accent': 'rgb(255, 113, 131)',
    },
    '深色宿主缺 surface/fill': {
        '--color-text-primary': 'rgba(242, 242, 244, 0.92)',
        '--color-primary': 'rgb(255, 113, 131)',
        '--color-accent': 'rgb(255, 113, 131)',
    },
}
for (const [name, vars] of Object.entries(themeCases)) {
    const props = { ...vars }
    const win = {
        document: { documentElement: { style: { setProperty: (k, v) => { props[k] = v } } } },
        getComputedStyle: () => ({ getPropertyValue: (k) => props[k] || '' }),
        QqIcon: () => '',
    }
    win.window = win
    runInNewContext(comp, win)
    win.QqUI.applyTheme()
    const surfaces = ['--bg', '--surface', '--fill', '--raised']
    const minSurface = Math.min(...surfaces.map((k) => contrast(props[k], props['--text'])))
    const minMuted = Math.min(...['--text-2', '--text-3'].map((k) => contrast(props[k], props['--bg'])))
    const solidFg = contrast(props['--solid'], props['--on-brand'])
    const accentBg = contrast(props['--accent'], props['--bg'])
    check(`主题「${name}」表面与主文字对比 ≥ 4.5`, minSurface >= 4.5, minSurface.toFixed(2))
    check(`主题「${name}」次级文字与底色对比 ≥ 4.5`, minMuted >= 4.5, minMuted.toFixed(2))
    check(`主题「${name}」实心按钮前景对比 ≥ 4.5`, solidFg >= 4.5, solidFg.toFixed(2))
    check(`主题「${name}」强调色与底色对比 ≥ 4.5`, accentBg >= 4.5, accentBg.toFixed(2))
}

/* 顶栏与层级 */
present('brand 用 icon.svg', /class="brand-logo"\s*><img\s+src="\.\.\/icon\.svg"/, html)
absent('移除旧内联 circle logo', /<circle[^>]*fill="#e60026"/, html)
absent('移除 brand sub 标签与圆点', /class="sub"|class="dot"/, html)
check('顶栏账号胶囊含头像、昵称与 VIP 档位',
    /id="acct-user"/.test(html) && /user-avatar/.test(html) && /user-vip/.test(html) && /vipStatus === 'vip'/.test(js))
check('QQ 与微信双扫码登录入口',
    /id="btn-login-qq"/.test(html) && /id="btn-login-wx"/.test(html) &&
    /id="btn-login-qq-main"/.test(html) && /id="btn-login-wx-main"/.test(html) &&
    /qq:loginStart', \{ type: type \}/.test(js))
absent('顶栏移除同步/历史/待添加计数按钮', /btn-bindings|btn-history|btn-pending-head|head-pending-count/, html + js)
check('顶层两 Tab：歌单 / 导入记录', /id="tab-playlists"/.test(html) && /id="tab-records"/.test(html) && /function setMainTab/.test(js))
check('歌单 Tab 左右布局且左栏收窄',
    /class="cols"[\s\S]*class="left-pane"[\s\S]*class="right-pane"/.test(html) &&
    /grid-template-columns:\s*minmax\(200px,\s*27%\)\s+minmax\(0,\s*73%\)/.test(css))
check('左栏两 Tab：我的 / 发现', /id="sub-user"[^>]*>我的<\/button>/.test(html) && /data-sub="discover"/.test(html) && /function setSubTab/.test(js))
check('右栏唯一歌单详情实例', (html.match(/id="detail-content"/g) || []).length === 1 && /function openPlaylist/.test(js) && /show\('detail-content', true\)/.test(js))
check('用户歌单三分组', ['用户喜欢歌单', '用户创建的歌单', '用户收藏的歌单'].every((s) => js.includes(s)) && /qq:playlists/.test(js))
check('后端按 opType 拆分用户歌单三分组', /fetchUserPlaylistGroups/.test(source) && /opType === 5/.test(source))
check('发现输入框双语义：搜索歌单 + 分享链接', /id="discover-query"/.test(html) && /qq:searchPlaylists/.test(js) && /qq:playlistDetail/.test(js) && /parsePlaylistId/.test(js))
check('发现曲风预览与加载更多', /id="hot-tags"/.test(html) && /qq:discoverCategories/.test(js) && /qq:discoverPlaylists/.test(js) && /btn-preview-more/.test(js))
check('hot-tags 支持点击选择与取消选择', /S\.discoverMode === 'cat' && S\.cat === cat\)\s*S\.cat = '全部'/.test(js))
check('勾选即加入已选择，无行内待添加按钮', /function toggleRows/.test(js) && /renderTray\(\)[\s\S]{0,80}syncTrackRows\(\)/.test(js) && !/data-add-one/.test(html + js))

/* 2. 移除收藏到 QQ 音乐 / 整单选中 */
absent('详情移除「收藏到 QQ 音乐」', /btn-subscribe|收藏到 QQ 音乐|qq:subscribePlaylist/, html + js)
absent('详情移除「整单选中」', /btn-join-all|整单选中|qq:playlistAllTracks|function selectWhole/, html + js)
check('歌曲筛选与选择操作', /track-search/.test(html) && /btn-select-visible/.test(html) && /btn-invert/.test(html) && /btn-clear/.test(html))
present('钻取请求带分页参数', /qq:playlistTracks['"],\s*\{\s*id:[^}]*offset:[^}]*limit:/, js)
check('分页加载更多', /btn-tracks-more/.test(html))
check('同步关系文案：与【选择器】建立同步关系', /<span>与<\/span>[\s\S]*id="bind-picker"[\s\S]*<span>建立同步关系<\/span>/.test(html))
check('同步关系文案：已绑定与 xxx 的同步关系', /已绑定与\s*<span class="bound-target">[\s\S]*id="sync-bound-name"[\s\S]*<\/span>\s*的同步关系/.test(html))
check('同步目标选择器与绑定展示均带图片', /SelectPicker\.prototype\.setThumb/.test(comp) && /this\.setThumb\(p\.pic\)/.test(comp) &&
    /id="bind-thumb"/.test(html) && /id="sync-bound-cover"/.test(html) && /\$\('sync-bound-name'\)\.textContent = \(t && t\.name\) \|\| b\.targetName/.test(js))
check('同步仍支持立即同步与解绑', /btn-sync-one/.test(html) && /btn-unbind/.test(html) && /仅补新增，不删除已导入歌曲/.test(html))
check('同步目标选择器与导入目标解耦', /id="target-picker"/.test(html) && /id="bind-picker"/.test(html))

/* 3. 选择明细：歌曲图片 + x 图标按钮 */
check('选择明细每行显示歌曲图片', /tray-detail'\)\.innerHTML[\s\S]{0,200}UI\.cover\(item\.song\.pic\)/.test(js))
check('选择明细移除按钮为 x 形图标按钮', /UI\.iconBtn\(\{ icon: 'x', action: 'remove'/.test(js) && /\[data-remove\]/.test(js))
present('图标按钮样式', /\.ui-icon-btn\s*\{/, css)

/* 4 & 5. 导入目标选择器 */
check('移除 target-input 默认值', !/id="target-input"[^>]*value=/.test(html) && !/\$\('target-input'\)\.value = 'QQ音乐歌单'/.test(js))
check('搜索状态恒含「新建：xxx」选项', /if \(this\.mode === 'editable' && q\)/.test(comp) && /data-pick-new="1"/.test(comp) && /return '新建：' \+ q/.test(js))
check('选择器选中后显示图片 + 名称',
    /SelectPicker\.prototype\.setThumb/.test(comp) && /this\.setThumb\(p\.pic\)/.test(comp) &&
    /id="target-thumb"/.test(html) && /targetPicker\.setThumb\(hit \? hit\.pic : ''\)/.test(js))
check('本地歌单封面可转换为 asset.localhost URL',
    /function toAssetUrl/.test(comp) && /decodeURIComponent/.test(comp) &&
    /http:\/\/asset\.localhost\//.test(comp) && /UI\.toAssetUrl/.test(js))

/* 6. 歌曲列表滚动条 */
check('歌曲列表细滚动条（webkit + firefox）',
    /\.scroll,\s*\.track-rows[\s\S]*?scrollbar-width:\s*thin/.test(css) &&
    /\.track-rows::-webkit-scrollbar-thumb/.test(css) && /scrollbar-color/.test(css))

/* 7. 底部状态栏布局 */
check('底部「导入到 + 选择器 + 确定 + 清空」',
    /<span>导入到<\/span>/.test(html) && /id="target-picker"/.test(html) &&
    /<button id="btn-import"[^>]*>确定<\/button>/.test(html) && /id="btn-tray-clear"/.test(html))
absent('移除「导入到 leafy」按钮', /导入到 leafy/, html + js)
check('底部状态栏显示「已选择」', /<section id="tray"/.test(html) && /class="tray-title">已选择/.test(html) && /tray-count/.test(html) && /tray-sources/.test(html))
check('详情文字按钮位于 tray-title 内', /class="tray-title">[\s\S]*<button id="btn-tray-expand" class="text-btn"[\s\S]*>详情<\/button>[\s\S]*<\/span>/.test(html))
check('抽屉带展开过渡且高度可调整',
    js.includes('expanded: false') && js.includes("classList.toggle('open', S.expanded)") &&
    css.includes('transition: height') && html.includes('id="tray-resizer"') && js.includes('function initDrawerResizer'))
check('收起态即可编辑/搜索导入目标', /<div class="tray-head">[\s\S]*id="target-picker"[\s\S]*id="tray-expanded"/.test(html) && /id="target-input"\s+class="picker-input"\s+type="text"/.test(html) && /aria-controls="target-menu"/.test(html))
check('已选择按来源分组、明细可移除与清空', /function pendingGroups/.test(js) && /function pendingSources/.test(js) && /data-remove/.test(js) && /btn-tray-clear/.test(html))
check('导入提交曲目明细与多来源', /qq:importStart['"],\s*\{\s*songs:\s*songs,\s*sources:\s*sources/.test(js))
check('导入后清空已选择', /S\.pending\s*=\s*\[\]/.test(js))
check('进度明细展示所有后端字段', ['added', 'failed', 'total', 'reasons', 'playlistName'].every((k) => js.includes(`p.${k}`)))
absent('结果不再自动 2.5s 跳走', /setTimeout[\s\S]{0,80}2500/, js)
absent('移除旧目标 select / 独立搜索与命名输入', /id="target-select"|id="target-search"|id="custom-name"/, html + js)

/* 8. 按钮过渡与 toggle 旋转方向 */
const buttonRule = (css.match(/button\s*\{[\s\S]*?\}/) || [''])[0]
check('按钮无缩放/位移过渡',
    /background-color/.test(buttonRule) && !/transform|scale/.test(buttonRule) &&
    !/button:hover[^{]*\{[^}]*transform:/.test(css))
check('toggle 使用旋转状态', /\.picker-toggle \.bi\s*\{\s*transform-origin/.test(css) && /\.picker-toggle\.is-open \.bi\s*\{\s*transform:\s*rotate\(180deg\)/.test(css))
check('选择器图标统一收起朝下、展开朝上，与面板位置无关',
    /\.picker-toggle\.is-open \.bi\s*\{\s*transform:\s*rotate\(180deg\)/.test(css) &&
    !/\.picker-toggle\.dir-/.test(css) && !/classList\.add\('dir-'/.test(comp))

/* 9. Checkbox 组件 */
check('Checkbox 组件含原生输入、自绘方框与双状态图标',
    /function checkboxHtml/.test(comp) && /ui-check-input/.test(comp) && /ui-check-box/.test(comp) &&
    /icon\('check'[\s\S]*?chk-on/.test(comp) && /icon\('dash'[\s\S]*?chk-mix/.test(comp))
check('Checkbox 支持 checked / indeterminate / focus-visible',
    /\.ui-check-input:checked \+ \.ui-check-box/.test(css) &&
    /\.ui-check-input:indeterminate \+ \.ui-check-box/.test(css) &&
    /\.ui-check-input:focus-visible \+ \.ui-check-box/.test(css))

/* 记录、动效与数据契约 */
check('导入记录 Tab 含历史与同步两区', /id="view-records"/.test(html) && /id="rec-history"/.test(html) && /id="rec-bindings"/.test(html) && /function setRecTab/.test(js))
check('导入历史与失败项重试', /qq:importHistory/.test(js) && /qq:importRetry/.test(js))
check('历史支持多来源展示', /h\.sources/.test(js))
check('单向同步绑定与水位', /qq:bindSync/.test(js) && /qq:unbindSync/.test(js) && /qq:syncNow/.test(js))
check('内部容器滚动', /id="sub-view-user"[^>]*scroll/.test(html) && /id="preview-list"[^>]*scroll/.test(html) && /id="right-body"[^>]*scroll/.test(html) && /class="track-rows"/.test(html) && /class="tray-detail scroll"/.test(html))
check('动效与减弱动效适配', /@keyframes\s+fade-up/.test(css) && /@keyframes\s+pop-in/.test(css) && /prefers-reduced-motion/.test(css))
check('窄屏退化为单栏', /@media\s*\(max-width:\s*720px\)/.test(css))
check('动态文本转义', /function esc\(s\)/.test(comp) && /esc\(p\.name\)/.test(js))
check('调用真数据 action', [
    'qq:getStatus', 'qq:loginStart', 'qq:playlists', 'qq:searchPlaylists', 'qq:playlistTracks',
    'qq:hostPlaylists', 'qq:discoverCategories', 'qq:discoverPlaylists',
    'qq:playlistDetail', 'qq:importStart', 'qq:importCancel',
    'qq:importHistory', 'qq:importRetry', 'qq:bindings', 'qq:bindSync', 'qq:unbindSync', 'qq:syncNow',
].every((a) => js.includes(a)))
check('订阅后端推送', ['qq:loginState', 'qq:accountUpdated', 'qq:importProgress'].every((a) => js.includes(`sdk.on('${a}'`)))
absent('无内置示例数据', /PLAYLISTS\s*=|DEMO_TRACKS|界面预览 · 数据待接入/, js)

/* v8：布局与交互细化 */
const block = (selector) => {
    const i = css.indexOf(selector + ' {')
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}
check('1. pl-head 无过渡动画', !/animation:/.test(block('.pl-head')))
check('2. 选择器菜单挂到 body 并按真实高度定位',
    /root\.document\.body\.appendChild\(this\.menu\)/.test(comp) &&
    /this\.menu\.hidden = false[\s\S]{0,120}this\.menu\.scrollHeight/.test(comp) &&
    /this\.menu\.style\.maxHeight/.test(comp) &&
    /!e\.target\.closest\('\.picker'\) && !e\.target\.closest\('\.picker-menu'\)/.test(js))
check('3. 滚动条仅保留滑块、无上下按钮',
    /\*::-webkit-scrollbar-button\s*\{\s*display:\s*none/.test(css))
check('6. 账号区无边框/背景，头像带阴影',
    /\.account-pill\s*\{[\s\S]*?border:\s*none;\s*background:\s*transparent;\s*box-shadow:\s*none/.test(css) &&
    /\.account-pill > img\s*\{[\s\S]*?box-shadow:/.test(css))
check('7. 左栏与预览列表可滚动（同源 .scroll 修复）',
    /\.scroll\s*\{\s*overflow-y:\s*auto;\s*min-height:\s*0;\s*\}/.test(css) &&
    /id="sub-view-user" class="sub-pane scroll"/.test(html) && /id="preview-list" class="scroll"/.test(html) &&
    /id="right-body" class="scroll"/.test(html) && /id="rec-body" class="scroll"/.test(html))
check('8. 歌曲行整行可点并阻止默认重复切换',
    /row\.className = 'item clickable'/.test(js) &&
    /e\.target\.closest\('\[data-idx\]'\)[\s\S]{0,120}e\.preventDefault\(\)/.test(js) &&
    /toggleRows\(\[row\]\)/.test(js) &&
    /\.item\.clickable\s*\{\s*cursor:\s*pointer/.test(css))
check('8. 歌单详情容器去 border + background 卡片感',
    ['pl-head', 'sync-bar', 'track-tools', 'track-rows'].every((s) => {
        const b = block('.' + s)
        return b && !/border:\s*1px solid/.test(b) && !/background:/.test(b) && !/box-shadow:/.test(b)
    }) && /border-bottom:\s*1px solid var\(--divider\)/.test(block('.pl-head')))

/* v9：详情交互、唯一标识与选择器细化 */
const importSrc = await read('src/playlist-import.ts')
check('v9-1. 详情按钮无展开图标且展开态文字为收起',
    /<button id="btn-tray-expand" class="text-btn"[^>]*>详情<\/button>/.test(html) &&
    /\$\('btn-tray-expand'\)\.textContent = S\.expanded \? '收起' : '详情'/.test(js) &&
    !/exp-ico/.test(html + css + js))
check('v9-2. 详情面板可拖动调整高度',
    /id="tray-resizer"/.test(html) &&
    /#tray-expanded\.dragging\s*\{\s*transition:\s*none/.test(css) &&
    /cursor:\s*ns-resize/.test(css) &&
    js.includes("handle.addEventListener('mousedown'") &&
    js.includes('S.drawerHeight = Math.max(100, Math.min(') &&
    /\$\('tray-expanded'\)\.style\.height = S\.expanded \? S\.drawerHeight \+ 'px' : '0px'/.test(js))
check('v9-3. 移除 tray-summary', !/tray-summary/.test(html + css + js))
check('v9-4. 已选择按歌曲唯一标识记录，跨歌单重复歌被标记',
    /function songIdentity\(song\)/.test(js) &&
    /function pendingKey\(song\)\s*\{\s*return songIdentity\(song\)\s*\}/.test(js) &&
    /byKey\[pendingKey\(s\)\]/.test(js) &&
    /var dup = Boolean\(item && String\(item\.sourceId\) !== curId\)/.test(js) &&
    /row\.classList\.toggle\('dup', dup\)/.test(js) &&
    /<span class="dup-tag" hidden>/.test(js) &&
    /\.dup-tag\s*\{/.test(css) &&
    /const unique = new Map<string, leafy\.Plugin\.Song>\(\)/.test(importSrc))
check('v9-5. 选择器无过渡动画且菜单与选择器等宽',
    !/animation:\s*pop-in/.test(block('.picker-menu')) &&
    /transition:\s*none/.test(block('input.picker-input')) &&
    /transition:\s*none/.test(block('.picker-toggle')) &&
    !/transition:/.test(block('.picker-toggle .bi')) &&
    /var width = r\.width/.test(comp))
check('v9-6. 搜索栏/标签/头部固定，仅 preview-list 滚动',
    html.includes('id="sub-view-discover" class="sub-pane" hidden') &&
    html.includes('<div class="discover-fixed">') &&
    html.includes('<div id="preview-list" class="scroll">') &&
    /\.discover-fixed\s*\{\s*flex:\s*none/.test(css) &&
    /#preview-list\s*\{\s*flex:\s*1;\s*min-height:\s*0/.test(css))
check('v9-7. 歌单详情支持 Ctrl+A / Ctrl / Shift 多选',
    /e\.ctrlKey \|\| e\.metaKey[\s\S]{0,80}'a'/.test(js) &&
    /toggleRows\(vis, true\)/.test(js) &&
    /e\.shiftKey/.test(js) &&
    /closest\('input\[type=text\], input\[type=search\], textarea, \[contenteditable\]'\)/.test(js) &&
    /vis\.slice\(Math\.min\(anchorPos, pos\), Math\.max\(anchorPos, pos\) \+ 1\)/.test(js) &&
    /S\.anchorIdx = Number\(row\.getAttribute\('data-idx'\)\)/.test(js))
check('v9-8. 选择器输入内边距不被低特异性规则覆盖（图标与文字不重叠）',
    /input\.picker-input\s*\{\s*width:\s*100%;\s*padding:\s*5px 30px 5px 9px/.test(css) &&
    /\.picker-thumb\s*\{[\s\S]*?left:\s*4px[\s\S]*?width:\s*20px/.test(css))
check('v9-9. 选择器展开显示全部歌单，不按输入过滤',
    !/\.filter\(function \(p\)/.test(comp) &&
    /html \+= this\.options\.length\s*\?\s*this\.options\.map/.test(comp) &&
    /if \(this\.mode === 'editable' && q\)/.test(comp))

/* v10：不可选文字、按需留图占位、列表底部加载更多、中性行色 */
check('v10-1. 非必要文字不可划选，输入与错误文案可复制',
    /body\s*\{\s*user-select:\s*none;\s*-webkit-user-select:\s*none;\s*\}/.test(css) &&
    /input,\s*textarea,\s*#error-text,\s*\.reason-list\s*\{\s*user-select:\s*text/.test(css))
check('v10-2. 选择器无图时移除 has-thumb 与左占位',
    /this\.root\.classList\.toggle\('has-thumb', has\)/.test(comp) &&
    /\.picker\.has-thumb input\.picker-input\s*\{\s*padding-left:\s*30px/.test(css))
check('v10-3. 发现加载更多渲染在列表末尾且由列表事件委托',
    !/id="btn-preview-more"/.test(html) &&
    /listEl\.innerHTML = body \+[\s\S]{0,140}btn-preview-more/.test(js) &&
    /listEl\.scrollTop = top/.test(js) &&
    /e\.target\.closest\('#btn-preview-more'\)\)\s*\{\s*loadPreview\(false\)/.test(js))
check('v10-4. 歌单详情行三态均中性色且选中态优先于悬停',
    ['--row-hover', '--row-sel', '--row-sel-hover'].every((v) => css.includes(v) && comp.includes(`set('${v}'`)) &&
    /\.item\.clickable:hover\s*\{\s*background:\s*var\(--row-hover\)/.test(css) &&
    /\.item\.sel\s*\{\s*background:\s*var\(--row-sel\)/.test(css) &&
    /\.item\.sel\.clickable:hover\s*\{\s*background:\s*var\(--row-sel-hover\)/.test(css) &&
    !/\.item\.sel\s*\{\s*background:\s*var\(--tint\)/.test(css))

/* v11：checkbox 单一触发、pl-head 整单导入 */
check('v11-1. 歌曲行不再用 label 包裹且 checkbox 不自行接收指针点击',
    /var row = document\.createElement\('div'\)/.test(js) &&
    !/createElement\('label'\)/.test(js) &&
    /\.ui-check-input\s*\{[\s\S]*?pointer-events:\s*none/.test(css) &&
    !/label:hover > \.ui-check-input/.test(css) &&
    /\.item\.clickable:hover \.ui-check-box\s*\{\s*border-color:\s*var\(--accent\)/.test(css))
check('v11-2. pl-head 增加「添加到leafy」按钮（无图标），走 qq:importPlaylist 恒新建',
    /<div class="pl-head">[\s\S]*?<button id="btn-import-playlist"[^>]*>添加到leafy<\/button>[\s\S]*?<\/div>/.test(html) &&
    !/data-icon="download"/.test(html) &&
    /\.pl-head \.btn\s*\{\s*flex:\s*none/.test(css) &&
    /\$\('btn-import-playlist'\)\.addEventListener\('click', startWholeImport\)/.test(js) &&
    /function startWholeImport\(\)[\s\S]*?req\('qq:importPlaylist', \{\s*info: \{/.test(js) &&
    /function syncActionButtons\(\)[\s\S]*?btn-import-playlist'\)\.disabled = !S\.current \|\| busy/.test(js))

/* v12：同步绑定封面空引用根治、骨架屏、按钮文案与 checkbox 居中 */
check('v12-1. sync-bound 封面 img 存在且 setImg 有空值守卫',
    /id="sync-bound-cover"><img id="sync-bound-img"/.test(html) &&
    /\.bound-target \.cover img\s*\{\s*position:\s*absolute/.test(css) &&
    /setImg\(\$\('sync-bound-img'\)/.test(js) &&
    !/sync-bound-cover'\)\.querySelector\('img'\)/.test(js) &&
    /function setImg\(el, url\)\s*\{\s*if \(!el\) return/.test(js))
check('v12-2. 歌单列表、歌单详情、导入记录加载中显示骨架屏',
    /@keyframes sk-shimmer/.test(css) && /\.sk\s*\{[\s\S]*?animation:\s*sk-shimmer/.test(css) &&
    /function skeleton\(kind, n\)/.test(js) &&
    /S\.groupsLoading\s*=\s*true;\s*renderUserGroups\(\)/.test(js) &&
    /if \(S\.groupsLoading\)[\s\S]*?skeleton\('pl', 3\)/.test(js) &&
    /if \(reset\)\s*\$\('preview-list'\)\.innerHTML = skeleton\('pl', 6\)/.test(js) &&
    /if \(reset && S\.tracks\.length === 0\)\s*\$\('track-rows'\)\.innerHTML = skeleton\('track', 8\)/.test(js) &&
    /if \(S\.historyLoading\)\s*\{\s*\$\('history-rows'\)\.innerHTML = skeleton\('card', 2\)/.test(js) &&
    /if \(S\.bindingsLoading\)\s*\{\s*\$\('binding-rows'\)\.innerHTML = skeleton\('card', 2\)/.test(js))
check('v12-3. checkbox 勾号居中微调',
    /\.ui-check-box \.bi\s*\{\s*[\s\S]*?transform:\s*translate\(-?\.2px,\s*\.6px\)/.test(css))

/* v13：无封面时使用与宿主一致的双圆环唱片占位 */
check('v13. 无封面显示双圆环唱片占位（对齐宿主 Cover.tsx）',
    /function discPlaceholder\(\)[\s\S]*?viewBox="0 0 24 24"[\s\S]*?<circle cx="12" cy="12" r="10"\/>[\s\S]*?<circle cx="12" cy="12" r="3"\/>/.test(comp) &&
    /discPlaceholder\(\) \+ imgTag\(url\)/.test(comp) &&
    /\.cover \.disc-rings\s*\{\s*display:\s*block;\s*width:\s*55%;\s*height:\s*55%/.test(css) &&
    /UI\.discPlaceholder\(\)/.test(js) &&
    !/icon\('music-note', \{ size: 22 \}\)/.test(js))

/* v14：导入记录显示跳过首数 */
check('v14. 结果条与历史记录展示跳过首数',
    /id="result-skipped"/.test(html) &&
    /\$\('result-skipped'\)\.textContent = String\(p\.skipped \|\| 0\)/.test(js) &&
    /' 首 · 跳过 ' \+ \(h\.skipped \|\| 0\) \+ ' 首 · 失败 '/.test(js) &&
    /b\.lastResult\.skipped \? ' · 跳过 ' \+ b\.lastResult\.skipped \+ ' 首'/.test(js))

/* v15：清除导入记录、导入后即时刷新选择器、整单使用源歌单信息 */
const viewSrc = await read('src/settings-view.ts')
check('v15-1. 导入记录支持全部清除',
    /id="btn-clear-history"/.test(html) &&
    /function syncHistoryClearBtn\(\)/.test(js) &&
    /\$\('btn-clear-history'\)\.addEventListener\('click', function \(\) \{[\s\S]*?req\('qq:clearHistory'\)\.then\(loadHistory\)/.test(js) &&
    /clearHistory\(\): void \{\s*this\.saveHistory\(\[\]\)/.test(importSrc) &&
    /ctx\.view\.handle\('qq:clearHistory'/.test(viewSrc))
check('v15-2. 导入完成后即时刷新选择器，但不改写当前选择',
    /loadBindings\(\); loadHistory\(\); loadTargets\(\)/.test(js) &&
    !/wasNewTarget/.test(js) && !/selectExisting\(created\)/.test(js))
check('v15-3. 整单导入使用源歌单名称/封面/描述等信息',
    /info: \{[\s\S]*?description: S\.current\.description, creator: S\.current\.creator,[\s\S]*?tags: S\.current\.tags, trackCount: S\.current\.trackCount/.test(js) &&
    /importWholePlaylist\(info: ImportPlaylistInfo\): Promise<void>/.test(importSrc) &&
    /description: target\.description[\s\S]*?pluginPlaylistId: target\.pluginPlaylistId[\s\S]*?meta: target\.meta/.test(importSrc) &&
    /info\.description \? \{ description: info\.description \}/.test(importSrc) &&
    /Object\.keys\(meta\)\.length \? \{ meta \}/.test(importSrc))
check('v16-1. 整单导入恒新建，不读取选择器；攒歌导入才读选择器',
    /function startWholeImport\(\)[\s\S]*?req\('qq:importPlaylist', \{\s*info: \{[\s\S]*?\},\s*\}\)/.test(js) &&
    !/target: S\.targetId/.test(js.slice(js.indexOf('function startWholeImport'), js.indexOf('function startRetry'))) &&
    /req\('qq:importStart', \{ songs: songs, sources: sources, target: target \}\)/.test(js) &&
    /startImport\(S\.pending\.map\(function \(item\) \{ return item\.song \}\), pendingSources\(\), targetConfig\(\)\)/.test(js))

const failed = checks.filter((c) => !c.pass)
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`)
console.log(`\n${checks.length - failed.length}/${checks.length} passed`)
process.exit(failed.length ? 1 : 0)
