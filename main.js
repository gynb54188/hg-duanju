// 黄果短剧（cauwveawp.cc 镜像）站源模块
// 站点是前后端分离的，全部数据走 JSON 接口，不用解析 HTML：
//   /api/site/categories/video                    分类
//   /api/videos?sort=hot&page=&size=              全部
//   /api/videos/category/<route>?sort=hot&page=   分类（route 如 ai-duanju）
//   /api/search?q=&page=&size=                    搜索
//   /api/videos/<id>                              详情（含 episodes）
//   POST /api/videos/<id>/episodes/<ep>/playback  播放地址（m3u8，AES-128）

const SITE = {
  baseUrl: "https://sfvq.cauwveawp.cc",
  name: "黄果短剧",
  userAgent:
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  pageSize: 24,
};

// 接口拉不到分类时的兜底（route 取自站点分类表）
const FALLBACK_CATEGORIES = [
  { id: "ai-duanju", name: "短剧" },
  { id: "ai-manju", name: "漫剧" },
  { id: "ai-huanlian", name: "AI换脸" },
  { id: "ai-mogai", name: "AI魔改" },
];

function callApi(path, options) {
  options = options || {};
  const request = {
    url: SITE.baseUrl + path,
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      Referer: SITE.baseUrl + "/",
      "User-Agent": SITE.userAgent,
    },
    timeoutMs: 15000,
    // 分类/剧集被下线时站点返回 410 + JSON，按正常响应取回再判断
    acceptStatus: [404, 410],
  };
  if (options.body) {
    request.body = options.body;
    request.headers["Content-Type"] = "application/json";
  }
  const response = host.fetch(request);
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

function truncate(text, limit) {
  const value = (text || "").trim();
  const characters = Array.from(value);
  return characters.length <= limit ? value : characters.slice(0, limit).join("") + "...";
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

function toDrama(row) {
  const sourceId = String(row.id);
  const title = truncate(row.title || row.name || "", 120) || SITE.name + " " + sourceId;
  const intro = truncate(row.description || "", 2000);
  const episodes = row.total_episodes || row.episode_count || 0;
  const drama = {
    id: host.dramaId(sourceId),
    source: host.source,
    sourceId: sourceId,
    title: title,
    name: title,
    cover: row.cover || "",
    intro: intro,
    desc: intro,
    totalEpisode: episodes,
    tags: tagNames(row),
    releaseStatus: row.is_finished ? "finished" : "ongoing",
    badge: row.is_finished ? "完结" : "",
  };
  if (row.score) {
    drama.score = String(row.score);
  }
  if (row.hot) {
    drama.heat = String(row.hot);
  }
  return drama;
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

function categories() {
  let items = null;
  try {
    const data = callApi("/api/site/categories/video");
    items = data && data.items ? data.items : null;
  } catch (failure) {
    host.log("分类接口失败，使用兜底列表：" + failure.message);
  }
  if (!items || items.length === 0) {
    return FALLBACK_CATEGORIES;
  }
  items = items.slice().sort((left, right) => (left.sort || 0) - (right.sort || 0));
  const result = [];
  for (const entry of items) {
    const id = entry.route || (entry.id === undefined ? "" : String(entry.id));
    if (id === "" || !entry.name) {
      continue;
    }
    result.push({ id: id, name: entry.name });
  }
  return result.length > 0 ? result : FALLBACK_CATEGORIES;
}

function catalogPage(page, category) {
  if (page < 1 || page > 10000) {
    throw new Error(SITE.name + "目录页码无效");
  }
  if (!validCategory(category)) {
    throw new Error(SITE.name + "分类无效");
  }
  const path = category
    ? "/api/videos/category/" + encodeURIComponent(category) + "?sort=hot&page=" + page + "&size=" + SITE.pageSize
    : "/api/videos?sort=hot&page=" + page + "&size=" + SITE.pageSize;
  const data = callApi(path) || {};
  const rows = data.items || [];
  const items = [];
  for (const row of rows) {
    items.push(toDrama(row));
  }
  return { items: items, hasMore: items.length >= SITE.pageSize };
}

function search(page, query) {
  query = (query || "").trim();
  if (query === "" || query.length > 64) {
    throw new Error(SITE.name + "搜索关键词无效");
  }
  const data =
    callApi("/api/search?q=" + encodeURIComponent(query) + "&page=" + page + "&size=" + SITE.pageSize) || {};
  const rows = data.items || [];
  const items = [];
  for (const row of rows) {
    items.push(toDrama(row));
  }
  return { items: items, hasMore: items.length >= SITE.pageSize };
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
  return host.prepareWebMedia({ url: url, referer: SITE.baseUrl + "/" }, SITE.name);
}

module.exports = {
  validCategory: validCategory,
  categories: categories,
  catalogPage: catalogPage,
  search: search,
  detail: detail,
  resolveMedia: resolveMedia,
};
