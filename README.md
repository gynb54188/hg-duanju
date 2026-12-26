# hg-duanju — 黄果短剧站源模块

guoapp（小果影视）站源模块，适配「黄果短剧」。数据全部走 JSON 接口，模块里没有一条 HTML 正则。

## 频道对齐网页

模块的频道顺序照抄网页主导航，每个频道都有对应的真实接口，不是自己编的排序：

| 模块频道 | 网页位置 | 数据源 |
| --- | --- | --- |
| 首页 | 首页「热播短剧」区块 | `GET /api/videos?sort=hot` |
| 黄果原创 | 导航「黄果原创」/ 首页「黄果原创」区块 | `GET /api/videos?is_original=1&sort=new` |
| AI短剧 | 导航「AI短剧」 | `GET /api/videos/category/ai-duanju` |
| AI漫剧 | 导航「AI漫剧」 | `GET /api/videos/category/ai-manju` |
| 最近上新 | 页脚「最近上新」/ 首页「最近上新」区块 | `GET /api/videos?sort=new` |
| 当前最热 | 页脚「热门推荐」/ 首页「热播短剧」 | `GET /api/videos?sort=hot` |
| 排行榜 | 导航「排行榜」 | `GET /api/ranks/hot` |
| #都市 等 46 个标签 | 网页 `/tag/<slug>/` 标签页 | `GET /api/videos/tag/<标签中文名>` |

核对依据：`sort=hot` 前三条 = `12 / 2833 / 117`，与首页「热播短剧」区块 SSR 的 `data-track-item-id` 完全一致；`is_original=1&sort=new` 的前几条 = `21399 / 21398 / 21396`，与首页「黄果原创」区块一致。

### 几个坑

- **类目接口给的是 4 条，但不能照抄。** `/api/site/categories/video` 返回 `ai-duanju`、`ai-manju`、`ai-huanlian`、`ai-mogai`，后两个已下线：点进去是 **HTTP 410 + `{"status":0,"msg":"内容已下线"}`**。网页导航也不显示它们。模块对每个类目先探一条，空的就跳过，结果缓存 12 小时。
- **类目名要改。** 接口 `name` 是「短剧」「漫剧」，网页导航显示「AI短剧」「AI漫剧」，模块按网页显示。
- **`sort` 参数只认 `hot` / `new`。** 传 `popular`、`xiaolan`、`watchings` 一律 `请求参数无效`。虽然 `/api/site/sorts/video` 会返回这 4 个 route，但实测 `popular`/`xiaolan`/`watchings` 三个都返回和 `hot` 同一批 id，没有区分度，所以不接。
- **排行榜是整体一次返回。** `/api/ranks/hot` 直接给 20 条带 `rank` / `metric_label` / `metric_value` 的扁平数组，没有分页参数，模块本地切片、缓存 10 分钟，角标显示 `No.1`。
- **专题不接。** `/api/topics` 是专辑级数据（15 部剧一个专题），没有 `<slug>/videos` 这类取剧列表的接口（404），硬接只能出空列表。

## 接口对照

| 用途 | 接口 |
| --- | --- |
| 类目 | `GET /api/site/categories/video` |
| 全部 / 排序 | `GET /api/videos?sort=hot\|new&page=&size=` |
| 原创 | `GET /api/videos?is_original=1&sort=new&page=&size=` |
| 类目列表 | `GET /api/videos/category/<route>?sort=hot&page=&size=` |
| 搜索 | `GET /api/search?q=&page=&size=` |
| 排行榜 | `GET /api/ranks/hot` |
| 详情 | `GET /api/videos/<id>`（含 `episodes`、`is_original`） |
| 播放 | `POST /api/videos/<id>/episodes/<ep>/playback` → `streams.main`（m3u8，AES-128） |

`<route>` 是类目的 `route` 字段（`ai-duanju`、`ai-manju`…），不是数字 `id`。

## 标签频道（1.4.0 新增）

网页的 `/tag/<slug>/` 每个标签一个页面，模块用频道 tab 一一对应，共 46 个：

- 短剧题材 25 个（乡村/荒岛/校园/都市/游戏/古风/娱乐圈/丧尸/大女主/超能力/现代/职场/犯罪/医院/恐怖/脑洞/大男主/复仇/民国/悬疑/宫廷/冒险/搞笑/街访/性转）
- 短剧架空 12 个（系统/重生/末日/穿越/修仙/仙侠/奇幻/武侠/灵异/玄幻/科幻/异界）
- 短剧男频 5 个（后宫/逆袭/赘婿/权谋/萌宅）
- 短剧女频 4 个（霸总/豪门/甜宠/虐恋）

频道名显示为 `#都市` 这种形式，排在基础频道之后。

### 接口坑

`GET /api/videos/tag/<tag>` 的 `<tag>` 必须是**标签中文名的 URL 编码**，不是 slug、也不是数字 id：

| 写法 | 结果 |
| --- | --- |
| `/api/videos/tag/%E9%83%BD%E5%B8%82`（都市） | total=1044，44 页 ✅ |
| `/api/videos/tag/dushi` | total=0 ❌ |
| `/api/videos/tag/58` | total=0 ❌ |
| `/api/videos?tag=dushi` / `?tag_id=58` | 空或 400 ❌ |

分页用 `pagination.pages` 判断 `hasMore`，比「返回条数是否等于 size」可靠（末页刚好满 24 条会误判）。`sort` 只认 `hot`（默认）和 `new`。

标签表来自 `GET /api/tags`，模块缓存 12 小时；拉不到时标签频道整体不出现，基础 7 个频道不受影响。

### 未纳入的分类

`/api/tags` 共 10 个分类约 161 个标签，模块只接了上面 4 个中性分类。剩下 `djll`（伦理）、`gyk`（共用库）、`appearance`、`play`、`changjing` 属成人向标签，没有做进频道 tab —— 站源本身 `adult: true`，App 侧已有分级门，再把这些堆成 tab 意义不大。

## 自动屏蔽「男同」（1.5.0 新增）

站点前端**没有**这个开关 —— `main.js`（311 字节的 loader）、`home-tagrow.js`、`home-hero.js` 里都搜不到「男同 / nantong / 屏蔽 / blockTag」相关逻辑。所以过滤放在模块侧。

「男同」是标签体系里的一个标签，不是独立分类：

| 项 | 值 |
| --- | --- |
| 所在分类 | `gyk`（短剧共用库） |
| slug | `nantong` |
| hot_score | 168157 |
| 对应内容量 | `/api/videos/tag/男同` → **315 部**（全站 2509 部，约 12.5%） |

列表接口的 `tags` 是**字符串数组**（如 `["超能力","都市","奇幻"]`），所以直接按名字命中就能整条丢掉，不需要额外请求：

```js
const BLOCKED_TAGS = ["男同"];
```

过滤覆盖 `catalogPage`（全部频道 + 标签频道）、`search`、排行榜 `rankList`。`detail` 不拦 —— 列表里已经出不来，追剧记录里用户自己收藏的也不该被强行挡掉。

### 每页仍然是满的

男同占 12.5%，按 24 条一页直接过滤会剩 21 条，很难看。所以接口 `size` 提到 **36**（实测接口支持 24/30/36/48），过滤后再截到 24：

```
API 返回 36 条 → 去掉男同（约 4 条）→ 截取前 24 条
```

页码按接口页一一对应，翻页不会重复、不会漏。`hasMore` 改用 `pagination.pages` 判断，不用「返回条数是否等于 24」。

`/api/videos/tag/男同` 这个标签页本身也没做成频道 —— 模块只接了 `djtc`/`jiakong`/`nanpin`/`nvpin` 四类，`gyk` 本来就不在里面，不存在「屏蔽了又给入口」的矛盾。

### 想改屏蔽范围

改 `main.js` 顶部这一行即可，标签名照抄 `/api/tags` 里的 `name`：

```js
const BLOCKED_TAGS = ["男同"];          // 只屏蔽男同
const BLOCKED_TAGS = ["男同", "女同"];  // 一起屏蔽
```

## 域名策略

站点有两个轮换轴：**父域整体换**（`cauwveawp.cc` → 别的 `.cc`），**子域前缀每次随机**（`sfvq.` / `chpl4n.` …）。

实测两个关键事实：

1. **任意随机子域都能服务**（通配 DNS + 通配站点），`chpl4n.cauwveawp.cc/api/site/categories/video` 直接返回 200。所以前缀轮换打不死模块。
2. **父域没有 A 记录**（`cauwveawp.cc` 裸域不解析），只能走子域。

模块的探测顺序：宿主缓存 → `KNOWN_HOSTS` → 各父域 × 已知前缀（`sfvq`/`thu`）→ 各父域 × 随机前缀，第一个能返回 `status:1` 类目的锁定 6 小时；请求中途断连会丢掉缓存立即重探。

### 换父域时改两处

- `main.js` 的 `APEXES` 加一条（如 `"新域名.cc"`）
- `manifest.json` 的 `hosts` 加一条 `"*.新域名.cc"`

### 发布页为什么没接进来自动发现

`huangguo88.pages.dev` 等发布页的 HTML 是空壳，真正地址在 `publish.js` 里，而它只列了 `huangguoai.com`、`huangguoai.ai`、`huangguoai.pages.dev`、两个 cloudfront 域名，**没有 `.cc` 父域**。所以发布页发现不了新父域，只能人工补 `APEXES`。`huangguoai.com` / `.pages.dev` 本机实测 503，`hgai56.com` 直接空响应，也没法当兜底。

### 封面是加密图床，必须声明 coverDecrypt（1.3.0 补，1.4.0 不变）

图床 `pic.bnghgs.cn` 返回的**不是图片**：`content-type: binary/octet-stream`，前 4 字节魔数是
`093de3b1` 或 `4fe897`，字节数恒为 16 的倍数 —— 这是 AES 密文。宿主 `nativeIsCoverImage()`
认不出图片魔数就判定「站源未返回有效海报」，App 里表现就是封面全白。

解密参数是明文写在前端的，`/static/web/js/plugins/crypto-image-protocol.js` 里：

```js
window.CryptoImageProtocol = Object.freeze(
  {"decryptEnabled": true, "decryptKey": "f5d965df75336270", "decryptIV": "97b60394abc2fbe1"}
)
```

16 个 ASCII 字符即 16 字节，对应 **AES-128-CBC + PKCS7**。用 `openssl` 验过：

```bash
openssl aes-128-cbc -d -K 66356439363564663735333336323730 \
  -iv 39376236303339346162633266626531 -in cover.bin -out cover.jpg
file cover.jpg   # JPEG image data, 1086x1448
```

模块用 `api: 2` + `capabilities: ["coverDecrypt"]` 声明这个能力，导出的
`coverDecrypt(address)` 返回 `{type:"aes-cbc", key, iv, padding:"pkcs7"}`（key/iv 用十六进制）。
宿主只在字节认不出图片时才回调它，明文图不受影响。

顺带把封面 URL 上的 `auth_key=<过期时间>-0-0-<签名>` 剥掉了：同一张图每次请求签名都不同，
会让宿主封面缓存键永远失效、每次重下。实测图床并不校验它（带签名与去签名拿到的字节
md5 完全一致），所以去掉才能命中缓存。

## 安装

1. 下载 `hg-duanju-1.5.0.zip`。
2. 应用里 **我的 › 模块 › 手动 › 选择本地文件**，选这个 zip。
3. 装好后在 **发现** 页切换站源到「黄果短剧」。

## 本地联调

```bash
node tools/test-live.js          # 会真实访问站点，66 项断言
node tools/test-live.js 117      # 指定剧 ID 测详情与播放
```

脚本用 curl 同步执行请求，模拟 goja 宿主的 `host.fetch` / `cacheGet` / `cacheSet`，会验证：冷启动域名发现 → 频道与网页导航一致 → 随机子域可用 → 缓存被污染能自动换 → 各频道列表 → 搜索/详情 → m3u8 可下载 → AES-128 密钥 16 字节 → 首个分片可下载 → 46 个标签频道可翻页 → 全频道无「男同」→ 封面能解出真图片。

## 实现要点

- 接口对下线的类目/剧返回 **HTTP 410 + `status: 0`「内容已下线」**，模块当空列表处理，不当故障。
- 分集标题大多是剧情长句，只在是「第 N 集」这类短序号时采用，避免选集列表被长文本撑开。
- 播放地址有效期实测 ≥60 秒，交给 `host.prepareWebMedia` 重写播放列表并取密钥，不需要额外请求头。
- 剧和分集的 `id` 会写进用户追剧/记录/下载，格式 `<模块>:<剧>:<集>`，发布后不能改。
- 新上的剧 `total_episodes` 可能是 0，模块用 `episodes` 实际条数兜底。
- 封面走 `coverDecrypt` 由宿主在本地解，模块不下载、不缓存图片本身。

## 许可

GPL-3.0。模块只做接口适配，不存储、不分发任何内容；内容版权归原站点权利人，仅供个人学习与试看。
