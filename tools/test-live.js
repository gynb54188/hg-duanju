// 真机联调：node tools/test-live.js [剧ID]
// 用 curl 同步执行请求，模拟 goja 宿主的 host.fetch，一路验证到分片可下载。
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const cacheStore = {};

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function curl(url, options) {
  options = options || {};
  const stamp = process.pid + "-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);
  const bodyPath = path.join(os.tmpdir(), "hgtest-" + stamp + ".bin");
  const headPath = path.join(os.tmpdir(), "hgtest-" + stamp + ".hdr");
  const args = ["-sS", "--max-time", "25", "-L", "-A", shellQuote(UA), "-D", shellQuote(headPath), "-o", shellQuote(bodyPath)];
  if (options.method === "POST") {
    args.push("-X", "POST", "-H", shellQuote("Content-Type: application/json"), "--data", shellQuote(options.body || "{}"));
  }
  args.push(shellQuote(url));
  execSync("curl " + args.join(" "), { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const headers = fs.existsSync(headPath) ? fs.readFileSync(headPath, "utf8") : "";
  const codes = headers.match(/^HTTP\/[\d.]+ (\d{3})/gm) || [];
  const status = codes.length > 0 ? Number(codes[codes.length - 1].slice(-3)) : 0;
  const buffer = fs.existsSync(bodyPath) ? fs.readFileSync(bodyPath) : Buffer.alloc(0);
  fs.rmSync(bodyPath, { force: true });
  fs.rmSync(headPath, { force: true });
  return { status: status, buffer: buffer, body: buffer.toString("utf8") };
}

function makeHost() {
  return {
    source: "hg-duanju",
    dramaId: (sourceId) => "hg-duanju:" + sourceId,
    chapterId: (sourceId, key) => "hg-duanju:" + sourceId + ":" + key,
    fetch: (request) => {
      const response = curl(request.url, request);
      const accepted = (request.acceptStatus || []).indexOf(response.status) >= 0;
      if (response.status >= 400 && !accepted) {
        throw Object.assign(new Error("HTTP " + response.status + " " + request.url), {
          status: response.status,
          body: response.body,
        });
      }
      return response;
    },
    cacheGet: (key) => (Object.prototype.hasOwnProperty.call(cacheStore, key) ? cacheStore[key] : ""),
    cacheSet: (key, value) => {
      cacheStore[key] = value;
    },
    prepareWebMedia: (media, sourceName) => Object.assign({}, media, { preparedBy: sourceName }),
    log: (message) => console.log("[module] " + message),
  };
}

const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");

function loadModule() {
  const sandbox = { exports: {} };
  new Function("module", "exports", "host", "encodeURIComponent", "JSON", "Number", "String", "Array", "Object", "RegExp", "Error", "Math", code)(
    sandbox,
    sandbox.exports,
    makeHost(),
    encodeURIComponent,
    JSON,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    Math
  );
  return sandbox.exports;
}

function freshCache() {
  delete cacheStore["base-v2"];
  delete cacheStore["cats-v3"];
  delete cacheStore["rank-hot"];
  delete cacheStore["tags-v1"];
}

let pass = 0;
let fail = 0;
function ok(name, condition, detail) {
  if (condition) {
    pass++;
    console.log("PASS  " + name + (detail ? "  " + detail : ""));
  } else {
    fail++;
    console.log("FAIL  " + name + (detail ? "  " + detail : ""));
  }
}

console.log("--- 冷启动：域名发现 ---");
freshCache();
const mod = loadModule();
const cats = mod.categories();
ok("频道数量 >= 5", cats.length >= 5, JSON.stringify(cats.map((c) => c.name)));
ok("锁定基础域名并写入缓存", /^https:\/\/[a-z0-9.-]+$/.test(cacheStore["base-v2"] || ""), cacheStore["base-v2"]);

console.log("--- 频道对齐网页主导航 ---");
const names = cats.map((c) => c.name);
const ids = cats.map((c) => c.id);
ok("有「首页」", names.indexOf("首页") >= 0);
ok("有「黄果原创」", names.indexOf("黄果原创") >= 0);
ok("有「AI短剧」", names.indexOf("AI短剧") >= 0 && ids.indexOf("ai-duanju") >= 0);
ok("有「AI漫剧」", names.indexOf("AI漫剧") >= 0 && ids.indexOf("ai-manju") >= 0);
ok("有「最近上新」", names.indexOf("最近上新") >= 0);
ok("有「排行榜」", names.indexOf("排行榜") >= 0);
ok("首页排第一", ids[0] === "", ids.slice(0, 3).join(","));
ok("下线类目已隐藏", ids.indexOf("ai-huanlian") < 0 && ids.indexOf("ai-mogai") < 0, ids.join(","));

console.log("--- 通配子域可用性（模块的兜底依据）---");
function randomPrefix() {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = letters.charAt(Math.floor(Math.random() * letters.length));
  for (let index = 1; index < 6; index++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}
const randomHost = randomPrefix() + ".cauwveawp.cc";
const randomProbe = curl("https://" + randomHost + "/api/site/categories/video");
ok("随机子域也能返回类目", randomProbe.status === 200 && randomProbe.body.indexOf('"status":1') >= 0, randomHost);

console.log("--- 缓存被污染时能自动换域名 ---");
cacheStore["base-v2"] = "https://dead.invalid.example";
const mod2 = loadModule();
const hottest2 = mod2.catalogPage(1, "hottest");
ok("跳过死域名后仍拿到列表", hottest2.items.length > 0, "缓存已改写为 " + cacheStore["base-v2"]);

console.log("--- catalogPage(首页) ---");
const all = mod.catalogPage(1, "");
ok("首页有内容", all.items.length > 0, "条数=" + all.items.length);
ok("hasMore 为真", all.hasMore === true);
ok("首条 id 前缀正确", all.items[0].id.startsWith("hg-duanju:"), all.items[0].id);
ok("封面是 http(s)", /^https?:\/\//.test(all.items[0].cover), all.items[0].cover.slice(0, 60));
ok("剧名非空", all.items[0].title.length > 0, all.items[0].title);

console.log("--- 封面图（加密图床，必须能解出真图片）---");
// 站点把封面放在 pic.bnghgs.cn 上以 AES-128-CBC 密文输出。
// 只校验「是 http 地址」会漏掉这种问题：地址对、内容不是图，App 里就是一片空白。
const coverUrl = all.items[0].cover;
ok("封面地址已剥离 auth_key", coverUrl.indexOf("auth_key") < 0, coverUrl.slice(0, 70));
const coverRes = curl(coverUrl, { headers: { Referer: cacheStore["base-v2"] + "/" } });
ok("封面可下载", coverRes.status === 200 && coverRes.buffer.length > 1000, "HTTP " + coverRes.status + " " + coverRes.buffer.length + "B");
const coverHead = coverRes.buffer.slice(0, 4).toString("hex");
const plainImage =
  coverHead.indexOf("ffd8ff") === 0 || coverHead.indexOf("89504e47") === 0 ||
  coverHead === "47494638" || coverRes.buffer.slice(8, 12).toString() === "WEBP";
console.log("      封面原始字节魔数=" + coverHead + (plainImage ? "（明文图，无需解密）" : "（密文，走 coverDecrypt）"));
if (!plainImage) {
  const rule = mod.coverDecrypt(coverUrl);
  ok("coverDecrypt 给了规则", !!rule && rule.type === "aes-cbc", JSON.stringify(rule));
  if (rule) {
    const piv = crypto.createDecipheriv(
      "aes-" + Buffer.from(rule.key, "hex").length * 8 + "-cbc",
      Buffer.from(rule.key, "hex"),
      Buffer.from(rule.iv, "hex")
    );
    let decoded = null;
    try {
      decoded = Buffer.concat([piv.update(coverRes.buffer), piv.final()]);
    } catch (error) {
      decoded = null;
    }
    const head = decoded ? decoded.slice(0, 4).toString("hex") : "";
    const isImage =
      !!decoded && (head.indexOf("ffd8ff") === 0 || head.indexOf("89504e47") === 0 || head === "47494638");
    ok("按规则解密后是真图片", isImage, decoded ? "解出 " + decoded.length + "B 魔数=" + head : "解密失败");
    if (isImage) {
      fs.writeFileSync(path.join(os.tmpdir(), "hg-cover-check.jpg"), decoded);
      console.log("      预览文件：" + path.join(os.tmpdir(), "hg-cover-check.jpg"));
    }
  }
}

console.log("--- 标签频道（网页 /tag/<slug>/ 的对应实现）---");
// 站点接口是 GET /api/videos/tag/<标签中文名>：传 slug 或数字 id 都返回空列表，
// 传中文名才出数据。模块把短剧题材/架空/男频/女频四类标签做成频道 tab。
const tagChannels = cats.filter((item) => item.id.indexOf("tag-") === 0);
ok("生成了标签频道", tagChannels.length > 0, tagChannels.length + " 个");
ok("标签频道命名带 #", tagChannels.length === 0 || tagChannels[0].name.indexOf("#") === 0, tagChannels[0] && tagChannels[0].name);
ok(
  "标签频道 id 合法",
  tagChannels.every((item) => /^tag-[a-z0-9-]+$/.test(item.id)),
  tagChannels.map((item) => item.id).slice(0, 5).join(",")
);
ok(
  "基础频道顺序未被标签打乱",
  cats[0].id === "" && cats[1].id === "original",
  "首个频道 " + cats[0].id
);
const tagFirst = mod.catalogPage(1, "tag-dushi");
ok("标签频道能出列表", tagFirst.items.length > 0, tagFirst.items.length + " 条");
ok("标签频道 hasMore 正确", tagFirst.hasMore === true);
ok(
  "标签频道条目字段完整",
  tagFirst.items.every((item) => item.sourceId && item.title && item.cover && item.cover.indexOf("auth_key") < 0)
);
const tagSecond = mod.catalogPage(2, "tag-dushi");
ok(
  "标签频道翻页不重复",
  tagSecond.items.length > 0 && tagSecond.items[0].sourceId !== tagFirst.items[0].sourceId,
  tagFirst.items[0].sourceId + " -> " + (tagSecond.items[0] && tagSecond.items[0].sourceId)
);
// 末页页数跟着接口的 size 走（模块用 fetchSize=36 多取再过滤），不写死
const tagMeta = JSON.parse(
  curl(cacheStore["base-v2"] + "/api/videos/tag/" + encodeURIComponent("都市") + "?page=1&size=36").body
).data.pagination;
const tagLast = mod.catalogPage(tagMeta.pages, "tag-dushi");
ok("标签频道末页 hasMore 为 false", tagLast.hasMore === false, "第 " + tagMeta.pages + " 页，" + tagLast.items.length + " 条");
ok("标签频道末页仍有内容", tagLast.items.length > 0, "总 " + tagMeta.total + " 部");
expectThrow("非法标签频道抛错", () => mod.catalogPage(1, "tag-nosuchslug"));
ok("validCategory 接受标签频道", mod.validCategory("tag-dushi") === true);

console.log("--- 屏蔽「男同」（模块侧过滤，站点没有这个开关）---");
// 「男同」在 /api/tags 的 gyk 分类下，/api/videos/tag/男同 共 315 部；
// 列表接口的 tags 是字符串数组，直接按名字命中后整条丢掉。
const hasNantong = (item) => (item.tags || []).indexOf("男同") >= 0;
let blockChecked = 0;
let blockLeaked = 0;
for (const entry of cats) {
  const result = mod.catalogPage(1, entry.id);
  blockChecked += result.items.length;
  blockLeaked += result.items.filter(hasNantong).length;
}
ok("全部频道首页无「男同」", blockLeaked === 0, "扫描 " + blockChecked + " 条，漏出 " + blockLeaked + " 条");
let deepChecked = 0;
let deepLeaked = 0;
for (let deepPage = 1; deepPage <= 4; deepPage++) {
  const deep = mod.catalogPage(deepPage, "newest");
  deepChecked += deep.items.length;
  deepLeaked += deep.items.filter(hasNantong).length;
}
ok("最近上新翻 4 页无「男同」", deepLeaked === 0, "扫描 " + deepChecked + " 条");
ok("过滤后首页仍满 24 条", mod.catalogPage(1, "").items.length === 24, mod.catalogPage(1, "").items.length + " 条");
ok("过滤后标签频道仍满 24 条", mod.catalogPage(1, "tag-dushi").items.length === 24);
const blockedSearch = mod.search(1, "男");
ok("搜索也被过滤", blockedSearch.items.filter(hasNantong).length === 0, "命中 " + blockedSearch.items.length + " 条");

console.log("--- catalogPage(最近上新) ---");
const newest = mod.catalogPage(1, "newest");
ok("最近上新有内容", newest.items.length > 0, "条数=" + newest.items.length);
ok("与首页排序不同", newest.items[0].id !== all.items[0].id, "上新首条=" + newest.items[0].sourceId + " 首页首条=" + all.items[0].sourceId);

console.log("--- catalogPage(黄果原创) ---");
const original = mod.catalogPage(1, "original");
ok("原创有内容", original.items.length > 0, "条数=" + original.items.length);
ok("全部标原创", original.items.every((item) => (item.badge || "").indexOf("原创") >= 0), "首条=" + original.items[0].title);

console.log("--- catalogPage(排行榜) ---");
const ranks = mod.catalogPage(1, "ranks");
ok("排行榜有内容", ranks.items.length >= 5, "条数=" + ranks.items.length);
ok("带名次角标", /^No\.\d+$/.test(ranks.items[0].badge || ""), ranks.items[0].badge);
ok("带热度文案", /指数|热度|播放/.test(ranks.items[0].intro || ""), ranks.items[0].intro);
ok("第2页为空且 hasMore=false", mod.catalogPage(2, "ranks").items.length === 0 && mod.catalogPage(2, "ranks").hasMore === false);

console.log("--- catalogPage(AI 类目) ---");
let cat = null;
let catId = "";
for (const entry of cats) {
  if (entry.id === "" || ["newest", "hottest", "original", "ranks"].indexOf(entry.id) >= 0) {
    continue;
  }
  const result = mod.catalogPage(1, entry.id);
  if (result.items.length > 0) {
    cat = result;
    catId = entry.id;
    break;
  }
}
ok("至少一个类目有内容", cat !== null, catId ? catId + " 条数=" + cat.items.length : "全部为空");
if (cat) {
  ok("类目条目 id 唯一", new Set(cat.items.map((item) => item.id)).size === cat.items.length);
}

console.log("--- search ---");
const searched = mod.search(1, "总裁");
ok("搜索命中", searched.items.length > 0, "条数=" + searched.items.length);

console.log("--- detail ---");
const target = process.argv[2] || all.items[0].sourceId;
const detail = mod.detail(target);
ok("详情有剧名", detail.drama.title.length > 0, detail.drama.title);
ok("详情有分集", detail.chapters.length > 0, "分集数=" + detail.chapters.length);
ok("分集 id 格式", detail.chapters[0].id === "hg-duanju:" + target + ":1", detail.chapters[0].id);
ok("分集标题不超长", Array.from(detail.chapters[0].title).length <= 12, detail.chapters[0].title);
ok("简介已截断", (detail.drama.intro || "").length <= 2003, "长度=" + (detail.drama.intro || "").length);

console.log("--- resolveMedia ---");
const media = mod.resolveMedia({ dramaId: detail.drama.id, chapter: detail.chapters[0], index: 1 });
ok("播放地址是 m3u8", /\.m3u8/.test(media.url), media.url.slice(0, 70));
ok("过了 prepareWebMedia", media.preparedBy === "黄果短剧");
ok("referer 指向当前域名", (media.referer || "").indexOf(cacheStore["base-v2"]) === 0, media.referer);
const playlist = curl(media.url);
ok("m3u8 可下载", playlist.status === 200 && playlist.body.indexOf("#EXTM3U") >= 0, "长度=" + playlist.body.length);
ok("是 AES-128 加密", playlist.body.indexOf("EXT-X-KEY") >= 0 && playlist.body.indexOf("AES-128") >= 0);
const keyLine = (playlist.body.match(/URI="([^"]+)"/) || [])[1];
const key = keyLine ? curl(keyLine) : { status: 0, buffer: Buffer.alloc(0) };
ok("密钥可下载 16 字节", key.status === 200 && key.buffer.length === 16, "字节=" + key.buffer.length);
const segment = (playlist.body.match(/https?:\/\/[^\s#]+\.ts[^\s]*/) || [])[0];
const seg = segment ? curl(segment) : { status: 0, buffer: Buffer.alloc(0) };
ok("首个分片可下载", seg.status === 200 && seg.buffer.length > 10000, "字节=" + seg.buffer.length);

console.log("--- 非法入参 ---");
function expectThrow(name, fn) {
  try {
    fn();
    fail++;
    console.log("FAIL  " + name + " 期望抛错");
  } catch (error) {
    pass++;
    console.log("PASS  " + name + " 抛错：" + error.message);
  }
}
expectThrow("分类非法", () => mod.catalogPage(1, "不合法 分类"));
expectThrow("页码非法", () => mod.catalogPage(0, ""));
expectThrow("空关键词", () => mod.search(1, "  "));
expectThrow("剧 ID 非法", () => mod.detail("abc"));
expectThrow("分集 ID 非法", () => mod.resolveMedia({ chapter: { id: "xx:yy" } }));

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail === 0 ? 0 : 1);
