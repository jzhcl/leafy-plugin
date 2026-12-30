# 汽水音乐插件实现说明

本文记录：**调研过的参考项目**、**可用接口与匿名/登录边界**、**字段口径与踩过的坑**。实测日期均为 2026-12-28。

---

## 一、GitHub 调研与取舍

| 项目 | 语言 / 许可 / 活跃 | 做了什么 | 本插件用到的部分 |
|---|---|---|---|
| [guowenye/qishui-api](https://github.com/guowenye/qishui-api) 98★ MIT（2026-12-23） | Node / JS | 汽水 HTTP API 服务：车机开放平台匿名搜索、公开元数据、评论、推荐、QR 登录（抖音扫） | **车机开放平台搜索** `POST open.douyin.com/api/luna/v1/platform/search[/sug]/` 的参数与头（`src/carSearch.js`）；评论 `group_type=0` 的口径（`src/qishuiClient.js`）；公开元数据形状参考 |
| [guohuiyuan/music-lib](https://github.com/guohuiyuan/music-lib) `soda/` 251★ AGPL-3.0（2026-12-26） | Go | 搜索、单曲、专辑、歌单、歌词、音质择优、加密流解密、**榜单** | 榜单接口 `GET /luna/pc/charts/{id}` + 移动端回退 `api5-lf.qishui.com/luna/charts/{id}`；**4 个官方榜单的 ID / 文案 / 封面**（`toplist.go`）；PC 公共参数与头；PC Web 搜索参数；`feed/song-tab`、`discover/mix`、`playlist/detail` 口径 |
| [sodahub-org/libresoda](https://github.com/sodahub-org/libresoda) 36★ AGPL-3.0（2026-12-23） | Rust | 最完整的协议实现 + 文档（`FULL-QUALITY-STREAM.md` / `CLIENT-API.md`） | 取流三层结论（SEO/H5 只给试听；App `track_v2` 要逐请求 `x-helios`/`x-medusa`，纯软件算不出）；热搜 `GET /luna/suggest-words/default`；`feed/mode` / `discover/mix` 的 block 类型口径 |
| [lane128/mygo-music-qishui](https://github.com/lane128/mygo-music-qishui) 29★ AGPL-3.0（2026-12-05） | JS 插件 + 原生辅助 | MyGo Music 的汽水插件（扫码、播放、收藏、歌单管理） | 评论接口的准确参数：`GET /luna/pc/comments?group_id=&group_type=0&cursor=&count=&image_strategy=2` + `sort_type=time/hot`（`helper/comments.mjs`）；说明 VIP 整曲要原生签名组件 |
| [musicdl](file://C:/Code/musicdl-master) 2.14.2 | Python / PolyForm Noncommercial | 有 `soda.py` + `sodautils.py`（Spade/CENC 解密、KRC 解析） | 实测其 4 条取链链路全不可用（搜索 200 空 body、`qiuyu520.fun` 404、`qqovo.top` 520、匿名 `track_v2` 空 body）；只作协议细节对照，**不移植** |

结论：**匿名层已足够做一个可用音源**——搜索 / 联想 / 热搜 / 完整元数据 / 逐字歌词 / 评论 / 推荐 / 榜单 / 免费曲整曲（含 flac）/ VIP 曲试听全部匿名可用；**VIP 整曲**需要 Cookie + 逐请求 `x-helios`/`x-medusa`（官方客户端 `metasecml.dll`/`bdms.node` 生成，纯 Node 算不出），本插件不伪造，按试听交付。零第三方运行时依赖（Node 内置 `fetch` / `node:crypto`）。

## 二、接口清单（全部 2026-12-28 实测）

| 用途 | 端点 / 参数 | 身份 / 头 | 实测 |
|---|---|---|---|
| 搜索（歌曲） | `POST https://open.douyin.com/api/luna/v1/platform/search/`（query：`aid=765213&app_name=luna_music_car&version_code=101035…`）body `{common_params:{user_id:''}, q, search_type:'track', cursor:'0'/'20'…, search_method:'input', search_id:uuid, from_search_id:'', search_scene:'main', scene_name:'search'}` | 匿名；`User-Agent: com.luna.music.car/1.1.33` + `x-luna-*` 四个头 | ✅ `err_no=0`，`data.result_groups[0].data[]` 车机条目 20 条/页，`has_more` + `next_cursor` 递进有效（cursor 0→20→40） |
| 搜索联想 | `POST https://open.douyin.com/api/luna/v1/platform/search/sug/` body `{common_params:{user_id:''}, q, sug_scene:'main', sug_search_id:uuid}` | 同上 | ✅ `data.sugs[].suggestion`，取前 10 条 |
| 热搜词 | `GET https://beta-luna.douyin.com/luna/suggest-words/default` | 匿名；`User-Agent: com.luna.music/100221030` | ✅ `suggest_words[].keyword` 固定 6 条（每次不同） |
| 曲目详情（元数据+歌词+评论预览+流） | `GET https://beta-luna.douyin.com/luna/h5/seo_track?track_id=&device_platform=web` | 匿名；浏览器 UA | ✅ `seo_track.track`、`lyric.content` (KRC)、`comments{count,comments[5]}`、`track_player{video_model,url_player_info}` |
| 评论列表 | `GET https://api.qishui.com/luna/pc/comments?` pc 公共参数 + `group_id=<track_id>&group_type=0&cursor=<offset>&count=<≤20>&image_strategy=2&sort_type=time|hot` | 匿名；`User-Agent: LunaPC/3.3.0(359450208)` + PC `x-luna-*` 头 | ✅ 匿名可用；`sort_type=time` 最新在前、`hot` 热度排序；`cursor` 是偏移串（`"20"` 从第 21 条起）；响应 `{comments[], count, cursor, has_more}` |
| 推荐歌曲 | `POST https://beta-luna.douyin.com/luna/pc/feed/song-tab` body `{is_first_request:true, count:10, played_media:[], common_params:{}}` | 匿名；App 头（`com.luna.music/100221030` + `X-SS-App-Version` 等） | ✅ `items[].entity.track_wrapper.track`；**每次最多约 10 条且每次不同**、`has_more` 恒 true 无游标 → 并行 3 次去重做快照 |
| 推荐歌单 / 发现 | `POST https://api.qishui.com/luna/pc/discover/mix?` pc 公共参数 body `{block_type:'discover_playlist_mix', feed_discover_extra:{}, latest_douyin_liked_playlist_show_ts:0, sub_channel_id:N}` | 匿名；PC 头 | ✅ `inner_block[].resources[].entity.playlist`，每频道约 10 个歌单（取 `sub_channel_id` 0..2 去重） |
| 歌单详情 | `GET https://api.qishui.com/luna/pc/playlist/detail?<pcQuery>&playlist_id=&cursor=&count=50`（`count:50` 可用） | PC 头；登录用户带 Cookie + `x-luna-is-login: 1` | ✅ `{playlist, media_resources[].entity.track_wrapper.track, next_cursor, has_more}`；匿名与登录都可用。**踩坑**：旧实现走 beta-luna App 版 `POST /luna/playlist/detail`，登录态导入「我喜欢的音乐」回 `ERR_REQUEST_FORBIDDEN`——带 Cookie 的用户歌单必须走 PC GET |
| 榜单详情 | `GET https://api.qishui.com/luna/pc/charts/{id}?` pc 公共参数；回退 `GET https://api5-lf.qishui.com/luna/charts/{id}?charge=0` | 匿名；PC 头 / 浏览器 UA | ✅ `chart{title,count_tracks,period,release_time,track_ranks[{rank:{rank,rank_delta,rank_type}, track}]}`；热歌榜 50 首、`period:"daily"` |
| 播放流 | `seo_track.track_player.video_model`（JSON 串）的 `video_list[].main_url/backup_url`；无损走 `track_player.url_player_info`（VOD GetPlayInfo）的 `Result.Data.PlayInfoList[].MainPlayUrl` | 匿名；CDN 直链 | 免费曲整曲 m4a（`higher` 132k / `highest` 260k）+ flac（~989k，32.5 MB）；VIP 曲只有 30s 试听 m4a |
| 搜索（web 备选） | `GET https://api.qishui.com/luna/pc/search/{playlist,artist,album,all}` + web 参数（`aid=386088&device_platform=web&channel=pc_web&search_id=&cursor=&count=`） | 匿名；浏览器 UA | ✅ playlist/artist/album/all 可用；**`track` 返回 200 空 body** → 歌曲搜索用上面的车机接口 |
| 登录二维码 | `GET https://api.qishui.com/passport/web/get_qrcode/`：完整 JS-SDK 公共参数（`aid=386088&passport_jssdk_version=2.4.13&passport_jssdk_type=normal&is_from_ttaccountsdk=1&language=zh&account_sdk_source=web&p_js_v=2.4.13&p_js_t=pro&p_zt=3.3.5&p_ver=1.0.29&request_host=…&p_bd=1.0.0.41&is_new_login=1&is_from_iesaccountsaas=1&device_platform=PC&version_code=3.5.2&account_sdk_source_info=00`）+ `biz_trace_id` + **持久** 16 位 `device_id`/15 位 `install_id` + 每次新的 `msToken`(88B base64url+`==`)，再附加 `next=https://api.qishui.com&need_logo=false&need_short_url=false` | UA `LunaPC/3.0.0(290101097)` + `x-tt-passport-verify-portrait: <uuid>.login` + `x-tt-passport-trace-id` | ✅ `data.token`(35 字符) + `data.qrcode_index_url`（形如 `https://bff-pc.qishui.com/ucenter_web/app/sdk-next?…&token=…&uc_sdk=scan-auth`）。**二维码内容 = qrcode_index_url 原样**（本地用 qrcode-generator 渲染；`data.qrcode` 仅兜底）。⚠️ 不要改写成 `light/invoke/scan_login`：实测汽水 App 扫码直接报「当前应用版本过低或经非官方渠道下载，为了你的账号安全，请升级应用后重试」；libresoda 也记录改写版只能上报 scanned、确认落不了地 |
| 扫码轮询 | `POST https://api.qishui.com/passport/web/check_qrconnect/`：query 同上；form 排序 `need_logo=false&need_short_url=false&is_frontier=<qr.is_frontier>&token=<token>&is_new_login=1&next=https://api.qishui.com`，头 `x-ss-stub = MD5(body).toUpperCase()` | 带 get_qrcode / 之前轮询下发的 Cookie | `data.status`：`new`(等待)/`scanned`(待确认)/`confirmed`(成功)；`error_code=7`=临时限流（冷却 5s 继续，不判失败）、`2046`=二次验证、`2`/expired=过期。确认后会话 cookie 可能只在 `data.redirect_url` 跳转的 Set-Cookie 里 → 手动逐跳跟（只跟 `*.qishui.com` 的 https），集齐 `sessionid / sessionid_ss / sid_guard / sid_tt` 之一才算成功。匿名实测轮询能稳定拿到 `new`（未触发 7） |
| 账号资料 / 我的歌单 / 账号态取流 | `GET /luna/pc/me?aid=386088`、`GET /luna/pc/me/playlist?aid=386088&iid=27960026095955&version_code=30020100`、`POST /luna/media-player`（`{media_id,media_type:'track',queue_type:'',enable_refresh_api:false,enable_dash:false}`） | Cookie（含 sessionid）；`x-luna-is-login: 1`；PC 头 | 匿名调 `me`/`me/playlist` 返回 `1000016 登录状态已失效`（预期）；实测登录后 `me`（uid=96888000281）、`me/playlist`（4 个歌单）正常。`media-player` **匿名可用**；带 Cookie 调也不会给 VIP 整曲（仍试听）——会员整曲只有签名过的 `POST /luna/pc/track_v2`（需官方原生组件生成的逐请求 `x-helios`/`x-medusa`，见 `libresoda/docs/FULL-QUALITY-STREAM.md`），纯 JS 算不出 |

### 匿名 vs VIP 取流（`FULL-QUALITY-STREAM.md` 交叉核对 + 本机实测）

| 场景 | `video_model.video_duration` vs `track.duration` | 实际交付 |
|---|---|---|
| 免费曲（如《怪不得》陈粒 263.147s） | 263.194s ≈ 整曲 | 整曲：Standard→`higher`（4.25 MB / 132k m4a）、HQ→`highest`（8.47 MB / 257k m4a）、SQ→flac（32.54 MB，`fLaC`，来源 `url_player_info` 的 `PlayInfoList`）；Hi-Res 无流 → 降 SQ 并实报 SQ |
| VIP 曲（如《小半》陈粒 297.24s，`label_info.only_vip_playable=true`） | 30.047s | 试听：`isTrial:true`、`trial:{ startMs: 143808, endMs: 173855 }`（= `track.preview.start` ~ `start+duration`，**原曲时间轴、文件本身就是这一段 30s 剪辑**）、`quality:'Standard'`；请求 HQ/SQ/Hi-Res 均回落该试听 |

- **试听窗口别再踩 QQ RS02 的坑**：汽水试听文件不是前缀，`preview.start`（143.808s）才是片段起点；
  与 `share` 页的 `audioWithLyricsOption.previewStart/previewEnd/offsetStart` 一致。
- **交付档位按流码率实判**：`video_meta.real_bitrate/bitrate` >= 160000 记 HQ，否则 Standard；flac 记 SQ；
  永不高于请求档位（请求 Standard 只取 `higher`，不会拿 `highest` 充数）。
- **`qualityInfo` 的 SQ 只来自有体积的 `bit_rates`**：车机搜索条目的 `player_info.full.bit_rates` 含 `lossless`（4 档，带 `size`）→ 搜索结果的 `meta.qualityInfo` 有 SQ；seo / 榜单 / 歌单 / song-tab 的 track 对象 `bit_rates` 只有 3 档 m4a（`medium/higher/highest`），没有 lossless 体积 → 这些来源的 `qualityInfo` 只写 Standard/HQ（宿主的 supportQualities 显示的是 `bytes`，不能编体积）。`getSongLink` 仍会在请求 SQ 时去 `url_player_info` 找 flac。
- **`expiresIn`**：m4a 流取 `video_model.url_expire`（unix 秒 − now，约 90000s）；flac 流是 VOD 签名 URL，源没给明确 TTL，省略（宿主不做缓存）。

### 播放交付：本地 HTTP 代理（绕过 CDN Referer 防盗链）

- **根因**：汽水音频 CDN（`*.douyinvod.com`）按 Referer 白名单防盗链 —— 实测 `douyin.com` / `qishui.com` 域或**空 Referer** 放行（206），带 `http://localhost:1420/` 或 `tauri://localhost/` 一律 **403**。宿主用 WebView 的 `<audio src>` 播放，浏览器自动带页面 Referer，`<audio>` 又不能按元素去掉 Referer → `MediaError.code=4`（「音频格式不支持或链接已失效」），**所有汽水链接在 leafy 里都会失败**（不是个别歌曲）。
- **做法**：插件进程内起 `node:http` 服务（`src/audio-proxy.ts`，懒启动，`127.0.0.1:随机端口`），`getSongLink` 交付 `http://127.0.0.1:<port>/s/<base64url(原始 URL)>`：代理朝 CDN 请求不带 Referer；`Range`/`If-Range` 透传，`Content-Range`/`Content-Length`/`Accept-Ranges` 等原样返回（边播边下、不落盘）；客户端断开（切歌/拖动）即 abort 上游。
- **顺带修 Content-Type**：上游把裸 FLAC 流标成 `video/mp4`（字节头 `fLaC`），代理按首块字节嗅探改成 `audio/flac` / `audio/mp4`（避免 `<audio>` 按 MIME 选错解码器）。
- **安全 / 生命周期**：只代理 `https` + 白名单域（`*.douyinvod.com` / `*.douyin.com`），其他 URL 返回 403（防 SSRF）；URL 无状态（base64url 原链，插件重启/宿主缓存旧链接都能解析）；`dispose()` 调 `closeAudioProxy()` 关服务。
- **实测**：带 `Referer: http://localhost:1420/` 经代理 206（`bytes 0-1023/972369`，`ftypM4A`），中段 Range 206（`bytes 500000-972368/972369`），HEAD 200；Edge（Chromium）真实 `<audio>` 三档 loadedmetadata/canplay/playing 全部通过（VIP 试听 30.05s、免费 Standard m4a 263.15s、免费 SQ flac 263.15s）；非白名单域 403。

## 三、字段口径与坑（mapper）

- **两种曲目形状**：标准 track（seo / song-tab / 榜单 / 歌单：`id/name/duration/album/artists/bit_rates/label_info/vocal/lang_codes/tags/preview`）与车机条目（`base_info / related_info / display_info / commerce_info / player_info`）。mapper 里 `normalize()` 按 `base_info` 是否为 truthy 分流，输出同一份归一化结构。
- **付费判定**：标准 track = `label_info.only_vip_playable === true`（注意 `only_vip_download` 在免费曲上也可能是 true，不能用它判播放权限）；车机条目 = `commerce_info.playable_condition` 含 `membership|vip` 或 `icon_info.type` 含 `vip`（实测 VIP 小半：`membership_type == 'svip'` / icon `svip`；免费 怪不得：`1 == 1` / icon `''`）。
- **试听区间进 `meta.access.trial`**：付费曲把 `preview` 换算成 `{startMs,endMs}`（车机条目是 `player_info.preview.duration.start_ms/duration_ms`）。
- **原唱** `label_info.is_original === true` → `meta.originalArtist`；**纯音乐** `vocal === 2` 或 `label_info.instrumental === true` → `meta.version.kind='instrumental'`（歌名有括号版本时括号优先）；歌名括号规则同酷狗（DJ/Live/Remix/Cover/伴奏/鋼琴版…）。
- **语种** 只在标准 track 的 `lang_codes`（如 `["ZH"]`），映射为中文标签（ZH 国语 / YUE 粤语 / EN 英语 / JA 日语 / KO 韩语…）；**车机条目没有语种字段**（搜索结果的 `meta.language` 为空是源站限制）。
- **流派** 取 `tags[]` 第一个 `second_level_tag.tag_name` 或 `first_level_tag.tag_name`（如 `Chinese Pop` / `Pop`）。
- **封面 / 头像**：`urls[] + uri` 必须再拼模板 `~{template_prefix}-resize:W:H.png`（如 `~tplv-b829550vbb-resize:400:400.png`），**不加模板直接 400**；头像是完整地址（`need_complete_url: true` / 带 query）时原样返回（utils/image.ts）。
- **时长单位**：源站 `track.duration` / 车机 `base_info.duration_ms` 都是**毫秒**，而宿主 `Plugin.Song.duration` 契约是**秒** → `toSong` 里除以 1000 取整（不除会把 3 分钟的歌显示成 3000+ 分钟，如 179032ms → 3269:52）。
- **长时间 ID 字符串化**：所有 id 保持 string（如 `7079108478549643812` 级别 > 2^53 风险），绝不经 Number 回转。
- **id 复用**：`pluginSongId` = 汽水 track_id，所有接口（seo / 评论 / 榜单 / 歌单）只用它；`meta.plugin['soda-music'].trackId` 冗余保存一份，`readTrackId` 两者都认。

## 四、评论 / 歌词 / 推荐 / 榜单

- **评论参数坑**：`group_type` 必须是数字 `0`；传 `'track'` 会 `1000004 ERR_INVALID_PARAM`（实测）。`getSongComments` 用 `sort_type=time`（实测按 `time_created` 倒序），`getSongHotComments` 用 `sort_type=hot`（按热度；`total` 省略，因为接口的 `count` 是全站评论数）；`createdAt = time_created * 1000`。分页：`cursor = (page-1)*pageSize`，`count ≤ 20`。
- **楼中楼回复拿不到（`replyCount` 不映射）**：（登录态下是否可用尚未验证；匿名下如下行为成立）`group_type=1&group_id=<评论id>` 匿名实测只把根评论重复返回 N 次（count 是回复数、items 全是根评论）；`group_type=2/3` 空、`comment_id/reply_id/root_id/…` 参数都被忽略，`/luna/pc/comments/reply|replies|reply_list|children` 全 404；qishui-api / mygo / music-lib / libresoda 也都只做顶层评论。宿主按 `replyCount>0` 显示「查看 N 条回复」并调 `getSongCommentReplies`（未声明 → 报错，界面显示「回复加载失败」）→ **mapper 里不写 `replyCount`**，同时不声明 `getSongCommentReplies` / `getSongRecentHotComments`。
- **评论图片 / 贴图**：部分评论带 `image_list[]`（每项 `{origin_url, medium_url}`，值是 `{uri, urls[], width, height}` 的签名 URL）。mapper 取 `origin_url.urls[0]`（缺失退 `medium_url`）→ `images: [{ url, sticker? }]`。**图片与贴图靠 URL 查询参数区分**（2026-12-29 实测）：普通图片 `sc=image`（返回 `image/jpeg`），表情包 `s=sticker_comment&sc=sticker_heif`（返回 `image/webp`，尺寸多为方形小图，也可能带正文）→ 记 `sticker: true`。**不能按「无正文 + 单图」猜**：空正文的实拍图评论（如 1170×2532 的手机截图）很常见，旧启发式会把它们误标成贴图（宿主无法放大）；带正文的表情包也会漏标。图片 URL 带 `x-expires` 约 8 小时过期，但评论不落库不缓存、每次现拉，不受影响；带站点 Referer 实测均 200。
- **表情是文本 token**：评论 `content` 里形如 `[抱抱你][心][666][流泪][鼓掌]`，原始 JSON 只有 `content` 一个文本字段（无 emoji/icon/sticker 字段，参考实现也全部原样透传）；试了 `/luna/pc/emoji(s)/list` 等路径均 404 → 服务端只返回 token，表情图片是官方客户端内置的。契约 `SongComment.content` 也写明「源站表情 / 富文本由插件转成文本」，本插件原样透传文本。
- **歌词**：`seo_track.lyric.content` 是 KRC 文本：行头 `[起始ms,持续ms]`，逐字 `<相对行首偏移ms,持续ms,flag>字`（同酷狗 KRC 形状，flag 恒 0）。`lyric.ts` 解析成 `klyric: KrcLine[]`（词 start 换算绝对时间）+ 合成 LRC；兼容 `\u003C`/`\u003E` 字面转义与纯 `[mm:ss.xx]` 行。汽水匿名没有翻译歌词字段（`lyric` 只有 `content/hide_request_lyrics/type/lyric_contributor/translation_contributor`，其中 `translation_contributor` 为空）。
- **推荐歌曲**：`feed/song-tab` 每次返回随机推荐、数量约 6–10 条且没有 `cursor` → 每次取 3 路并行、按 `pluginSongId` 去重做 5 分钟快照，再按宿主 `page/pageSize` 切片（默认页大小 8）。
- **推荐歌单**：`discover/mix` 的 `discover_playlist_mix` 每个 `sub_channel_id` 回 10 个 `discover_playlist` block，取 0/1/2 三频道去重做 5 分钟快照；歌单对象无 owner 字段（`creator/creatorAvatar` 省略）；`desc` 多行压成单行。
- **推荐新歌**：用「新歌榜」（`7060812597884869927`）曲目（与榜单共用 5 分钟快照）。
- **榜单**：汽水没有榜单目录接口（`/luna/pc/charts` 只接受数字 ID），内置官方 4 榜（热歌榜 `7036274230471712007` / 新歌榜 `7060812597884869927` / 欧美榜 `7061475546400005410` / 音乐人歌曲榜 `7415959718721494311`；文案「汽水音乐内每周热度最高的50首歌，每周四更新」等来自 music-lib 并逐个实测封面 200）。`getTopLists` 并发拉 4 个榜单取前 3 首做 `topSongs` 预览（单榜失败只降级无预览）；`getTopListDetail` 拉 `chart.track_ranks[].track` 转 Song，`track_ranks[].rank.rank` 保序数组（名次不进 Song，宿主按数组顺序展示）。

## 五、未验证项 / 已知限制

- **VIP 整曲**：需要有登录 Cookie + 逐请求 `x-helios`/`x-medusa`（官方客户端原生组件签名），本版不实现；VIP 曲只给 30s 试听（起点/终点来自 `track.preview`）。
- **推荐歌曲每次随机**：`feed/song-tab` 无游标，同一快照期内稳定、过期后换一批；`daily` 快照过期后内容会变（不是按自然日固定的「每日推荐」）。
- **推荐歌单无创建者/播放量**（`discover/mix` 歌单对象 `stats` 只有 `count_collected/count_visible`）。
- **歌单/推荐来源的 SQ 徽标缺失**：`bit_rates` 无 lossless 体积（见上）；SQ 仅在调用 `getSongLink(SQ)` 时实际可达。
- **登录链路已真机验收（2026-12-29，0.1.6）**：扫码 → 2046 短信二次验证（验证码按组件 `yv` 规则逐字符 `5^charCode` 转十六进制混淆）→ 确认成功进入账号态：`/luna/pc/me` 返回 uid/nickname，`/luna/pc/me/playlist` 返回 4 个歌单。**仍待验证**：登录态评论回复（`group_type=1` 等，源码/文档均未找到可用回复接口）。

## 六、登录与设置页（账号与歌单）

- **设置页**：`plugin.json` 声明 `"page": true` → `page.html` + `sdk.js`（与酷狗同款结构 / 宿主 `--color-*` 变量），后端 `settings-view.ts` 注册 action（`soda:getStatus` / `loginStart` / `loginCancel` / `sendVerifyCode` / `submitVerifyCode` / `logout` / `playlists` / `playlistTracks` / `hostPlaylists` / `importStart` / `importPlaylist` / `importCancel`），推送 `soda:loginState` / `soda:accountUpdated` / `soda:importProgress`。
- **会话**：`session.ts` 状态机（`idle/waiting/scanned/verify/success/expired/rejected/error`）；凭据存 `ctx.storage` 的 `soda_credential`（整串 Cookie + uid），账号资料缓存 `soda_user_cache`（`/luna/pc/me` 的 `my_info`）；`1000016` 视为登录态失效并清凭据。**登录态有效期/续期**：无 refresh token；登录态是 ``sessionid/sessionid_ss/sid_tt/sid_guard`` 一组 Cookie，到期时间看 `sid_guard=<sid>|<签发秒>|<ttl秒>|<GMT>`（URL 编码，`parseLoginExpiry` 解析并打日志「sid_guard 有效期至 …」）。字节 web 会话是**滚动续期**：服务端会在后续响应用 `Set-Cookie` 下发新的 `sid_guard`，旧版用 `requestJson` 丢掉了响应头 → 现在 `/luna/pc/me` 改 `requestFull`，`refreshAccount` 合并 `Set-Cookie` 并写回存储，且 `startSession` 每次启动都会拉一次 `/luna/pc/me` 校验+续期（网络失败才回退缓存）。若服务端没下发新 cookie 或会话被风控/顶号作废，只能重新扫码。
- **二次验证（2046，账号安全风控）**：`check_qrconnect` 返回 `error_code=2046` / `account_flow=verify` 时，决策 `data` 含 `encrypt_uid`、`verify_ways[]`（如 `mobile_sms_verify`）与 `std_verify_*`（flow_id/scene/template/token/type/way）。**这是 PC 侧风控而不是手机 App 提示**——手机端不会弹任何验证。若决策含 `mobile_sms_verify` 且有 `encrypt_uid`：状态转 `verify`（自动轮询暂停），设置页出现短信验证码面板（手机号脱敏展示 + 获取验证码 + 6 位验证码输入）。`send_code` / `validate_code` 走纯 HTTP（协议参考两处：catbus `second-verify.ts`（2026-11 真机实录，抖音同族 passport）+ music-lib `soda/login.go`（汽水表单字段））：lite 公共参数（`passport_jssdk_version=5.1.2&passport_jssdk_type=lite&new_authn_sdk_version=1.0.0.404-web&version_code=3.3.0`）、`bd-ticket-guard-*` 头、**`x-tt-passport-csrf-token`（取 cookie `passport_csrf_token` / `_default`）**、Origin/Referer `https://www.qishui.com`；表单 `type=3737&copywriting_key=qr_connect&ies_safety_diversion_tag=mfa&std_verify_way=mobile_sms_verify` + `is6Digits=1`（发码）+ 决策 `std_verify_*` + `X-Tt-Passport-Verify-Portrait: <std_verify_flow_id>`。**`code` 与 `type` 都要按字节二次验证组件（`second_verification_web/dist/index.umd.production.js` 的 `yv`）做字段混淆：逐 UTF-16 码元 `5 ^ charCode` 后转十六进制拼接，并置 `mix_mode=1`** —— `type` 取 `verify_ways` 里 `mobile_sms_verify` 项的 `act_type`（缺省 22，混淆后正好是 `3737`），验证码 `133505` 混淆后是 `343636303530`（不是 utf8 hex `313333353035`；传明文或 utf8 hex 服务端一律回 `1202 验证码错误` 并累计错误次数，第 3 次 `1203` 锁死）。`verify_ticket` 取决策里的值（没有则空）；决策里 `std_verify_*` 可能按 `verify_ways[]` 每项各存一份，**优先取 `mobile_sms_verify` 那一项自带的**，缺失才用全局收集（此前全局收集会被后遍历到的 `pwd_verify`/`mobile_up_sms_verify` 覆盖）；失败响应 `message` 是笼统的 `error`，真实原因在 `data.description`（如「验证码错误」「会话过期，请重新登录」），已透传到页面/日志。校验通过后把返回的 `data.ticket` 作为 `verify_ticket` 连同 `std_verify_way=mobile_sms_verify` 与原决策 `std_verify_*` 一起带回 `check_qrconnect`（对应组件 `verifyFinishCallback` 回传 ticket）；若仍回 2046 再用最新决策参数（不带旧票）重试一次。决策无短信通道时退回 error 并展示服务端 `description`。日志会打 `汽水扫码要求二次验证：ways=... sms=... mobile=... params=... url=... desc=...` 与一行 `汽水二次验证决策：<原始 JSON>`（供诊断）；首次实测 2046 决策的 params 只有 `passport_mfa_retry_tag,std_verify_flow_id,std_verify_scene,std_verify_template,std_verify_token,std_verify_type`，mobile=187******98，ways=mobile_sms_verify,pwd_verify,mobile_up_sms_verify。**仍待真机验收闭环**（2046 只在真实账号上触发）
- **二维码**：`qrcode-generator`（MIT，运行时唯一依赖）把服务端下发的 `qrcode_index_url` 原样渲染成 data URL；`scan_login` 改写版会让汽水 App 报「版本过低/非官方渠道」，已弃用。
- **歌单导入**：`playlist-source.ts`（`/luna/pc/me/playlist` → 列表；`GET /luna/pc/playlist/detail` 游标分页拉全量后 5 分钟内存快照按 offset/limit 切片）；`playlist-import.ts` 沿用 QQ/酷狗的倒序写入 + 失败原因前 5 条 + 进度节流。
- **取链**：登录后 `getSongLink` 会先试 `/luna/media-player`（**确实带了 Cookie 与 `x-luna-is-login: 1`**），仅当其 `video_duration` 比 seo_track 更长才替换 `track_player`，否则回退原逻辑（不影响匿名行为）。**结论（2026-12-29 实测+libresoda 文档对齐）**：VIP 账号走 `media-player`/`seo_track` 仍只有 30s/60s 试听；整曲只能 `POST /luna/pc/track_v2` + Cookie + 官方原生安全组件 `bdms.node` 逐请求生成的 `x-helios`/`x-medusa` 签名（缺签名返回 200 空 body），纯 JS 无法生成；本机未安装汽水官方客户端，故未接本地签名器。
- **评论翻页**：`cursor` 偏移语义在 `count=20` 时第 2 页可能回空（源站行为）；本插件按契约如实透传 `has_more`，不伪造。
