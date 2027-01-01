# 网易云音乐插件实现说明（0.1.1）

本文件只记**从插件代码里读不到的东西**：宿主硬约束、产品边界、被推翻过的中间态、踩过的坑与实测口径。函数流程、字段清单、具体像素值随代码漂移，不在此列。

## 一、宿主与入口硬约束

- 宿主 `plugin-host/plugins.mjs` 写死以插件根 `page.html` 作为自定义页入口，且 iframe 为 `sandbox="allow-scripts"` 的 opaque origin：没有 `localStorage`、网络请求、外链与麦克风。根 `page.html` 只能做同步跳转页，核心 UI 放 `view/`，通过 `../sdk.js`、`../icon.svg` 引根资源；所有能力走 `sdk.request`。
- 宿主 `lv:theme` 不保证注入 `--color-surface / --color-fill / --color-hover-weak / --color-border-weak / --color-tint-08`。深色硬编码 fallback 会与浅色文字混用导致整页不可读；须由 `NcmUI.applyTheme()` 在启动时和每次 `lv:theme` 以文字色亮度判定明暗、统一派生全部表面与前景，CSS `:root` 只放浅色安全值。
- 宿主歌单 `pic` 为 `file://` 本地路径，iframe 源为 `http://asset.localhost`，直接加载会被拒绝；须转成 `http://asset.localhost/<逐段编码路径>`。
- 宿主 `Context.mjs` 每次写 `ctx.storage` 都会 `JSON.stringify` 整个存储再 AES-GCM 加密。凭据与少量状态可放 `ctx.storage`；推荐结果、歌单详情等体积大且可再生的公开数据走 `ctx.dataDirPath` 自建 JSON 文件（原子写 `tmp + renameSync`）。
- 宿主 SDK 现已提供 `getPlaylistSongs` 与 `getSongIds`；`createPlaylist` 仍只落 `name / pic / description`，忽略插件传入的 `pluginPlaylistId / meta`，且 `playlists` 表对 `(plugin_id, plugin_playlist_id)` 有唯一索引。若要完整保留整单元信息或制定重复整单导入策略，需要宿主侧配合。
- 宿主检查更新读远端 raw main 的 `plugin.json.version` 与 `CHANGELOG.md`；发版须同步升 `plugin.json` / `package.json` / `package-lock.json`（根与 `packages[""]`）四处版本并 push 到 main，否则宿主检测不到新版本。
- 宿主在 WebView2 层已全局关闭原生右键菜单，插件页无需自行拦截 `contextmenu`；页面仍可自由实现自定义右键菜单。

## 二、产品边界与防倒退判据

- 插件只做 leafy 端做不到、且结果回流入 leafy 的事：登录、导入用户歌单、发现并导入他人分享歌单、歌单单向同步。不做年度听歌报告、心动模式/智能播放、听歌识曲、全量双向同步。
- 页面定为顶层「歌单 / 导入记录」；「歌单」左「我的 / 发现」+ 右唯一歌单详情，底部「已选择」。推翻过的中间态：双栏向导、上来源舞台 + 下「装配台」、两个 Tab 各带歌单详情、来源 pill + 舞台内详情。底部状态栏叫「已选择」，不叫「装配台」或「待添加」。
- **整单导入与攒歌导入语义必须分离**：「添加到leafy」恒以源歌单名称/封面等信息新建歌单，永不读目标选择器；只有进入歌单详情勾选或全选歌曲后点底部「确定」才读目标选择器。v15 自动选中新建歌单导致连续整单导入 A、B 时 B 被导入 A；v17 从 `importWholePlaylist(info)` 与 view action 层去掉 `target` 参数根治，不要让选择器状态回流进整单导入。
- 导入目标选择器不按输入过滤存量歌单，展开恒显示全部，输入时恒附「新建：xxx」；菜单挂 `document.body` 等宽并按真实 `scrollHeight` 钳制位置防止被 tray 裁剪；图标统一收起朝下、展开朝上；无图时选择器不留图片占位。
- 歌曲唯一标识为 `ncm:<pluginSongId>`，跨歌单打开详情时重复歌标记「已选」并显示来源。行点击统一走容器委托、checkbox `pointer-events: none`，避免 label 转发与行点击双触发抵消；Ctrl+A / Ctrl / Shift 选择仅在非文本输入控件中生效；全局 `user-select: none` 防止 Shift 连选划中文字。
- 行悬停、选中、选中并悬停用三档中性灰，选中态优先于悬停态；详情容器去 border + background 卡片感。按钮不做缩放过渡，展开图标用旋转。

## 三、0.1.1 缓存与日志口径

- 持久化缓存：推荐歌单 / 新歌推荐 / 排行榜 / 榜单前 3 首预览均 6 小时；每日推荐按北京时间 06:00 日切（有效期取写入时刻之后的第一个 06:00）；详情缓存绑定父级摘要 `at / expireAt`，父级刷新或过期即失效；失败只清内存项、不写盘。
- 登录态变化（扫码成功 803、`endSession`、`loseSession`）清除全部推荐缓存；`generation` 代际计数阻断清缓存后仍在途的旧登录态响应写回缓存。
- 自动同步定位为插件激活后延迟安排一次，不在 `setup` 中直接同步；3 小时冷却期内整个运行期不再安排；目标歌单不存在则放弃同步，不自动创建。任何同步完成（含「无新歌」）都刷新 `lastSyncAt`。
- 日志沿用宿主 `ctx.logger` 四级别（统一出口、无级别过滤）：命中/调度/去重明细用 `debug`，状态变化（含二维码过期、取消授权）用 `info`，异常与放弃用 `warn`。不输出凭据、`MUSIC_U` 或完整歌曲列表，uid 沿用脱敏形式。
- 注释按工程理念第七节：只留现在时态的持续约束、职责与分支机制；分隔线、bug 成因叙事、重构原因、变更警示与待验证状态一律不进代码，归本文件或 agent 记忆。

## 四、实测口径与参考

- 每日推荐每天北京时间 06:00 换当日快照（30~35 首）；推荐歌单与新歌推荐无固定刷新时刻，请求时推荐服务生成 + 短时缓存；排行榜按榜而异，以服务端 `updateFrequency / updateTime` 为准，不写死钟点。进程内 5 分钟快照只保证翻页一致，不是日切缓存。
- API 锁定 `@neteasecloudmusicapienhanced/api@4.41.1`；其官方 GitHub 仓库因版权原因归档，本机 `.workbuddy/archive` 保留 4.41.1 / 4.42.0 tarball。

## 五、验证与交付纪律

- 改动后需跑页面结构、组件、自动同步、view action 真网、宿主契约、真网命令套与推荐缓存探针；探针只能在仓库目录运行，安装目录因相对路径会报 `ERR_MODULE_NOT_FOUND`。
- 改版期不提交、不推送，先覆盖到 `%APPDATA%/leafy/plugins/netease-cloud-music`（覆盖前备份）供重启体验；用户确认后再提交发版。发版时不要覆盖用户在安装目录手改且未提交到仓库的 `README.md`。
