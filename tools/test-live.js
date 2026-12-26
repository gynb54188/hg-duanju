// 真机联调：node tools/test-live.js [剧ID]
// 用 curl 同步执行请求，模拟 goja 宿主的 host.fetch，一路验证到分片可下载。
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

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

const host = {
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
  prepareWebMedia: (media, sourceName) => Object.assign({}, media, { preparedBy: sourceName }),
  log: (message) => console.log("[module] " + message),
};

const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
const sandbox = { exports: {} };
new Function("module", "exports", "host", "encodeURIComponent", "JSON", "Number", "String", "Array", "Object", "RegExp", "Error", code)(
  sandbox,
  sandbox.exports,
  host,
  encodeURIComponent,
  JSON,
  Number,
  String,
  Array,
  Object,
  RegExp,
  Error
);
const mod = sandbox.exports;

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

console.log("--- categories ---");
const cats = mod.categories();
ok("分类数量 >= 3", cats.length >= 3);
ok("分类 id 是 route 形式", cats.every((c) => /^[a-z0-9-]+$/.test(c.id)), JSON.stringify(cats));

console.log("--- catalogPage(全部) ---");
const all = mod.catalogPage(1, "");
ok("全部有内容", all.items.length > 0, "条数=" + all.items.length);
ok("hasMore 为真", all.hasMore === true);
ok("首条 id 前缀正确", all.items[0].id.startsWith("hg-duanju:"), all.items[0].id);
ok("封面是 http(s)", /^https?:\/\//.test(all.items[0].cover), all.items[0].cover.slice(0, 60));
ok("剧名非空", all.items[0].title.length > 0, all.items[0].title);

console.log("--- catalogPage(分类) ---");
let cat = null;
let catId = "";
for (const entry of cats) {
  const result = mod.catalogPage(1, entry.id);
  if (result.items.length > 0) {
    cat = result;
    catId = entry.id;
    break;
  }
  console.log("      分类 " + entry.id + " 为空（接口标记已下线）");
}
ok("至少一个分类有内容", cat !== null, catId ? catId + " 条数=" + cat.items.length : "全部为空");
if (cat) {
  ok("分类条目 id 唯一", new Set(cat.items.map((item) => item.id)).size === cat.items.length);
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
