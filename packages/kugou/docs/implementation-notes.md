# 酷狗音乐插件实现说明

本文件记录：**参考来源**、**协议与字段口径**、**踩过的坑**。实测日期均为 2026-12-28。

---

## 一、参考项目

| 项目 | 说明 | 用到的部分 |
|---|---|---|
| [MakcRe/KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi) v1.6.3（MIT） | 酷狗 Node.js API 服务；本地克隆在 `C:/Code/KuGouMusicApi` | 签名算法（`util/helper.js`）、加解密原语（`util/crypto.js`）、请求封装（`util/request.js`）、各接口入参与字段（`module/*.js`）、设备注册（`register_dev`）、KRC 解码（`util/util.js`） |

本插件**不依赖第三方运行时包**：`fetch` / `node:crypto` / `node:zlib` 全部用 Node 内置，签名与加密按参考实现逐式移植为 TS。

## 二、身份与协议口径

- 身份固定 **标准版**（`appid=1005`、`clientver=20489`、`srcappid=2919`），概念版（lite / 3116）的盐值与参数不移植。
- 三套盐（`src/utils/constants.ts`，脚本从参考仓库一次性提取）：Web（H5 扫码登录）、Android（网关默认，含设备注册）、signKey（取链 `key`）。
  **另有一个独立盐**：`/v6/priv_url` 的 `tracker_param.key` 与 helper 的 `signKey` 盐**不同**（见 `PRIV_URL_KEY_SALT`），
  用 helper 的盐算 `priv_url` 的 key 会被服务端判 `tracker key invalid`（实测）。
- 设备身份：`guid`（UUIDv4 形状）→ `mid = BigInt('0x' + md5(guid))`（免 `big-integer`）；`dev/mac/webgl` 随机；
  `dfid` 由 `POST https://userservice.kugou.com/risk/v3/r_register_dev` 签发（请求体 = AES-128-CBC(整卷 JSON, key=md5(6 位随机 key) 前后 16 位 hex ASCII)，`p` = RSAES-PKCS1-v1_5({"aes","uid","token"}) 小写 hex）。缺 `dfid` 时酷狗会回「本次请求需要验证」。
- 请求头：`User-Agent: Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi`、`dfid`、`clienttime`、`mid`、`kg-rc:1`、`kg-thash:5d816a0`、`kg-rec:1`、`kg-rf:B9EDA08A64250DEFFBCADDEE00F8F25F`。
- 请求成败判定（与参考实现一致）：响应体 `status === 0` 或 `error_code` 非 0 → 判失败（502）；注意**业务失败码不等于 HTTP 失败**：
  `song_url` 被版权拦时仍是 HTTP 200，只是 `status: 2` 且无 `url`。
- 参考实现里 `notSign: true` 的模块参数**不会被 request.js 识别**（request.js 看的是 `notSignature`），所以这些接口实际都带 `signature` —— 移植时照实带签名，去掉签名反而报 `err signature`（实测）。

## 三、取链（getSongLink）

| 路径 | 接口 | 实测 |
|---|---|---|
| 1. 通用 | `GET /v5/url`（`x-router: trackercdn.kugou.com`，`encryptKey` 的 `key` + android 签名） | 匿名对 晴天 / 起风了 / 断桥残雪 / 你的万水千山（含 `pay_type=1`）**全部 `status=2`、无 url**，`fail_process:["pkg","buy"]`，只带 60s `hash_offset` |
| 2. 登录授权 | `GET /v1/authorization`（`x-router: trackercdngz.kugou.com`）→ `GET /tracker/v5/url`（带 `auth` + `open_time`） | 文档口径：**登录后非会员可拿完整 128k**；VIP 才有高音质（待扫码实测） |
| 3. 试听兜底 | `POST http://gateway.kugou.com/v6/priv_url`（`x-router: tracker.kugou.com`） | 匿名返回 `data[0].info.climax_info.url`（mp3，HTTP 206/ID3）→ 映射 `isTrial:true`。⚠️ **文件是原曲 `[0, end_ms]` 的前缀**（URL 为 `p_0_<end_byte>`；实测 `晴天` 文件 142.18s == `end_ms` 142170、`起风了` 109.51s == 109500），`hash_offset.start_ms`（晴天 84170）只是高潮起点元数据、不是片段起点；宿主按「片段 0s = trial.startMs」换播放位置，所以 **trial 固定 `{startMs: 0, endMs: end_ms}`**（与 QQ 的 RS02 同款坑） |

- 档位参数：Standard→`128`、HQ→`320`、SQ→`flac`、Hi-Res→`high`（ResFileSize 高解析 flac）→ `viper_clear` → `viper_atmos` → `viper_tape`。
  **交付档位必须按响应事实实判，不能按请求参数报**（实测 2026-12-28）：
  - `/v5/url` 对不存在/无权益的档位**不报错，直接静默回低档文件**：仅 128k 的免费曲（`晴天 (Live)` 周杰伦，2,145,846 B）请求 320/flac/high 都返回同一个 128k mp3（`bitRate=128000`）；
  - `viper_tape` 对无权益歌曲降级成 320k mp3（11,903,695 B），`viper_clear`/`viper_atmos` 实测出更大 flac（100MB / 60MB，同归 Hi-Res）；
  - 所以用响应的 `extName` + `bitRate`（mp3：>=160000 归 HQ）/ `fileSize` 对照 `meta.qualityInfo` 体积判实际档位（Mapper 已把 `ResFileSize` 计入 Hi-Res），且候选目标只取 qualityInfo 里确实存在的档位；宁低不高，**老数据缺 qualityInfo 时逐级下探**。
  - 实测匹配：`128`/`320`/`flac`/`high` 响应 fileSize 精确等于 `FileSize` / `HQFileSize` / `SQFileSize` / `ResFileSize`。
- ⚠️ **音频 CDN 不支持 https**：`http://fs.*.kugou.com/...` 升 `https` 直接 `fetch failed`（实测）→ 返回链接**保持源站 http**，不要升。
  图片 CDN（`imge.kugou.com`）支持 https，mapper 会升级并把 `{size}` 换成 400。
- `album_audio_id` 必须传搜索结果的 `MixSongID`（传 `Audioid` 报 `35104`）；hash 在同组里用主 hash（`FileHash` / `hash`）。

## 四、字段坑（mapper）

- 搜索元数据（`/v2/search/song`）：`Privilege` 0 = 免费、非 0 = 会员/付费（实测 VIP 曲 10 或 8 且 `PayType=3`）→ `meta.access.paidOnly`；`IsOriginal` 1（或 `trans_param.is_original` 1）= 原唱 → `meta.originalArtist`（2/4/5/6/7 等不标）；语种只在 `trans_param.language`（顶层无 `Language`）→ `meta.language`；版本后缀在 `Suffix` / `trans_param.songname_suffix`（如 `(Live)` / `(旧版)`），歌名里没有，并入版本识别（规则认不出但源站明确给后缀 → `version:{kind:'unknown',label}`）。
- **歌词检索**：`/v2/search/song` 对歌词短语本身已能命中歌曲（如「故事的小黄花」→ 晴天、「你有一个花的名字」→ 卓玛），但条目不返回歌词文本。另调 `GET /v1/search/lyric`（`x-router: complexsearch.kugou.com`，入参同搜索：`albumhide/iscorrection/keyword/nocollect/page/pagesize/platform=AndroidFilter`）→ `data.lists[].Lyric` 纯文本、行以两个以上空格分隔、**无高亮标签**。`search` 并发两个请求，按 `FileHash` 把 `Lyric` 回填到歌曲结果的 `lyricSnippet`（只取前 3 行；自行按查询词标 `<b>`，错字用 LCS 对齐，同网易云 lyricHint 思路；`lyric-snippet.ts`）。不回灌条目、不改分页；歌词请求失败仅省略片段。纯歌名查询（如「晴天 周杰伦」）两边 hash 不相交 → 不附带片段。

- 音质体积：搜索条目高解析文件在 `ResFileSize`（`ResFileHash`），对应 `quality=high` 的 flac（起风了 2019 现场 ResFileSize=28,399,632 === high 响应 fileSize；晴天 ResFileSize=55,397,039）→ mapper 计入 `Hi-Res`；原先只看 `SuperFileSize`（多为 0）导致搜索条目只有 3 档、Hi-Res 丢失。其它来源仍走 `filesize_super` / `filesize_high`，取最大值。
- 搜索条目的 hash 字段叫 **`FileHash`**（无小写 `hash`）；`MixSongID` 才是 `album_audio_id`。
- 榜单歌曲（`/openapi/kmr/v2/rank/audio`）的 hash/大小/时长都在 `audio_info`（`hash_128`、`duration_128` 毫秒…），作者在 `authors[].author_name`。
- 歌单曲目（`/pubsongs/v2/get_other_list_file_nofilt`）的 `name` 是「歌手 - 歌名」合串，标题优先取 `remark`；各档位大小只在 `relate_goods[]`（按 `bitrate` 粗分 128 / 320 / >320=FLAC）。
- 时长单位混用：搜索 `Duration`（秒）、每日推荐 `time_length`（秒）、新歌/歌单 `timelength`/`timelen`（毫秒）、榜单 `audio_info.duration_128`（毫秒）。
- 评论：`/v1/rank/newest` 与 `/v1/rank/topliked` 的 `count` 是总数、`combine_count` 恒 0；`/commentmain/v1/cmtlist` 的 `count` = 全量评论数、`maxPage` 给翻页上限。点赞数在 `like.count`；回复数主列表 `reply_num` / 排行 `comments_num`（**0 省略**，契约「无回复时省略」；楼层回复项一律不带 `replyCount`）；`addtime` 是东八区时间串，换算 `+08:00`。
- 楼层回复：`childrenid` = 顶层评论的 `special_child_id`（不是 `special_id`），`tid` = 评论 id；`pid>0` 表示回复同楼另一条回复（`replyTo.id = pid`），否则直接回复楼主（`replyTo.id = tid`）。

## 五、推荐 / 榜单口径

- 每日推荐：`POST /everyday_song_recommend` 匿名给 30 首（`data.song_list`），无分页 → 5 分钟快照 + 本地切片（默认页大小 8）。
  **推荐理由**：`song_list[]` 每条带 `rec_copy_write`（如「人气歌曲推荐」，27/30）、`rec_sub_copy_write`（如「昨日超十万播放」「一周红心破千」，24/30）、`rank_label`（如「“整首歌曲婉转悠扬”」「评论999+」「飙升榜31名」「品味小众」，13/30；`rec_label_type` 2 榜单 / 3 评论 / 5 标签 / 7 短评）。宿主要的是 `RecommendSongItem.reason` 一句话，按 `rec_sub_copy_write` → `rank_label` → `rec_copy_write` 取首个非空（28/30 有值，其余 2 首源站无文案则省略）；不是源站没给，是此前 mapper 只做了 `toSong` 没映射。`ios` / `android` 两种 platform 返回字段一致；新歌速递的 `recommend_reason` 实测 50 首全为空串（且宿主只在每日推荐卡片显示 reason）。
- 推荐新歌：`POST /musicadservice/container/v1/newsong_publish`（`rank_id=0` 全部）原生分页（`data` 数组 + `total`）。
- 推荐歌单：`POST /v2/special_recommend` **不是严格分页**（实测 `pagesize=2` 回 7 条、`page=2, pagesize=2` 回 1 条、`page=3` 空）→ 一次拉 `pagesize=40` 做 5 分钟快照再本地切片；主键 = `global_collection_id`（形如 `collection_3_xxx_20_0`）。详情 `/v3/get_list_info` 不返回 `play_count`（`heat` 为 0）→ `RecommendPlaylistDetail.playCount` 从宿主回传的卡片摘要（`input.playCount`）回填。
- 榜单：`GET /ocean/v6/rank/list` 共 56 榜（`songinfo` 带 3 首预览，预览无主 hash 用 `album_audio_id` 当预览 id）；分组 `classify` 1..5 接口不给名，按榜单内容归纳为 热门/地区/特色/全球/曲风；详情 `POST /openapi/kmr/v2/rank/audio` 分页（TOP500 500 首）。
- 评论命令映射：`getSongComments`=最新（newest），`getSongHotComments`=推荐主列表（commentmain），`getSongRecentHotComments`=最热（topliked）；酷狗没有 QQ 那种「近期热评」专列，最接近的是点赞排行。
- 歌词：`lyrics.kugou.com/v1/search` → `download?fmt=krc`（KRC，逐字）+ `fmt=lrc`（行级 LRC）；KRC 解码 = 去 4 字节头 → 16 字节 XOR → zlib inflate；行 `[start,dur]` 后每字 `<相对偏移,dur,?>` → 换算绝对时间进 `klyric`。

## 六、未验证项（需扫码 / VIP）

- 登录态 `song_auth → song_url_auth` 的实际返回（预计非会员完整 128k）。
- Hi-Res（`viper_tape`/`viper_clear`）与 VIP 320/flac 的真实交付。
- `userPlaylist`（`/v7/get_all_list`）响应字段形状（解析写成宽容取值）与账号资料 `userDetail`（`/v3/get_my_info`）字段。
- 扫码后 2046 额外验证等风控行为（本次未遇到）。

## 七、探针

```bash
cd packages/kugou
npm i                            # 只装 dev 依赖（typescript / @types/node），运行时零依赖
node dev/run.mjs                 # 两段式：匿名段必跑，authed 段需 KUGOU_CREDENTIAL（否则 SKIP）
node dev/login-qr.mjs            # 人工扫码拿 KUGOU_CREDENTIAL（二维码写系统临时目录）
KUGOU_CREDENTIAL='{"token":"…","userid":"…"}' node dev/run.mjs
node dev/contract.mjs            # 用 leafy 真实 PluginInstance 加载插件目录，走 16 条命令
node dev/verify-page.mjs         # page.html 静态断言
```
