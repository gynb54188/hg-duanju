// 黄果短剧站源模块 v1.5
// 站点前后端分离，全部数据走 JSON 接口，不做 HTML 解析。
// 频道体系对齐网页主导航（首页 / 黄果原创 / AI短剧 / AI漫剧 / 专题 / 排行榜）：
//   首页        /api/videos?sort=hot                        （网页「热播短剧」区块同一套数据）
//   黄果原创    /api/videos?is_original=1&sort=new          （网页「黄果原创」区块同一套数据）
//   AI短剧      /api/videos/category/ai-duanju
//   AI漫剧      /api/videos/category/ai-manju
//   最近上新    /api/videos?sort=new                        （网页「最近上新」区块同一套数据）
//   当前最热    /api/videos?sort=hot
//   排行榜      /api/ranks/hot                              （扁平 20 条，带 rank/metric）
// 专题（/api/topics）是专辑级数据，没有剧列表接口，不放进频道。
//
// 域名策略：站点在任意子域下都服务（通配 DNS + 通配站点），前缀每会话随机；
// 父域会整体轮换。按「缓存 → 已知 → 各父域随机前缀」探测，6 小时内不再探。
//
// v1.3：图床改为 AES-128-CBC 密文输出，封面靠导出的 coverDecrypt 交给宿主本地解，
//       同时剥掉封面 URL 上每次不同的 auth_key，让宿主封面缓存能命中。
// v1.4：标签频道，网页 /tag/<slug>/ 的每个标签变成频道 tab。
// v1.5：自动屏蔽「男同」标签的内容（站点前端没有这个开关，模块侧过滤）。

const SITE = {
  name: "黄果短剧",
  userAgent:
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  pageSize: 24,
  // 接口多取一些，过滤掉屏蔽标签后再截到 pageSize，保证每页仍然是满的
  fetchSize: 36,
  probeTimeoutMs: 5000,
};

// 已知可用站点（首选，实测可用）
const KNOWN_HOSTS = ["https://sfvq.cauwveawp.cc"];

// 父域列表：站点换父域时在这里加一条，并在 manifest.json 的 hosts 加一条通配
const APEXES = ["cauwveawp.cc", "lbvrhyir.cc", "xxbgwypx.cc", "ediayikma.cc", "agdkczeyx.cc"];

// 每个父域先试这两个已知前缀，再试随机前缀（站点接受任意子域）
const SEED_PREFIXES = ["sfvq", "thu"];

const BASE_CACHE_KEY = "base-v2";
const BASE_CACHE_TTL = 6 * 60 * 60 * 1000;
const CAT_CACHE_KEY = "cats-v3";
const CAT_CACHE_TTL = 12 * 60 * 60 * 1000;
const RANK_CACHE_KEY = "rank-hot";
const RANK_CACHE_TTL = 10 * 60 * 1000;
const RANK_PAGE_SIZE = 20;
const PROBE_ATTEMPTS = 10;
const TAG_CACHE_KEY = "tags-v1";
const TAG_CACHE_TTL = 12 * 60 * 60 * 1000;
const TAG_PREFIX = "tag-";

// 屏蔽哪些标签的内容。站点前端没有「自动屏蔽」开关（main.js / home-tagrow.js /
// home-hero.js 里都没有相关逻辑），只能在模块侧过滤。
// 「男同」在 /api/tags 的 gyk（短剧共用库）分类下，slug=nantong，hot_score 168157，
// 对应 /api/videos/tag/男同 共 315 部（全站 2509 部）。
const BLOCKED_TAGS = ["男同"];

// 频道顺序贴近网页：首页 → 黄果原创 → AI 类目（接口动态） → 最近上新 → 当前最热 → 排行榜
const HEAD_CHANNELS = [
  { id: "", name: "首页" },
  { id: "original", name: "黄果原创" },
];
const TAIL_CHANNELS = [
  { id: "newest", name: "最近上新" },
  { id: "hottest", name: "当前最热" },
  { id: "ranks", name: "排行榜" },
];
// 类目接口全部失败时的兜底（route 取自站点类目表）
const FALLBACK_DYNAMIC = [
  { id: "ai-duanju", name: "AI短剧" },
  { id: "ai-manju", name: "AI漫剧" },
];
// 接口 name 是「短剧」「漫剧」，网页导航显示「AI短剧」「AI漫剧」，这里对齐网页
const CATEGORY_LABELS = {
  "ai-duanju": "AI短剧",
  "ai-manju": "AI漫剧",
};

let activeBase = "";

function randomPrefix() {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = letters.charAt(Math.floor(Math.random() * letters.length));
  const length = 4 + Math.floor(Math.random() * 3);
  for (let index = 1; index < length; index++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function readCachedBase() {
  try {
    const raw = host.cacheGet(BASE_CACHE_KEY);
    if (!raw) {
      return "";
    }
    const value = typeof raw === "string" ? raw : String(raw);
    return value.indexOf("https://") === 0 ? value : "";
  } catch (failure) {
    return "";
  }
}

function writeCachedBase(base) {
  try {
    host.cacheSet(BASE_CACHE_KEY, base, BASE_CACHE_TTL);
  } catch (failure) {
    // 缓存失败不影响使用
  }
}

function candidates() {
  const list = [];
  const push = (base) => {
    if (base && list.indexOf(base) < 0) {
      list.push(base);
    }
  };
  push(readCachedBase());
  for (const base of KNOWN_HOSTS) {
    push(base);
  }
  for (const prefix of SEED_PREFIXES) {
    for (const apex of APEXES) {
      push("https://" + prefix + "." + apex);
    }
  }
  for (const apex of APEXES) {
    push("https://" + randomPrefix() + "." + apex);
  }
  return list;
}

function probe(base) {
  try {
    const response = host.fetch({
      url: base + "/api/site/categories/video",
      headers: { Accept: "application/json", "User-Agent": SITE.userAgent },
      timeoutMs: SITE.probeTimeoutMs,
    });
    const payload = JSON.parse(response.body);
    return !!(payload && payload.status === 1 && payload.data && payload.data.items);
  } catch (failure) {
    return false;
  }
}

function resolveBase() {
  if (activeBase) {
    return activeBase;
  }
  const list = candidates();
  const limit = Math.min(list.length, PROBE_ATTEMPTS);
  for (let index = 0; index < limit; index++) {
    if (probe(list[index])) {
      activeBase = list[index];
      writeCachedBase(activeBase);
      host.log("使用站点 " + activeBase);
      return activeBase;
    }
  }
  throw new Error(SITE.name + "所有镜像都无法连接，请稍后重试或更新模块");
}

function requestJson(base, path, options) {
  options = options || {};
  const request = {
    url: base + path,
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      Referer: base + "/",
      "User-Agent": SITE.userAgent,
    },
    timeoutMs: 15000,
    // 类目/剧集被下线时站点返回 410 + JSON，按正常响应取回再判断
    acceptStatus: [404, 410],
  };
  if (options.body) {
    request.body = options.body;
    request.headers["Content-Type"] = "application/json";
  }
  let response = null;
  try {
    response = host.fetch(request);
  } catch (failure) {
    const error = new Error(SITE.name + "网络请求失败：" + (failure.message || ""));
    error.network = true;
    throw error;
  }
  let payload = null;
  try {
    payload = JSON.parse(response.body);
  } catch (failure) {
    throw new Error(SITE.name + "接口返回的不是 JSON");
  }
  if (!payload) {
    throw new Error(SITE.name + "接口返回为空");
  }
  if (payload.status === 0) {
    const message = payload.msg || "接口返回失败";
    // 「内容已下线」是空结果，交给调用方当空列表处理
    if (message.indexOf("下线") >= 0) {
      return null;
    }
    throw new Error(SITE.name + message);
  }
  return payload.data;
}

function callApi(path, options) {
  try {
    return requestJson(resolveBase(), path, options);
  } catch (failure) {
    if (failure.network) {
      // 当前域名失效，丢掉缓存换一个再试一次
      activeBase = "";
      writeCachedBase("");
      return requestJson(resolveBase(), path, options);
    }
    throw failure;
  }
}

function truncate(text, limit) {
  const value = (text || "").trim();
  const characters = Array.from(value);
  return characters.length <= limit ? value : characters.slice(0, limit).join("") + "...";
}

// 图床把封面输出成 AES-128-CBC 密文：content-type 是 binary/octet-stream，没有图片魔数，
// 字节数恒为 16 的倍数。参数取自前端 /static/web/js/plugins/crypto-image-protocol.js
// 里的 CryptoImageProtocol（decryptKey / decryptIV 是 16 个 ASCII 字符，这里转成十六进制给宿主）。
// 宿主自己认不出图片时会回调本函数；明文图宿主直接按魔数收下，不会走到这里，所以规则只影响密文。
const COVER_KEY_HEX = "66356439363564663735333336323730";
const COVER_IV_HEX = "39376236303339346162633266626531";

function coverDecrypt(address) {
  if (String(address || "").indexOf("pic.bnghgs.cn") < 0) {
    return null;
  }
  return {
    type: "aes-cbc",
    key: COVER_KEY_HEX,
    iv: COVER_IV_HEX,
    padding: "pkcs7",
  };
}

// 封面 URL 带 auth_key=过期时间-0-0-签名，同一张图每次请求签名都不同，
// 会让宿主的封面缓存键永远变新、每次都重下。实测图床并不校验它
// （带签名与去掉签名拿到的字节 md5 完全一致），所以剥掉，缓存才能命中。
function cleanCover(url) {
  const raw = String(url || "");
  if (raw.indexOf("pic.bnghgs.cn") < 0) {
    return raw;
  }
  const cut = raw.indexOf("?");
  return cut >= 0 ? raw.slice(0, cut) : raw;
}

function tagNames(row) {
  const names = [];
  const source = row.tag_links || row.tags || [];
  for (const entry of source) {
    const name = typeof entry === "string" ? entry : entry && entry.name;
    if (name && names.indexOf(name) < 0 && names.length < 8) {
      names.push(name);
    }
  }
  return names;
}

function badgeOf(row) {
  const badges = [];
  if (row.is_original) {
    badges.push("原创");
  }
  if (row.is_finished) {
    badges.push("完结");
  }
  return badges.join(" · ");
}

function toDrama(row) {
  const sourceId = String(row.id === undefined ? row.video_id : row.id);
  const title = truncate(row.title || row.name || "", 120) || SITE.name + " " + sourceId;
  const intro = truncate(row.description || "", 2000);
  const episodes = row.total_episodes || row.episode_count || 0;
  const drama = {
    id: host.dramaId(sourceId),
    source: host.source,
    sourceId: sourceId,
    title: title,
    name: title,
    cover: cleanCover(row.cover),
    intro: intro,
    desc: intro,
    totalEpisode: episodes,
    tags: tagNames(row),
    releaseStatus: row.is_finished ? "finished" : "ongoing",
    badge: badgeOf(row),
  };
  if (row.score) {
    drama.score = String(row.score);
  }
  if (row.hot) {
    drama.heat = String(row.hot);
  }
  return drama;
}

// 列表接口的 tags 是字符串数组（如 ["超能力","都市","奇幻"]），直接按名字命中
function isBlocked(row) {
  if (!row) {
    return false;
  }
  const tags = row.tags || row.tag_links || [];
  for (const entry of tags) {
    const name = typeof entry === "string" ? entry : entry && entry.name;
    if (name && BLOCKED_TAGS.indexOf(name) >= 0) {
      return true;
    }
  }
  return false;
}

// 把原始 rows 转成剧集，跳过被屏蔽的，最多取 limit 条
function pickDramas(rows, limit) {
  const items = [];
  for (const row of rows) {
    if (isBlocked(row)) {
      continue;
    }
    items.push(toDrama(row));
    if (items.length >= limit) {
      break;
    }
  }
  return items;
}

// 有 pagination.pages 就用它判断，否则回退到「本页是否取满」
function moreOf(data, page, count) {
  const pagination = (data && data.pagination) || {};
  const pages = Number(pagination.pages || 0);
  if (pages > 0) {
    return page < pages;
  }
  return count >= SITE.pageSize;
}

// 分集标题多数是剧情长句，只在是「第N集」这类短序号时采用，避免选集列表被长文本撑开
function chapterTitle(episode) {
  const number = Number(episode.ep_num);
  const raw = (episode.title || "").trim();
  if (raw && Array.from(raw).length <= 12 && raw.indexOf("第") === 0) {
    return raw;
  }
  return "第 " + number + " 集";
}

function validCategory(category) {
  if (category === "") {
    return true;
  }
  return /^[a-z0-9][a-z0-9-]{0,31}$/.test(category);
}

// 已下线的类目点进去是空的，网页导航也不显示，这里探测一次并缓存结果
function categoryAlive(base, route) {
  try {
    const response = host.fetch({
      url: base + "/api/videos/category/" + encodeURIComponent(route) + "?page=1&size=1",
      headers: {
        Accept: "application/json",
        Referer: base + "/",
        "User-Agent": SITE.userAgent,
      },
      timeoutMs: 8000,
      acceptStatus: [404, 410],
    });
    const payload = JSON.parse(response.body);
    if (!payload || payload.status !== 1) {
      return false;
    }
    const data = payload.data || {};
    return (data.items || []).length > 0;
  } catch (failure) {
    return false;
  }
}

function readCachedCategories() {
  try {
    const raw = host.cacheGet(CAT_CACHE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(String(raw));
    return parsed && parsed.length > 0 ? parsed : null;
  } catch (failure) {
    return null;
  }
}

function dynamicCategories(base) {
  const cached = readCachedCategories();
  if (cached) {
    return cached;
  }
  let items = null;
  try {
    const data = callApi("/api/site/categories/video");
    items = data && data.items ? data.items : null;
  } catch (failure) {
    host.log("类目接口失败：" + failure.message);
  }
  if (!items || items.length === 0) {
    return FALLBACK_DYNAMIC;
  }
  items = items.slice().sort((left, right) => (left.sort || 0) - (right.sort || 0));
  const alive = [];
  const limit = Math.min(items.length, 8);
  for (let index = 0; index < limit; index++) {
    const entry = items[index];
    const id = entry.route || (entry.id === undefined ? "" : String(entry.id));
    if (id === "" || !entry.name) {
      continue;
    }
    if (categoryAlive(base, id)) {
      alive.push({ id: id, name: CATEGORY_LABELS[id] || entry.name });
    } else {
      host.log("类目 " + id + " 无内容，已跳过");
    }
  }
  const result = alive.length > 0 ? alive : FALLBACK_DYNAMIC;
  try {
    host.cacheSet(CAT_CACHE_KEY, JSON.stringify(result), CAT_CACHE_TTL);
  } catch (failure) {
    // 缓存失败不影响使用
  }
  return result;
}

// ---- 标签频道（网页 /tag/<slug>/ 的对应实现）----
// 接口是 GET /api/videos/tag/<标签中文名>，注意参数是中文名：
// 传 slug（dushi）或数字 id（58）都返回 items:[] total:0，只有传「都市」才出数据。
const TAG_CATEGORY_CODES = ["djtc", "jiakong", "nanpin", "nvpin"];

function tagChannels() {
  try {
    const raw = host.cacheGet(TAG_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(String(raw));
      if (parsed && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (failure) {
    // 坏缓存忽略
  }
  const data = callApi("/api/tags");
  const groups = (data && data.categories) || [];
  const list = [];
  for (const group of groups) {
    if (TAG_CATEGORY_CODES.indexOf(group.code) < 0) {
      continue;
    }
    const rows = (group.tags || []).slice();
    rows.sort((left, right) => (right.hot_score || 0) - (left.hot_score || 0));
    for (const row of rows) {
      if (!row.slug || !row.name) {
        continue;
      }
      list.push({ id: TAG_PREFIX + row.slug, name: row.name });
    }
  }
  try {
    host.cacheSet(TAG_CACHE_KEY, JSON.stringify(list), TAG_CACHE_TTL);
  } catch (failure) {
    // 缓存失败不影响使用
  }
  return list;
}

function tagNameOf(category) {
  for (const tag of tagChannels()) {
    if (tag.id === category) {
      return tag.name;
    }
  }
  return "";
}

function categories() {
  const base = resolveBase();
  const result = [];
  for (const channel of HEAD_CHANNELS) {
    result.push({ id: channel.id, name: channel.name });
  }
  for (const entry of dynamicCategories(base)) {
    result.push({ id: entry.id, name: entry.name });
  }
  for (const channel of TAIL_CHANNELS) {
    result.push({ id: channel.id, name: channel.name });
  }
  // 标签频道放最后，不打乱已有频道顺序
  try {
    for (const tag of tagChannels()) {
      result.push({ id: tag.id, name: "#" + tag.name });
    }
  } catch (failure) {
    host.log("标签频道获取失败：" + failure.message);
  }
  return result;
}

// 排行榜是整体一次返回（约 20 条），本地切片分页并缓存 10 分钟
function rankList() {
  try {
    const raw = host.cacheGet(RANK_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(String(raw));
      if (parsed && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (failure) {
    // 忽略坏缓存
  }
  const data = callApi("/api/ranks/hot") || {};
  const rows = data.items || [];
  const list = [];
  for (const row of rows) {
    if (!row || !row.video_id || isBlocked(row)) {
      continue;
    }
    const drama = toDrama({
      id: row.video_id,
      title: row.title,
      cover: row.cover,
      episode_count: row.episode_count,
      is_finished: row.is_finished,
      tags: row.tags,
      score: row.score,
    });
    drama.badge = "No." + (row.rank || list.length + 1);
    drama.intro = (row.metric_label || "热度") + " " + (row.metric_value || 0);
    drama.desc = drama.intro;
    drama.heat = row.metric_value ? String(row.metric_value) : drama.heat;
    list.push(drama);
  }
  try {
    host.cacheSet(RANK_CACHE_KEY, JSON.stringify(list), RANK_CACHE_TTL);
  } catch (failure) {
    // 缓存失败不影响使用
  }
  return list;
}

function catalogPath(page, category) {
  if (category === "newest") {
    return "/api/videos?sort=new&page=" + page + "&size=" + SITE.fetchSize;
  }
  if (category === "original") {
    return "/api/videos?is_original=1&sort=new&page=" + page + "&size=" + SITE.fetchSize;
  }
  if (category === "" || category === "hottest") {
    return "/api/videos?sort=hot&page=" + page + "&size=" + SITE.fetchSize;
  }
  return "/api/videos/category/" + encodeURIComponent(category) + "?sort=hot&page=" + page + "&size=" + SITE.fetchSize;
}

function catalogPage(page, category) {
  if (page < 1 || page > 10000) {
    throw new Error(SITE.name + "目录页码无效");
  }
  if (!validCategory(category)) {
    throw new Error(SITE.name + "分类无效");
  }
  if (category.indexOf(TAG_PREFIX) === 0) {
    const tag = tagNameOf(category);
    if (tag === "") {
      throw new Error(SITE.name + "标签不存在，请刷新频道");
    }
    const tagPath =
      "/api/videos/tag/" + encodeURIComponent(tag) + "?page=" + page + "&size=" + SITE.fetchSize;
    const tagData = callApi(tagPath) || {};
    const tagItems = pickDramas(tagData.items || [], SITE.pageSize);
    return { items: tagItems, hasMore: moreOf(tagData, page, tagItems.length) };
  }
  if (category === "ranks") {
    const all = rankList();
    const start = (page - 1) * RANK_PAGE_SIZE;
    return {
      items: all.slice(start, start + RANK_PAGE_SIZE),
      hasMore: start + RANK_PAGE_SIZE < all.length,
    };
  }
  const data = callApi(catalogPath(page, category)) || {};
  const items = pickDramas(data.items || [], SITE.pageSize);
  return { items: items, hasMore: moreOf(data, page, items.length) };
}

function search(page, query) {
  query = (query || "").trim();
  if (query === "" || query.length > 64) {
    throw new Error(SITE.name + "搜索关键词无效");
  }
  const data =
    callApi("/api/search?q=" + encodeURIComponent(query) + "&page=" + page + "&size=" + SITE.fetchSize) || {};
  const items = pickDramas(data.items || [], SITE.pageSize);
  return { items: items, hasMore: moreOf(data, page, items.length) };
}

function detail(sourceId) {
  if (!/^\d{1,10}$/.test((sourceId || "").trim())) {
    throw new Error(SITE.name + "剧集 ID 无效");
  }
  const data = callApi("/api/videos/" + encodeURIComponent(sourceId));
  if (!data) {
    throw new Error(SITE.name + "剧集不存在");
  }
  const drama = toDrama(data);
  const rows = data.episodes || [];
  const chapters = [];
  const seen = {};
  for (const episode of rows) {
    const number = Number(episode.ep_num);
    if (!number || seen[number]) {
      continue;
    }
    seen[number] = true;
    chapters.push({
      id: host.chapterId(sourceId, String(number)),
      source: host.source,
      title: chapterTitle(episode),
      currentEpisode: number,
    });
  }
  if (chapters.length === 0) {
    throw new Error(SITE.name + "该剧暂无分集");
  }
  chapters.sort((left, right) => left.currentEpisode - right.currentEpisode);
  drama.totalEpisode = chapters.length;
  return { drama: drama, chapters: chapters };
}

// 分集 id 格式 <模块>:<剧>:<集>，解析回来拿剧和集号
function parseChapter(chapter) {
  const prefix = host.source + ":";
  const id = chapter && chapter.id ? String(chapter.id) : "";
  if (id.indexOf(prefix) !== 0) {
    return null;
  }
  const parts = id.slice(prefix.length).split(":");
  if (parts.length !== 2 || !/^\d{1,10}$/.test(parts[0]) || !/^\d{1,6}$/.test(parts[1])) {
    return null;
  }
  return { sourceId: parts[0], episode: parts[1] };
}

function resolveMedia(task) {
  const parsed = parseChapter(task && task.chapter);
  if (!parsed) {
    throw new Error(SITE.name + "分集信息无效，请刷新详情");
  }
  const data = callApi(
    "/api/videos/" + parsed.sourceId + "/episodes/" + parsed.episode + "/playback",
    { method: "POST", body: "{}" }
  );
  const streams = (data && data.streams) || {};
  const url = streams.main || streams.preview || "";
  if (url === "") {
    throw new Error(SITE.name + "该集暂无可用播放地址");
  }
  // playlist 是 AES-128 加密的 m3u8，key 地址自带 auth_key，交给宿主重写与解密
  return host.prepareWebMedia({ url: url, referer: resolveBase() + "/" }, SITE.name);
}

module.exports = {
  validCategory: validCategory,
  categories: categories,
  catalogPage: catalogPage,
  search: search,
  detail: detail,
  resolveMedia: resolveMedia,
  coverDecrypt: coverDecrypt,
};
