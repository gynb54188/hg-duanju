# hg-duanju — 黄果短剧站源模块

guoapp（小果影视）站源模块，适配「黄果短剧」站点，当前绑定的域名是 `sfvq.cauwveawp.cc`。

站点是前后端分离的，数据全部走 JSON 接口，模块里没有一条 HTML 正则。

## 接口对照

| 用途 | 接口 |
| --- | --- |
| 分类 | `GET /api/site/categories/video` |
| 全部 | `GET /api/videos?sort=hot&page=&size=` |
| 分类 | `GET /api/videos/category/<route>?sort=hot&page=&size=` |
| 搜索 | `GET /api/search?q=&page=&size=` |
| 详情 | `GET /api/videos/<id>`（含 `episodes`） |
| 播放 | `POST /api/videos/<id>/episodes/<ep>/playback` → `streams.main`（m3u8，AES-128） |

`<route>` 是分类的 `route` 字段（`ai-duanju`、`ai-manju`…），不是数字 `id`。

## 安装

1. 下载 `hg-duanju-1.0.0.zip`。
2. 应用里 **我的 › 模块 › 手动 › 选择本地文件**，选这个 zip。
3. 装好后在 **发现** 页切换站源到「黄果短剧」。

## 域名换了怎么办

站点会轮换域名。换域名时只改两处，然后升版本重新打包：

- `manifest.json` 的 `hosts`（如 `["*.新域名.cc", "新域名.cc"]`）和 `baseUrl`
- `main.js` 顶部 `SITE.baseUrl`

## 本地联调

```bash
node tools/test-live.js          # 会真实访问站点，26 项断言
node tools/test-live.js 117      # 指定剧 ID 测详情与播放
```

脚本用 curl 同步执行请求，模拟 goja 宿主的 `host.fetch`，会一路验证到「m3u8 可下载 → AES-128 密钥 16 字节 → 首个分片可下载」。

## 实现要点

- 接口对下线的分类/剧返回 **HTTP 410 + `status: 0`「内容已下线」**，模块把它当空列表处理，不当故障。`AI换脸`、`AI魔改` 两个分类目前就是这个状态。
- 分集标题大多是剧情长句，只在是「第 N 集」这类短序号时采用，避免选集列表被长文本撑开。
- 播放地址有效期实测 ≥60 秒，交给 `host.prepareWebMedia` 重写播放列表和取密钥，不需要额外请求头。
- 剧和分集的 `id` 会写进用户追剧/记录/下载，格式 `<模块>:<剧>:<集>`，发布后不能改。

## 许可

GPL-3.0。模块只做接口适配，不存储、不分发任何内容；内容版权归原站点权利人，仅供个人学习与试看。
