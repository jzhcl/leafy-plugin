# leafy-plugin

自己实现的 leafy 音源插件集合。对标 magpie community 的 `packages/<plugin>/`：每个插件目录**自包含**，复制整个目录到 `%APPDATA%/leafy/plugins/<id>` 即可安装。

## 插件

| id | 目录 | 上游依赖 |
|---|---|---|
| `netease-cloud-music` | `packages/netease` | `@neteasecloudmusicapienhanced/api` **4.41.1**（精确锁） |

`plugins.json` 是索引，供将来的宿主「安装插件」按钮读取。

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

## 已知边界（一期）

- `getSongLyric` 返回 `lyric / tlyric / rlyric` 文本；`klyric` 是原始 YRC 文本，leafy 契约要结构化逐字数组，二期解析后再返回。
- `supportQualities` 只按搜索结果能证实的 `h / sq / privilege.maxbr` 保守推断到 SQ，不虚标 Hi-Res / Master。
- 未登录或版权受限时 `getSongLink` 返回 `null` 是合法结果，探针不伪断言一定有 URL。
- 登录 / `page.html` 设置页、宿主安装按钮均为二期。
