# leafy-netease

[leafy](https://github.com/jzhcl/leafy) 插件。在 leafy 中搜索、播放网易云音乐，并导入个人歌单。

## 功能

- 搜索歌曲、搜索建议、热门搜索
- 播放取链，逐字歌词（含翻译与罗马音）
- 评论、精彩评论与评论回复
- 每日推荐、推荐歌单、推荐新歌、排行榜
- 扫码登录，导入「我喜欢的音乐」与个人歌单

## 安装

将整个 `packages/netease` 目录复制到 `%APPDATA%/leafy/plugins/netease-cloud-music`，在目录内安装依赖：

```bash
npm i --omit=dev
```

然后在 leafy 中启用插件。

## 使用

在搜索页选择「网易云」标签即可搜索与播放。在插件详情页打开「账号与歌单」，扫码登录后可查看并导入个人歌单。

## 致谢

本插件基于 [NeteaseCloudMusicApiEnhanced/api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) 实现。
