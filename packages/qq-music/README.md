# leafy-qq-music

[leafy](https://github.com/jzhcl/leafy) 插件。在 leafy 中搜索、播放 QQ 音乐，并导入个人歌单。

## 功能

- 搜索歌曲（含歌词命中片段）、搜索建议、热门搜索
- 播放取链，逐字歌词（含翻译与罗马音）
- 评论、精彩评论、近期热评与评论回复
- 每日推荐、推荐歌单、推荐新歌、排行榜
- QQ / 微信扫码登录，导入个人歌单

## 安装

将整个 `packages/qq-music` 目录复制到 `%APPDATA%/leafy/plugins/qq-music`，在目录内安装依赖：

```bash
npm i --omit=dev
```

然后在 leafy 中启用插件。

## 使用

在搜索页选择「QQ」标签即可搜索与播放。在插件详情页打开「账号与歌单」，可扫码登录并导入个人歌单。

## 致谢

参考了以下开源项目：

- [Cosmosuperbaka/qqmusic-api-enhanced](https://github.com/Cosmosuperbaka/qqmusic-api-enhanced)
- [L-1124/QQMusicApi](https://github.com/L-1124/QQMusicApi)
- [lyswhut/lx-music-desktop](https://github.com/lyswhut/lx-music-desktop)
