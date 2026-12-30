# musicdl-link 实现说明

把 `C:\Code\musicdl-master`（musicdl **2.14.2**）里 QQ 音乐 / 网易云音乐的「取直链」能力移植成 leafy 插件：
不注册命令，只注册两个 **provider**（`qq-music:getSongLink` / `netease-cloud-music:getSongLink`），
由宿主 `getSongLink` 链在目标插件自身命令**之前**调用，补上第三方源直链；拿不到就 throw，
宿主继续走源插件官方取链，因此不会让原本能播的歌变差。

## 一、宿主链路口径（先读懂再改）

依据 `leafy/plugin-host/api.js` 的 `planAttempts` / `executeAttempt` / `createSongLinkPolicy`：

| 事实 | 对插件的含义 |
|---|---|
| provider 企图（kind=provider, priority=0）排在目标插件自身命令（kind=target）之前 | 本插件先跑，结果直接参与仲裁 |
| 命中「完整 && 档位 >= 请求档位」立即短路，后面企图记 `not-attempted` | 报档**不能虚高**，否则会顶掉官方更高档的链接 |
| 未短路时全部跑完，policy：完整 > 试听；完整之间档位高者胜；同档保留先到 | 本插件可给低档完整链接（如 HQ）兜底，官方给 trial 时仍选本插件 |
| provider 抛错只记 failure，不阻断 target；最终失败取链尾（target）的错误 | 本插件无解直接 throw `UnavailableError`，错误文案通常不会露给用户 |
| provider handler 超时 30s | 插件内自设总预算 `TOTAL_BUDGET_MS = 6000`（解析器请求 4s、探针 2.5s） |

## 二、移植范围（2026-12-27 逐接口实测）

移植时逐条真网探测：**免费曲**（QQ `0024sLXg2BLCM3` / 网易云 `1357374736`）+ **VIP 曲**
（QQ `0039MnYb0qxYhV` / 网易云 `186016`），结果返回 URL 还要过探针（Range 取头看是否真音频）。

### 已移植（本机可用）

| 解析器 id | musicdl 出处 | 接口 | 实测（免费 / VIP） |
|---|---|---|---|
| `qq:xunhuisi` | `qq.py:249` `_parsewithxunhuisiapi` | GET `api.xunhuisi.store/API/QQMusic/Song.php?mid&type=json` → `music_url` | 免费回 C400 m4a（≈98k → Standard）；VIP 回 C600 m4a（194k → HQ） |
| `qq:cyapi` | `qq.py:301` `_parsewithcyapi` | GET `cyapi.top/API/qq_music.php?apikey&type=json&mid&quality=lossless` → `url` | 都回 M800 mp3（320k → HQ），**请求 lossless 也只给 M800**；偶发慢（>3s） |
| `ne:jfjt` | `netease.py:299` `_parsewithjfjtapi` | POST `dm.jfjt.cc/Song_V1` 表单 `{url, level, type}` → `data.url/level` | 免费：jymaster→jyeffect 81MB flac、hires→lossless 43MB flac、exhigh→9MB mp3、standard→3.6MB mp3，**自动降级**；VIP 空 url |
| `ne:qjqq` | `netease.py:404` `_parsewithqjqqapi` | POST `metings.qjqq.cn/Song_V1` 同表单 → `data.url/level` | 免费：任何 level 都回 exhigh（9MB mp3 → HQ）；VIP 空 url |
| `ne:xcvts` | `netease.py:545` `_parsewithxcvtsapi` | GET `api.xcvts.cn/api/music/163music?apiKey&id&br=999000` → `data.music` | 免费回 flac（无 level 字段 → 探针定 SQ）；VIP 空串 |

### 未移植（本机实测不可用，2026-12-27）

| 类型 | QQ（musicdl `qq.py`） | 网易云（musicdl `netease.py`） |
|---|---|---|
| 域名解析失败 / TLS 被重置 / 超时 | `vkeys`、`xingmian`、`tang`、`lpz`、`mikus`、`nki`（超时） | `tmetu`、`xuanluoge`、`kangqiovo`、`znnu`、`xiaoqin/toubiec`、`vincentzyu`、`bileizhen`、`rrvenn`、`ffapi`、`cunyu`、`manshuo`（均 fetch failed / 超时） |
| 明确拒绝（HTTP 码 / 业务码） | `317ak`(403)、`xianyuw`(403 账号封禁)、`lzmhhh`(401 NEED_PASS)、`chksz`(401 缺 apikey)、`xcvts`(「接口已下架或不存在」)、`yutangxiaowu`(`url:null`)、`hk0cc`(链接字段全空)、`lxmusic`(onrender 实例连测 4 个档位均 12s 超时，早先一次 1.9s 成功 → 冷启动不可靠) | `haitangw`(空响应)、`yutangxiaowu`(500)、`nanorocky`(418)、`xiaot`(500 上游)、`gdstudio`(521 HTML)、`xianyuw`(403)、`lzmhhh`(401)、`rxtool`(403 非法访问)、`bugpk`(只回 `music.163.com/song/media/outer/url`，musicdl 自己也排除)、`ceseet`/`cocodownloader`(返回 HTML 首页) |
| 可出链但舍弃 | — | `guyuei`：解 XOR 后可用，但每次 ≈3.9s 且只给 HQ mp3；jfjt/qjqq 更快给到同档甚至 SQ，故舍去 |

未移植 musicdl 的 `_parsewithofficialapiv1`（QQ `music.vkey.GetVkey/GetEVkey`、网易云 eapi `song/enhance/player/url/v1`）：
官方取链已由 `qq-music` / `netease-cloud-music` 自己完成（provider 之后就是它），重复实现只会多一份超时风险。

**未移植 DRM / 解密 / 共享账号 cookie 部分**：musicdl 的 Zone 加密格式解密、内置 `DEFAULT_COOKIES` 等不在本次范围
（也参考 2026-12-08 对 musicdl 的调查：第三方解析站 + 共享会员 cookie + DRM 解密三层，本插件只取第一层的公开 HTTP 解析接口）。

## 三、关键设计口径

### 3.1 定档：宁低不高（`src/quality.ts` `inferQuality`）

第三方接口普遍虚标：xunhuisi 把 C600（实测 6.5MB/269s ≈ **194kbps** AAC）标成「320kbps AAC」，
cyapi 请求 `quality=lossless` 只回 M800（320k mp3）。因此报档只看探针实测：

| 实测容器 | 码率（总体积×8÷歌曲时长） | 报档 |
|---|---|---|
| flac / wav | 任意 | `SQ`；接口响应 `level` 声明高于 SQ（Hi-Res，或 jyeffect/sky/dolby/jymaster）时按声明向上采信 |
| mp3 / m4a / ogg | >= 160kbps | `HQ`（接口声明再高也不突破） |
| mp3 / m4a / ogg | < 160kbps（或时长未知） | `Standard` |
| 其他 | — | 探针判 `ok:false` 直接拒收 |

网易云 `level` 映射：`standard→Standard`、`exhigh→HQ`、`lossless→SQ`、`hires / jymaster / jyeffect / sky / dolby→Hi-Res`
（宿主四档下高于无损的档位统一归 Hi-Res；请求侧 Hi-Res 发源站最高档 `jymaster`，jfjt 对 `jymaster` 请求自动降级回 `jyeffect`，实测 81MB/240s ≈ 2.7Mbps flac，比 lossless 43MB 高一倍）。

### 3.2 试听识别（QQ）

CDN 文件名为 `RS02` 前缀即试听片段（如 `https://aqqmusic.tc.qq.com/RS020039MnYb0qxYhV.mp3`）：
报 `isTrial:true, quality:'Standard', trial:{startMs:0, endMs:60000}`（与 `qq-music` 插件 `TRIAL_MS` 同口径，文件实际是曲首 60s）。
当前两个 QQ 源都不回 RS02，保留判定防接口降级时把试听当完整链接。

### 3.3 URL 归一与探针（`src/probe.ts`）

- 所有候选 URL 统一升级 `https://`（QQ / 网易云 CDN 实测 http/https 均可，宿主在渲染进程取源避免混合内容）；
- 探针 `Range: bytes=0-2047`，读满 64 字节判容器头（`ID3`/帧同步 → mp3、`fLaC`、偏移 4 `ftyp` → m4a、`OggS`、`RIFF`），
  `Content-Type` 为 `text/*` / `html` / `json` 直接拒；总长取 `Content-Range` 的 `/total`（206）或 `Content-Length`（200 全量）÷ `song.duration` 得 kbps；
- 读满 64 字节立即 `cancel()`，Range 被忽略返回 200 时同样不会整首下载；
- 探针不过（404 / HTML 错误页 / 空响应 / 超时）→ 该解析器视为无解，继续别的源。

### 3.4 并发 + 收工线（`src/chain.ts`）

- 所有解析器**并发**起跑（各 4s 请求超时、探针 2.5s、总预算 6s）；一个失败不影响其它；
- 收工线 = `min(rank(请求档位), 各解析器 maxQuality 的最大值)`；拿到「完整 && >= 收工线」立即返回并 abort 其余请求；
  - QQ 两条源实测只回有损文件 → `maxQuality:'HQ'`：请求 SQ/Hi-Res 时拿到 HQ 立即收工，不等慢源（否则要耗满 4s 请求超时）；
  - 网易云默认上限 Hi-Res：请求 SQ 拿到 flac SQ 才收工；jfjt 只给 HQ 时会继续等 xcvts 的 flac（实测 ~0.5s 总耗时）；
- 未到收工线则等全部解析器结束，按「完整 > 试听 → 档位高 → 链序号小（同档先到）」选最优；
- 输出 `SongLink` 不带 `expiresIn`（第三方 CDN 链接有效期无权威字段，宁可不缓存每次重取）。

### 3.5 档位只发一次，不循环梯子

musicdl 每个解析器内部按 `MUSIC_QUALITIES`（jymaster→…→standard）循环；本插件只按请求档位发**一次**
（`NETEASE_LEVEL[requested]`），因为实测 jfjt / qjqq 会自动降级返回可用档位（要 jymaster 回 jyeffect、要 hires 回 lossless），
一次请求即可拿到其最高可用，避免为一个请求打 5~8 次接口拖慢取链。`ladder()` 仅保留给未来「严格要求档位参数」的源。

## 四、实测效果（宿主真实链路，`.workbuddy/e2e` 临时夹具复现）

| 场景 | 官方插件匿名结果（无本插件） | 宿主链：本插件 provider | 命中 |
|---|---|---|---|
| 网易云免费曲 1357374736 · 请求 SQ | `HQ`（匿名最高只到 exhigh 320k） | 479ms 返回 `SQ` flac → 短路 target | 本插件 SQ |
| 网易云免费曲 · 请求 Hi-Res | `HQ` | jfjt 自动降级 jyeffect → `Hi-Res`（81MB flac） | 本插件 Hi-Res |
| 网易云 VIP 曲 186016 · Standard | 走官方失败 `unavailable` | 824ms 空手 → target 217ms 也 `unavailable` | 无（不变） |
| QQ 免费曲 0024sLXg2BLCM3 · 请求 HQ | 官方只给 `RS02` 试听 | 1.0~3.5s 返回 `HQ` 完整（M800/C600） | 本插件 HQ |
| QQ VIP 曲 0039MnYb0qxYhV · 请求 HQ | 官方只给 `RS02` 试听 | 1048ms 返回 `HQ` 完整 → 短路 target | 本插件 HQ |
| QQ VIP 曲 · 请求 SQ | 官方只给 `RS02` 试听 | 1151ms 返回 `HQ`（`< SQ` 不短路）→ target 328ms 给试听 → policy 取本插件完整 HQ | 本插件 HQ |

> 宿主 trace 实测（`host.mjs` stdio 协议，2026-12-27）：
> - netease `1357374736` SQ：`musicdl-link/provider success 479ms` → `netease-cloud-music/target not-attempted 前序已短路`
> - qq `0039MnYb0qxYhV` HQ：`musicdl-link/provider success 1048ms` → `qq-music/target not-attempted`
> - qq 同一首 SQ：`musicdl-link/provider success 1151ms (HQ)`，`qq-music/target success 328ms (Standard, trial)` → `picked=0`

## 五、验证手法

```bash
cd packages/musicdl-link
npm i                 # 仅 devDependencies（typescript / @types/node）；运行时零依赖
npm run typecheck     # tsc --noEmit
node dev/run.mjs      # 纯函数单测 2 套（零网络）+ 真网取链 2 套
node dev/contract.mjs # leafy 真实 PluginInstance 加载 + 调两个 provider handler（含缺主键 bad-request）
```

`dev/run.mjs` 实测输出（2026-12-27）：`SUMMARY PASS=4 FAIL=0`；`dev/contract.mjs`：`SUMMARY PASS=9 FAIL=0`。

宿主真链路 E2E（可选，本机实测方式）：在临时目录用 junction / 链接挂入 `qq-music`、`netease`、`musicdl-link` 三个包目录，
写一份 `installed.json`（entry 形状同 api.js `__install`：`id/dir/main/commands/providers/enabled/...`），
再用 stdio 管道跑 `node leafy/plugin-host/host.mjs --plugins-dir <dir> --log-dir <dir>`，
发 `{"type":"req","id":1,"method":"getSongLink","params":{"song":{...},"quality":"SQ"}}`，核对返回 `result.results[0].trace.attempts`。

## 六、已知边界

- 服务端是**第三方公开解析站**，随时可能失效 / 改响应字段；失效表现为取链变慢（最多 `TOTAL_BUDGET_MS`）后回落官方取链，不影响播放。
- 仅覆盖第三方源能拿到的档位：QQ 目前实测上限 HQ（无损仍靠 `qq-music` 官方 + 登录）；网易云免费曲可到 SQ / Hi-Res，VIP 曲第三方全部空手交回官方。
- 取链结果在插件进程内**不缓存**（不设 `expiresIn`）；每次 `getSongLink` 都会实打实请求接口 + 探针。
