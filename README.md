# hg-duanju — 黄果短剧站源模块

guoapp（小果影视）站源模块，适配「黄果短剧」。数据全部走 JSON 接口，模块里没有一条 HTML 正则。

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

## 域名策略（v1.1）

站点有两个轮换轴：**父域整体换**（`cauwveawp.cc` → 别的 `.cc`），**子域前缀每次随机**（`sfvq.` / `chpl4n.` …）。

实测两个关键事实：

1. **任意随机子域都能服务**（通配 DNS + 通配站点），`chpl4n.cauwveawp.cc/api/site/categories/video` 直接返回 200。所以前缀轮换打不死模块。
2. **父域没有 A 记录**（`cauwveawp.cc` 裸域不解析），只能走子域。

模块的探测顺序：宿主缓存 → `KNOWN_HOSTS` → 各父域 × 已知前缀（`sfvq`/`thu`）→ 各父域 × 随机前缀，第一个能返回 `status:1` 分类的锁定 6 小时；请求中途断连会丢掉缓存立即重探。

### 换父域时改两处

- `main.js` 的 `APEXES` 加一条（如 `"新域名.cc"`）
- `manifest.json` 的 `hosts` 加一条 `"*.新域名.cc"`

### 发布页为什么没接进来自动发现

`huangguo88.pages.dev` 等发布页的 HTML 是空壳，真正地址在 `publish.js` 里，而它只列了 `huangguoai.com`、`huangguoai.ai`、`huangguoai.pages.dev`、两个 cloudfront 域名，**没有 `.cc` 父域**。所以发布页发现不了新父域，只能人工补 `APEXES`。`huangguoai.com` / `.pages.dev` 本机实测 503，`hgai56.com` 直接空响应，也没法当兜底。

## 安装

1. 下载 `hg-duanju-1.1.0.zip`。
2. 应用里 **我的 › 模块 › 手动 › 选择本地文件**，选这个 zip。
3. 装好后在 **发现** 页切换站源到「黄果短剧」。

## 本地联调

```bash
node tools/test-live.js          # 会真实访问站点，30 项断言
node tools/test-live.js 117      # 指定剧 ID 测详情与播放
```

脚本用 curl 同步执行请求，模拟 goja 宿主的 `host.fetch` / `cacheGet` / `cacheSet`，会验证：冷启动域名发现 → 随机子域可用 → 缓存被污染能自动换 → 分类/搜索/详情 → m3u8 可下载 → AES-128 密钥 16 字节 → 首个分片可下载。

## 实现要点

- 接口对下线的分类/剧返回 **HTTP 410 + `status: 0`「内容已下线」**，模块当空列表处理，不当故障。`AI换脸`、`AI魔改` 两个分类目前就是这个状态。
- 分集标题大多是剧情长句，只在是「第 N 集」这类短序号时采用，避免选集列表被长文本撑开。
- 播放地址有效期实测 ≥60 秒，交给 `host.prepareWebMedia` 重写播放列表并取密钥，不需要额外请求头。
- 剧和分集的 `id` 会写进用户追剧/记录/下载，格式 `<模块>:<剧>:<集>`，发布后不能改。

## 许可

GPL-3.0。模块只做接口适配，不存储、不分发任何内容；内容版权归原站点权利人，仅供个人学习与试看。
