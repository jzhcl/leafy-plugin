# leafy-soda

[leafy](https://github.com/jzhcl/leafy) 插件。在 leafy 中搜索、播放汽水音乐，并导入个人歌单。

## 功能

- 搜索歌曲、搜索建议、热门搜索
- 播放取链，逐字歌词
- 评论与精彩评论
- 每日推荐、推荐歌单、推荐新歌、排行榜
- 扫码登录（含短信验证码二次验证），导入个人歌单

## 安装

将整个 `packages/soda` 目录复制到 `%APPDATA%/leafy/plugins/soda-music`，在目录内安装依赖：

```bash
npm i --omit=dev
```

然后在 leafy 中启用插件。

## 使用

在搜索页选择「汽水」标签即可搜索与播放。在插件详情页打开「账号与歌单」，扫码登录后可导入个人歌单。

## 致谢

参考了以下开源项目：

- [guowenye/qishui-api](https://github.com/guowenye/qishui-api)
- [guohuiyuan/music-lib](https://github.com/guohuiyuan/music-lib)
- [sodahub-org/libresoda](https://github.com/sodahub-org/libresoda)
- [lane128/mygo-music-qishui](https://github.com/lane128/mygo-music-qishui)
