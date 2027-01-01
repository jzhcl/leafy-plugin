# QQ 音乐插件实现说明

本文件记录三件事：**参考项目（含本地与远程地址）**、**实现口径**、**踩过的坑**。
坑的部分按「现象 → 根因 → 判据 → 结论」写，方便下次直接照抄或反查。

---

## 一、参考项目

| 项目 | 语言 | 本地路径 | 远程地址 | 在本插件里的用途 |
|---|---|---|---|---|
| qqmusic-api-enhanced | TypeScript | `E:\work\qqmusic-api-enhanced` | https://github.com/Cosmosuperbaka/qqmusic-api-enhanced | 接口层主参照：comm/CGI 构造、cookie 工具、登录链路、取链与歌词的字段口径 |
| QQMusicApi | Python | `E:\work\QQMusicApi` | https://github.com/L-1124/QQMusicApi | 数据模型与错误码参照：`QRCodeLoginEvents` 状态码、`Credential` 字段、续期参数 |
| 旧版插件移植（已荒废） | TypeScript | `E:\work\LightPlayerPlugin\qq-music` | —（本地遗留） | **登录流程正确**的实现；它的换票与掉登录问题也是本插件要避开的反面教材 |

三者口径不一致时，以「实测」为准，并在下面记下实测结果。

---

## 二、网络层：JSON 大数与 axios 解析

### 2.1 大整数精度（musicid / uin）

**现象**：拿到的 `musicid` 末几位被抹成 0，用错 uin 去查主页会得到别人的资料，或者 `isLogin()` 判成未登录、界面退回扫码态。

**根因**：`musicid` 可能超过 IEEE754 安全整数（2^53-1），裸 `JSON.parse` 会丢精度。实测对照：

```
输入: {"musicid":1234567890123456789}
JSON.parse            → 1234567890123456800   ← 末 3 位被改
parseJsonLossless     → "1234567890123456789" ← 保真
```

**方案**：`src/utils/json.ts` 用字符级扫描，把 **16 位及以上、且不含小数点/指数**的整数字面量就地加引号后再 `JSON.parse`。
扫描过程跟踪字符串状态，字符串内部的数字不会被误改；小数与指数不动。

代价与取舍：不引第三方库（旧移植用的是 `lossless-json`，纯 JS 可用，但会让所有数字变成 `LosslessNumber` 对象，
每个读取点都要包一层转换）。本插件只读不计算 id，扫描器足够；若将来遇到带指数的大数，再换库。

> 另一条同源结论：**uin 一律取 `str_musicid`（字符串），不要取 `musicid`（数字）**。
> 见 `src/utils/credential.ts` 的 `credentialFromPayload()`。

### 2.2 axios 内置的 JSON 解析/序列化

**现象**：请求体被序列化两次、响应被 axios 先行 `JSON.parse`（于是大数在上游就已经失真，再好的解析器也救不回来）。

**做法**：在传输层把 axios 的 JSON 能力**整个摘掉**：

| 位置 | 做法 |
|---|---|
| 响应 | `transformResponse: [(data) => data]` 原样拿字符串，自己用 `parseJsonLossless` 解析 |
| 响应类型 | `responseType: 'text'`（图片走 `'arraybuffer'`） |
| 请求 | 一律传**字符串**：CGI 传 `JSON.stringify` 的结果，表单传手工 `URLSearchParams` 编码 |
| 状态码 | `validateStatus: () => true`，非 2xx 也按数据处理，由上层归一成错误 |

同时兼容 JSONP：老接口返回 `callback({...})` 时，剥掉外层取 `{...}` 再解析。

### 2.3 请求层约定

`requestRaw` / `requestCgi` **永不 throw**，任何异常都归一成 `{ status, body, cookie }`，
错误信息放在 `body.msg` + `body.step`（`step` 指出死在哪一步，便于日志定位）。

---

## 三、登录

### 3.1 Set-Cookie 同 key 重复：`p_skey` 被空值覆盖（最隐蔽的一个）

**现象**：QQ 扫码确认后一直报「换取 p_skey 失败」，日志里 `pSkeyLen=0`，但 set-cookie 键名里明明有 `p_skey`。

**根因**：ptlogin 在 check_sig 的 302 里会下发**两次** `p_skey`——一次有值（给 `ptlogin2.qq.com`），
一次空值（给 `graph.qq.com` 清值）。「后者覆盖前者」的解析把有值那条覆盖成空，
于是 authorize 被 graph 当成未登录（302 到 `oauth2.0/show?which=Login`），换不到 code。

**判据**：改解析后日志变成 `cookies={pt2gguin:11,p_uin:11,pt4_token:44,p_skey:44,...}`，随后
`authorize[post+g_tk] status=302 code=ok`，登录通过。

**结论**：`parseSetCookie` 必须**保留第一个非空值**（空值在前、有值在后也能取到）。
`src/utils/cookie.ts` 已按此实现，`dev/test-cookie.ts` 有 9 项断言守着。

### 3.2 凭据来自响应体，不是 Set-Cookie

`QQConnectLogin/QQLogin` 与 `music.login.LoginServer/Login` 的 `req_0.data` 里直接给：

```
musicid / str_musicid / musickey / refresh_token / refresh_key / openid /
access_token / expired_at / keyExpiresIn / musickeyCreateTime / encryptUin / tmeLoginType
```

Cookie 只是附带。把 Cookie 当唯一来源，在部分账号上什么都取不到。
本插件落库的是**自己的凭据对象**（`qq_credential`），请求侧四个 Cookie
（`uin / qqmusic_uin / qm_keyst / qqmusic_key`）全部由凭据派生。

### 3.3 QQ 扫码四步链（含两次弯路）

```
ptqrshow → 二维码 + qrsig
ptqrlogin 轮询 → ptuiCB 状态码（0/65/66/67/68）
check_sig → 302 + Cookie（p_skey / pt4_token / pt_oauth_token …）
graph.authorize → Location 里的 code
QQLogin { code } → musickey
```

弯路一：**状态码不要用中文文案匹配**。用 `ptuiCB` 的第一个参数（0=成功、66=未扫、67=已确认、65=过期、68=拒绝），
中文会变、参数不会。

弯路二：**302 的 `Location` 不一定是 code 链**。实测 check_sig 直接 302 到 `oauth2.0/login_jump`，
而 `login_jump` 返回 **200 且没有 Location** —— 顺着跳链走拿不到 code，必须自己打 `authorize`。
（当时的错误写法是在「顺链没拿到 code」处直接 return，导致后面的 authorize 根本没执行。）

### 3.4 凭证寿命按服务端字段算，不能写死阈值

**现象**：扫码登录后退出程序，重开即「身份失效」；而且不同时间看到的「到期时间」差得很远
（有时几十天、有时 2 小时），没法判断到底哪个是对的。

**实测：同一份响应里两个字段含义不同**

从早期版本遗留的存储记录（`qq_cookie`）里取到的原始值（微信登录，`tmeLoginType=1`）：

```
musickeyCreateTime = 2026-10-29 00:28:58
keyExpiresIn       = 259200（72 小时）
expired_at         = 2026-10-29 02:28:58   ← 只比签发晚 2 小时
```

也就是说：**`expired_at` 不是 musickey 的到期时间**（这里它比 key 寿命短 70 小时）。
拿它当到期时间会「提前 70 小时判定过期」→ 触发续期 → 旧版续期路径错误 → 清凭据 → 重启掉登录。

| 场景 | `keyExpiresIn` | `expired_at` | 到期怎么算 |
|---|---|---|---|
| QQ 扫码登录 | 259200（72 小时） | 可能是 `expired_in` 回显 / 更早的时间点 | 签发时间 + 72 小时 |
| 微信扫码登录 | 259200（72 小时） | 签发 + 2 小时 | 签发时间 + 72 小时 |
| 微信续期 | 259200（72 小时） | 0 | 签发时间 + 72 小时 |
| QQ 续期请求里的 `expired_in` | — | 回显为 `7776000` | **不是时间戳，要忽略** |

实测日志（2026-10-29 13:05，两次扫码 + 两次重启）：

```
[qq:session] 登录成功（QQ 扫码）：有效期至 2026-11-01 13:05，keyExpiresIn=259200s（72.0 小时），来源=keyExpiresIn，签发 2026-10-29 13:05
[qq:session] 已登录 uin ****8773，有效期至 2026-11-01 13:05        ← QQ 重启后持久化正确
[qq:session] 登录成功（微信扫码）：有效期至 2026-11-01 13:05，keyExpiresIn=259200s（72.0 小时），来源=keyExpiresIn，签发 2026-10-29 13:05
[qq:session] 已登录 uin ****2189，有效期至 2026-11-01 13:05        ← 微信重启后持久化正确
[qq:session] 下次检查在 360 分钟后                                  ← 剩余 72h > 6h，按 6h 巡检
```

**教训**：不要拿单次读数当规律。之前出现过「2 小时」，是因为按 `expired_at` 算；出现过「几十天」，
是因为 QQLogin 的 `expired_at` 被当成绝对时间（其实是 `expired_in` 的回显）。以 `keyExpiresIn` 为准才稳定。

计算规则：`keyExpiresIn > 0` → `musickeyCreateTime + keyExpiresIn`；否则用绝对 `expired_at`。
时间戳统一过 `toEpochMs()`：`>1e12` 当毫秒、`>=1e9` 当秒、其余（如 `7776000`）视为无效。

**踩过的两个错**

1. 把「微信登录 2 小时」当成 QQ 也是 2 小时，又写成「剩余不足 24 小时就续期」
   → 每次启动都判定「即将过期」；
2. 续期只走 `music.login.LoginServer/Login`（refresh_token 流程），
   而**网页扫码根本没有 refresh_token** → 必然失败；失败后又直接清凭据 → 重启就掉登录。

**正确口径**：

| 登录入口 | 续期接口 | 参数 |
|---|---|---|
| QQ 扫码（网页） | `QQConnectLogin.LoginServer/QQLogin` | `{ expired_in: 7776000, musicid, musickey }`（用旧 key 换新 key） |
| App / 微信 | `music.login.LoginServer/Login` | `openid / refresh_token / refresh_key / access_token / musicid / str_musicid / musickey / loginMode: 2` + `comm.tmeLoginType` |

按 `loginType` 决定先试哪条，另一条兜底；两条都拿不到**新** key 才算失败（服务端「静默成功」不可信）。

**配套策略**（`src/client/session.ts`）：

- 巡检时刻 = `min(6 小时, 到期前 30 分钟)`
- 续期失败但**凭证还没到期** → 保留登录，30 分钟后重试
- 只有真正过期才清凭据并提示重新扫码
- 到期时间日志用**本地时间**；`toISOString()` 是 UTC，看上去像「少算了 8 小时」

### 3.5 不要持久化服务端 session

旧移植把 `session_uid / session_sid` 落库，结果「登录态失效后必须手删库才能重新登录」。
本插件不走 GetSession、也不落任何服务端 session，只存自己的凭据对象。

### 3.6 微信扫码是长轮询

**现象**：轮询节奏失控、日志刷屏；用户拒绝后界面长时间停在「待确认」。

**根因**：

- `/l/qrconnect` 是**长轮询**：请求会挂起直到用户操作或服务端 ~25s 超时。
  用 `setInterval(2s)` 会让请求叠加；用 12s 超时会把「正常等待」当失败。
- 状态码语义：`408` 未扫 / `404` 已扫待确认 / `405` 确认成功（带 code）/ `403` 拒绝 / `402` 过期。
- 服务端在「已扫待确认」阶段会**秒回** 404，必须自己补间隔，否则 300ms 一轮。

**做法**：

| 项 | 取值 |
|---|---|
| 轮询模型 | 顺序循环（不是 `setInterval`）：拿到响应就重发，天然不会并发 |
| 请求超时 | 35s（必须大于服务端 ~25s 的挂起量级） |
| HTTP 408 与超时 | 视为「用户还没操作」，不计失败、不报错 |
| 节奏 | 本次耗时 < 1.2s（服务端没在等）→ 补 1.5s；真挂起的回来 → 200ms |
| Cookie | 创建二维码那步的 set-cookie 要带进后续长轮询，微信把「已扫」状态绑在会话上 |

### 3.7 状态机：终态分支不要先清 session 再落状态

拒绝（803）分支原本写成「先 `session = null`，再 `applyState(...)`」，而 `applyState` 里带了
`!session` 判断，于是状态被自己吞掉，界面永远停在「待确认」。修法：`applyState` 只看**代次**（generation），
终态由代次作废旧响应，而不是靠 session 是否为空。

同理，轮询里**任何非 200 都不能静默 return**——换票失败时若直接返回，状态机原地不动，
页面就停在上一帧，看起来像「卡住」。

---

## 四、接口口径

| 场景 | 口径 | 备注 |
|---|---|---|
| 搜索 | `music.search.SearchCgiService/DoSearchForQQMusicMobile`（`search_type=0`） | 匿名可用（旧 `client_search_cp` 2026-12 起 HTTP 500）；分页元数据在响应顶层 `meta.sum` / `meta.nextpage`（不是 `data.body` 里） |
| 歌词检索 | 同搜索接口的 `item.lyric` | 按歌词短语搜时源站直接返回命中歌曲 + `<em>` 高亮的歌词片段（如「你有一个花的名字」→ 卓玛）；插件映射为 `SearchItem.lyricSnippet` 时把 `<em>` 转 `<b>`（宿主只认 `<b>`），多行按 `\n` 拆开；纯歌名搜索该字段为空串 |
| 搜索建议 | `music.smartboxCgi.SmartBoxCgi` | 匿名可用 |
| 热搜 | `music.musicsearch.HotkeyService/GetHotkeyForQQMusicMobile` | 返回 `vec_hotkey`（30 条），取 `query` |
| 取链 | `music.vkey.GetVkey/UrlGetVkey` 一次请求取多档 | 未登录只能拿试听档；`pay` 字段决定可播档位 |
| 歌词 | `PlayLyricInfo`，**分两次请求** | `qrc=0` 取 LRC + 翻译 + 罗马音；`qrc=1` 只用于逐字 |
| 每日推荐（雷达） | `music.recommend.TrackRelationServer/GetRadarSong` | 推荐理由在 `VecSongs[i].RadioRecTag.RecReasonTemplate`（如「根据你爱的抒情流行推荐」，`{br}` 是换行占位，单行化时换空格）；`RecReasons` 实测恒为空数组；映射为 `RecommendSongItem.reason`，模板为空（RecType=0）则省略 |
| 榜单更新频率 | `music.musicToplist.Toplist/GetAll` 的 `updateTips` | 摘要里是频率文案（实测「每日更新」）→ `TopListSummary.updateFrequency`；`GetDetail` 的 `updateTips` 是动态提示（「24首歌新上榜」）不能当频率，详情从入参摘要透传；榜单 `intro` 带 `<br>` → 用 `cleanRichText` 去标签 |
| 罗马音 | 必须显式传 `roma=1` | 不传服务端不返回；返回值是 **QRC XML（逐字）**，不是 LRC 文本 |
| 逐字时间 | **绝对时间（毫秒）** | 实测 `[4410,4410]词(4410,882)`：首字 start === 行 start。按「行首+偏移」解析会让每行越往后偏得越多 |
| 翻译里的 `[kana:]` | 要剔除 | 日语歌的注音注解行，按行渲染会多出一行乱码 |
| 翻译里的 `[时间戳]//` | 要剔除 | 源站用 `//` 标记「该行无翻译」（制作人员、衬词、无需翻译的歌词），**不是空行**；空行是不带正文的时间标签。实测 Fly Away 35 行、Rolling in the Deep 6 行、Everybody Dies In Their Nightmares 5 行、Love Me Like You Do 2 行；宿主 `buildTranslationMapping` 会把 `//` 当译文贴到主歌词上 |
| 用户歌单 | `PlaylistBaseRead/GetPlaylistByUin` | 返回 `v_playlist[]`：`tid / dirName / songNum / picUrl / bigpicUrl / opType`；`opType=5` 是「我喜欢」 |
| 歌单曲目 | `DissInfo/CgiGetDiss` | **`disstid` 用 `tid`，不是 `dirId`**；用 `dirId` 会拿到空列表 |
| 封面尺寸 | CDN 只认固定尺寸 | 实测 `T002R{s}x{s}`：68/90/120/150/300/500/800 可用，**50/60/80/100/200 全部 404** |
| 头像 | 返回 `http://` | 统一升级 https，否则在 iframe 里会被当成混合内容拦掉 |

---

## 五、视图（设置页）

### 5.1 视图 handler 收到的是 ViewEvent，不是裸 payload

`lp.ui.handle` 的回调参数是 `{ action, payload, pluginId, viewId, timestamp }`。
按裸 payload 写会导致参数静默为 `undefined`（表现为「设置项写不进去」「扫码类型恒为 QQ」）。
所有 handler 一律读 `event.payload`。

### 5.2 滚动条：别用 `scrollbar-width / scrollbar-color`

**现象**：滚动条两端有上下箭头，`::-webkit-scrollbar-button { display: none }` 完全无效。

**根因**：只要元素上生效了标准属性 `scrollbar-width` / `scrollbar-color`，Chromium 就改用标准滚动条渲染，
`::-webkit-scrollbar*` 伪元素**全部被忽略**。更隐蔽的是 `scrollbar-color` **可继承**——
写在 `body` 上，所有子元素都会切到标准渲染。

**判据**：`offsetWidth - clientWidth` 从 10px（标准）变 8px（webkit 生效）。

**结论**：滚动条一律只用 `::-webkit-scrollbar` 自定义，**不要在 html/body/任何祖先上写标准属性**。

### 5.3 `<use>` + `<symbol>` 不要重复写 viewBox

**现象**：头像的圆形 logo 变成「叶子」，QQ 企鹅只剩一个蓝方块。

**根因**：`<symbol>` 自带 `viewBox` 时，`<use>` 的视口就是引用方 `<svg>` 的视口；
外层 `<svg>` 再写一个同值 `viewBox`，坐标被映射两次，内容整体偏移后被裁掉。

**结论**：外层 `<svg>` 只管尺寸（CSS），`viewBox` 只写在 symbol 上；需要圆形裁切时给 `<svg>` 加
`border-radius: 50% + overflow: hidden`。

### 5.4 沙箱 iframe 里开不了外链

`target="_blank"` 会被 iframe 沙箱拦掉。外链一律走后端 `lp.utils.openExternal(url)`，
且后端只放行 `http/https`。

### 5.5 进度行会抖

进度条 `flex: 1` + 文本后到 → 条被挤窄；先显示容器再写文案还会有一帧空文本。
修法：行高定 52px、文本槽位定宽 176px + `nowrap/ellipsis`、先写文案再显示容器。
实测四种文本长度下 bar 恒 372px、行高恒 52px。

---

## 六、验证手法

| 手段 | 脚本 | 说明 |
|---|---|---|
| 契约测试 | `dev/test-{search,lyric,song-url,login,credential,cookie,qrc,playlist,cache}.ts` | 手写 PASS/FAIL + exit code，共 106 项断言 |
| 接口探测 | `.verify/probe-*.mjs` | 匿名态/带凭据直接打接口，只打印结构不打印密钥 |
| 视图验收 | `.verify/make-harness.cjs` + `shot.cjs` | 假宿主页（实现 lp:init / lp:theme / lp:reply），Electron 真实渲染后截图；`mode=detail/importing` 可驱动点击 |
| 几何断言 | `.verify/probe-{layout,progress,icons,scrollbar}.cjs` | 量容器可滚高度、进度行宽度、图标尺寸等，避免「看着没问题」 |
| 会话核对 | `.verify/session-state.mjs` | 只读宿主库里的凭据，打印登录方式 / 到期（本地时间）/ 剩余 / keyExpiresIn / 到期来源，不打印密钥 |
| 字段对照 | `.verify/probe-expiry-fields.mjs` | 用当前凭据分别打 QQLogin 与 refresh-token 两条路径，打印 expiry 相关字段，判断口径差异 |
| 视图一致性 | `.verify/check-view-ids.cjs` | JS 里 `getElementById` 的每个 id 必须存在于 HTML |

注意事项：

- 截图必须用**可见窗口**（`show: true`），隐藏窗口的 `capturePage` 会返回陈旧合成帧
- 跑 Electron 前要 `unset ELECTRON_RUN_AS_NODE`，否则脚本被当 Node 执行
- 6 小时巡检定时器会挂住 node 进程：探针用完要 `deactivate()`，然后 `process.exit()`

---

## 七、下次接手先看的 5 条

1. 大数一律走 `parseJsonLossless`；uin 取 `str_musicid`
2. Set-Cookie 同 key 保留第一个非空值
3. 凭据从响应体取；请求 Cookie 由凭据派生
4. musickey 寿命 2 小时，QQ 扫码续期走 `QQLogin`，失败别清登录
5. 微信是长轮询（35s 超时 + 顺序循环），QQ 是短轮询（2s）

---

## 八、歌单发现与插件页（2027-01-01 实测）

| 场景 | 实测口径 | 备注 |
|---|---|---|
| 搜索歌单 / 曲风发现 | `music.search.SearchCgiService/DoSearchForQQMusicMobile`，`search_type=3`，必须带 `{ platform: 'desktop' }` 与 `highlight: 1` | 响应在 `body.body.item_songlist`；缺 platform 时所有 `item_*` 均为空。分页 `page_num` 从 1 起，源站每页实际条数可能少于 `num_per_page`，总数在 `meta.sum` |
| 歌单广场分类 | `music.playlist.PlaylistSquare` 下 `GetCategory / GetAllCategory / GetPlaylistCategory / GetCategoryInfo / GetTagList / GetCategoryTag` 均返回 `code=40000`；`GetRecommendFeed` 忽略 `Category` 参数 | 曲风发现改用固定热门曲风标签复用歌单搜索，不再依赖分类接口 |
| 分享链接解析 | `y.qq.com/n/ryqq/playlist/<id>`、纯数字 ID 等按 `/playlist/(\d+)` 或 `songlistid=` 抽取，再走 `CgiGetDiss(disstid)` 取 `dirinfo` | `dirinfo` 给 `title / picurl / desc / host_nick / vec_tagname / songnum` |
| 用户歌单分组 | `GetPlaylistByUin` 的 `v_playlist[].opType`：`opType=5` 为「我喜欢」，`opType=0` 归自建，其余归收藏 | 除 5 外尚未在登录态真网核验；拿到凭据后需复核分组准确性 |

页面骨架与宿主入口约束同 netease 0.1.1：根 `page.html` 只作同步跳转，核心 UI 在 `view/`，图标本地内联 Bootstrap Icons，主题由 `QqUI.applyTheme()` 统一派生。QQ 与网易云的差异：

- 顶栏与左栏均为 QQ / 微信双扫码入口；账号资料无会员到期字段，只显示 `VIP / SVIP` 档位。
- 榜单摘要 `GetAll` 自带前 3 首预览，首屏推荐回源 4 次（无网易云的逐榜 `top_list` 放大请求）。
- `test-recommend.mjs` 歌单详情允许少量无音源下架曲目（源站大歌单可能夹杂 `file` 各档尺寸全 0 的曲目），仍严格校验主体字段并限制无音源比例 ≤ max(3, 5%)。
- 宿主 `addSongsToPlaylist` 把现有歌曲整体后移，再按传入数组正序插到歌单首部；批量写入必须传源歌单正序。逐首写入时代遗留的倒序循环会让源歌单第一首落到最后，迁移到批量后不能沿用。
- 宿主在 WebView2 层已全局关闭原生右键菜单（`SetAreDefaultContextMenusEnabled(false)`），插件页无需自行拦截 `contextmenu`，仍可自由实现自定义右键菜单。
- 日志沿用宿主 `ctx.logger`：命中/调度/去重明细用 `debug`，状态变化（含二维码过期、取消授权）用 `info`，异常与放弃用 `warn`；不输出凭据或完整歌曲列表，uid 脱敏。
- 注释按工程理念第七节：只留现在时态的持续约束、职责与分支机制；分隔线、bug 成因叙事、变更警示与待验证状态一律不进代码，归本文件或 agent 记忆。
