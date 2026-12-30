# leafy-plugin

自己实现的 leafy 音源插件集合。对标 magpie community 的 `packages/<plugin>/`：每个插件目录**自包含**，复制整个目录到 `%APPDATA%/leafy/plugins/<id>` 即可安装。

## 插件

| id | 目录 | 上游依赖 |
|---|---|---|
| `netease-cloud-music` | `packages/netease` | `@neteasecloudmusicapienhanced/api` **4.41.1**（精确锁） |
| `qq-music` | `packages/qq-music` | `axios` **1.9.0**（协议层自实现，无上游 API 包） |
| `kugou-music` | `packages/kugou` | 无运行时依赖（Node 内置 `fetch` / `crypto` / `zlib`）；协议层自实现（签名 / 请求口径对齐 MakcRe/KuGouMusicApi，MIT） |
| `soda-music` | `packages/soda` | `qrcode-generator` 2.0.4（仅用于本地生成登录二维码）；协议层自实现（接口口径对齐 qishui-api / music-lib / libresoda / MeloX） |
| `musicdl-link` | `packages/musicdl-link` | 无运行时依赖（Node 内置 `fetch`）；移植 `musicdl` 2.14.2 的 QQ / 网易云第三方取链解析器 |

`plugins.json` 是索引，供将来的宿主「安装插件」按钮读取。

`musicdl-link` 不注册命令，只声明两个 provider（`qq-music` / `netease-cloud-music` 的 `getSongLink` 增强）：
宿主 `getSongLink` 链先调它，拿不到就回落源插件的官方取链；取链口径与实测见
`packages/musicdl-link/docs/implementation-notes.md`。

`kugou-music` 是标准版身份（appid=1005）自实现协议：匿名可搜索 / 歌词 / 评论 / 榜单 / 推荐，但**完整播放链接必须登录**（普通账号 128k，VIP 才有高音质）；未登录只能拿到 `priv_url` 的高潮片段试听（`isTrial`）。酷狗音频 CDN 不支持 https，`getSongLink` 返回源站 http 链接。口径与坑见 `packages/kugou/docs/implementation-notes.md`。

`soda-music` 实现（14 条命令：搜索 / 联想 / 热搜 / 取链 / 歌词 / 评论 3 条 / 推荐 4 条 / 榜单 2 条 + 设置页「账号与歌单」）：
匿名可搜、可看逐字歌词、评论、推荐、榜单；**免费曲能拿到整曲**（Standard/HQ m4a，SQ 为 flac，Hi-Res 无流退 SQ）；
**VIP 曲匿名只有约 30s 试听**（`isTrial` + 原曲时间轴 `trial` 区间）——完整 VIP 流要登录 Cookie + 官方客户端原生组件生成的逐请求 `x-helios`/`x-medusa` 签名，纯 Node 算不出，本插件不伪造。汽水没有公开的楼中楼回复接口（`group_type=1` 只回根评论），因此不声明 `getSongCommentReplies` / `getSongRecentHotComments`，并且**不映射 `replyCount`**（避免宿主显示必然失败的回复入口）；评论里的 `[心]`、`[666]` 等是源站直接返回的文本 token，响应里没有表情图片资源；带图评论的 `image_list` 已映射到 `images`，图片与表情包按源站 URL 参数区分（`sc=image` 图片 / `s=sticker_comment` 贴图 `sticker`）。设置页支持扫码登录（passport，二维码内容用服务端 `qrcode_index_url` 原样；命中 2046 二次验证且服务端给短信通道时，页面内直接发短信验证码并输码完成）与「我的歌单」导入。取链交付的是插件进程内本地代理地址（`http://127.0.0.1:<port>/s/...`）：汽水音频 CDN 按 Referer 防盗链，WebView 的 `<audio>` 直连带页面 Referer 会被 403；代理转发时不带 Referer 并透传 Range。口径与坑见 `packages/soda/docs/implementation-notes.md`。

## 依赖与安装

- 安装动作 = 复制插件目录 + 在该目录执行 `npm i --omit=dev`（将来的宿主设置页按钮做这两步；当前手动执行等价）。
- **不要用 pnpm workspace 管插件依赖**：pnpm 的 `node_modules/<pkg>` 是指向 store 的符号链接，复制目录会断链；npm i 生成实体目录。
- 插件进程是系统 Node（v22 实测），入口 `.mjs` 用 `createRequire` 按需加载 CJS 包内的 `module/*.js`，不加载整包 `main.js`、不起 HTTP 服务。
- 依赖要求 Node >= 20（jsdom 24 / yargs 18 / music-metadata 11）。

## 探针

```bash
cd packages/netease
npm i
node dev/run.mjs                # 5 个命令 × 两段式（无 cookie / 带 cookie）
NCM_COOKIE='...' node dev/run.mjs   # 提供登录 cookie 后跑 authed 段，否则明确 SKIP（不计 PASS）
node dev/contract.mjs           # 用 leafy 的 PluginInstance 走真实宿主加载链路
```

`ncm.mjs` 的 bootstrap 会写 `os.tmpdir()/anonymous_token` 与 `xeapi_public_key`（api-enhanced 的服务端初始化靠 app.js 生成，按需加载必须补上；这两个文件是全局共享的）。

```bash
cd packages/kugou
node dev/run.mjs        # 两段式（匿名段必跑；authed 段需 KUGOU_CREDENTIAL，否则 SKIP）
node dev/login-qr.mjs   # 人工扫码拿 KUGOU_CREDENTIAL（二维码 PNG 写到系统临时目录并打印路径）
node dev/contract.mjs   # 用 leafy 的 PluginInstance 走真实宿主加载链路
node dev/verify-page.mjs
```

```bash
cd packages/soda
node dev/run.mjs        # 单段真网测试（8 个套件：搜索/联想/热搜/取链/歌词/元数据/评论/推荐榜单）
node dev/contract.mjs   # 用 leafy 的 PluginInstance 走真实宿主加载链路
```

```bash
cd packages/musicdl-link
node dev/run.mjs        # 纯函数单测（档位/探针/链调度）+ 真网取链（QQ / 网易云）
node dev/contract.mjs   # 用 leafy 的 PluginInstance 校验 provider 声明、注册与调用形状
```

## 已知边界（一期）

- `getSongLyric` 返回 `lyric / tlyric / rlyric` 文本；`klyric` 是原始 YRC 文本，leafy 契约要结构化逐字数组，二期解析后再返回。
- `supportQualities` 只按搜索结果能证实的 `h / sq / privilege.maxbr` 保守推断到 SQ，不虚标 Hi-Res。
- `getSongLink` 成功返回 `SongLink`（`isTrial / trial / quality / expiresIn / url`）；未登录或版权受限时按契约 throw，不再返回 `null`。
- 命令失败一律 throw：`ctx.sdk.errors` 提供 `BadRequest / RequireLoginError / RequireVIPError / NetworkError / UnavailableError`，`message` 直接作为用户提示文案；成功直接返回业务数据。
- 登录、歌单导入、偏好设置与宿主安装按钮均为二期。

## 自定义页面

`page.html` 由 `plugin.json` 的顶层 `page: true` 声明，宿主在插件详情页以 modal（960×680 上限）里的 `sandbox="allow-scripts"` iframe 加载。**宿主已提供 modal 外壳，iframe 就是内容区**：页面不再画第二层对话框，也不做侧栏 / 多页 / 统计卡那类应用外壳，只排「标题行 + 单列主体 + 动作条」。

主体是两块：账号（loading / guest / 扫码 waiting·scanned·expired / user）与用户数据导入（未登录 / 歌单列表 / 歌单详情勾选 / 导入进度），状态都在同一屏内切换，槽位结构参考老项目 `settings.html`。

宿主在 iframe 加载时**注入主题变量**（`--color-*`，写到页面 `:root`），并**提供页面 ⇄ 插件后端的双向通信桥**（`sdk.js`，每个插件包内一份），因此：

- 页面颜色一律用宿主变量（`var(--color-page, 兜底)`），随宿主主题切换自动适配，不带自己的亮暗色板；
- 页面仍是单文件自包含（内联 CSS / JS），唯一例外是通信用的 `<script src="./sdk.js">`；
- 不写死版本号，也不直接用 `localStorage` / `fetch` / `window.parent`；iframe 是 opaque origin，这些不可用。与后端的交互一律走 `sdk`；
- 通信 API：
  - `sdk.handle(action, handler)` —— 处理后端 `ctx.view.request` 发来的请求；
  - `sdk.request(action, payload)` —— 主动请求后端（对应 `ctx.view.handle`），`Promise<Result<T>>`；
  - `sdk.on(action, handler)` —— 订阅后端 `ctx.view.send` 的单向推送（状态变化 / 进度）。
  - Result 统一 `{success:true,value} | {success:false,error}`，由 sdk.js 构造；
- 标题栏不放关闭 ×（宿主不接页面消息，点了关不掉），关闭走 ESC / 点蒙层。

已安装的旧实例不会自动刷新已安装清单里的 `page` 字段，本地验收需重新安装或更新一次插件。
