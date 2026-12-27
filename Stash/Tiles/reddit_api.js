const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

// ---- 本脚本配置 ----
// 允许出现的业务域名：/.json 只在 reddit.com 上有效，redd.it 是短链/媒体域名，
// 首页类请求偶尔会跳到 old.reddit.com、www.reddit.com、i.redd.it 这些子域，
// 都属于 Reddit 自家落地目标；只有跳到这两个之外的域名才判被地区重定向。
const DOMAINS = ["reddit.com", "redd.it"]
const COLOR = "#34C759"

// 整个 tile 的 $done 总预算：超过就立刻用「网络错误」收尾，绝不让面板停在「检测中…」
const TILE_BUDGET_MS = 10000

function request(method, params, budgetMs) {
  // 显式调用 $httpClient.get / $httpClient.post：不能把方法取出来再调，
  // 原生桥接对象脱离 receiver 会丢 this（真机上可能 TypeError）。
  const cap = typeof budgetMs === "number" && budgetMs > 0 ? budgetMs : TILE_BUDGET_MS
  // params.timeout 只留给 Stash 自己用；这里的兜底时刻取「声明超时」与「剩余预算」的较小值
  const declared = params && Number(params.timeout) > 0 ? Number(params.timeout) * 1000 : Infinity
  const limit = Math.max(500, Math.min(declared, cap))
  // 运行时没有 setTimeout 时退化为「不超时」，至少不让脚本整体崩溃
  const later = typeof setTimeout === "function" ? setTimeout : (fn, ms) => {}

  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      if (typeof clearTimeout === "function") clearTimeout(timer)
      resolve(value)
    }

    const timer = later(() => finish({ error: "timeout" }), limit)
    const callback = (error, response, data) => finish({ error, response, data })
    const upper = String(method || "").toUpperCase()
    if (upper === "POST") $httpClient.post(params, callback)
    else $httpClient.get(params, callback)
  })
}

function isChinese() {
  const lang = ($environment.language || "").toLowerCase()
  return lang.startsWith("zh")
}

function text(zh, en) {
  return isChinese() ? zh : en
}

// response 缺失时不要抛 TypeError，交给分支判断
function statusOf(response) {
  if (!response) return undefined
  return response.status || response.statusCode
}

// 状态码缺失时说「无响应」而不是拼出 undefined
function codeOf(status) {
  return status === undefined || status === null ? "no response" : String(status)
}

// Cloudflare 挑战页：反爬拦截既不是地区封锁，也不能当「可用」，必须单列。
// 只认语义强特征（挑战页独有文案）；单独的 challenge-platform 可能出现在
// 正常页面引用的静态资源里，不作为依据。
function isChallenge(status, body) {
  const lower = String(body || "").toLowerCase()
  const strong =
    lower.includes("just a moment") ||
    lower.includes("enable javascript and cookies") ||
    lower.includes("cf-chl") ||
    lower.includes("checking your browser")
  if (!strong) return false
  return status === 200 || status === 403 || status === 503 || status === undefined
}

// 大小写不敏感地读响应头
function header(headers, name) {
  const lower = String(name).toLowerCase()
  const source = headers || {}
  for (const key in source) {
    if (key.toLowerCase() === lower) return source[key]
  }
  return undefined
}

// 大小写不敏感地判断 host 是否属于 DOMAINS（允许 www. / m. 之类的子域）
function isDomain(host) {
  const lower = String(host || "").toLowerCase()
  if (!lower) return false
  for (let i = 0; i < DOMAINS.length; i++) {
    const domain = DOMAINS[i].toLowerCase()
    if (lower === domain || lower.endsWith("." + domain)) return true
  }
  return false
}

function hostOf(location) {
  // 协议相对（//host/path）也要取出 host：否则 host 为空会让
  // 「跳到陌生域名 → 被拦截」的分支失效，把劫持页误报成「可用」。
  const raw = String(location || "").trim()
  if (!raw) return ""
  const rest = raw.startsWith("//") ? raw.slice(2) : raw.replace(/^https?:\/\//i, "")
  return rest.split("/")[0].split(":")[0].toLowerCase()
}

// 地区码：/de-de/、/jp-en/、/kr-ko/ 都取第一段再取 "-" 前，避免把语言后缀当地区
function regionOfSegment(segment) {
  const match = String(segment || "").match(/^([a-z]{2})(?:-[a-z]{2,})?$/i)
  return match ? match[1].toUpperCase() : ""
}

function regionOfPath(url) {
  let path = String(url || "").replace(/^https?:\/\/[^/]+/i, "")
  const query = path.indexOf("?")
  if (query >= 0) path = path.slice(0, query)
  const segments = path.split("/").filter((part) => part.length > 0)
  return segments.length ? regionOfSegment(segments[0]) : ""
}

// JSON 端点有时会把出口地区一并返回（"countryCode":"JP" / "loc":"JP" / "GL":"JP"）。
// 只认这几个两字母字段，读不到就返回空串——绝不拿列表内容去推断地区。
function regionOfJson(parsed) {
  if (!parsed || typeof parsed !== "object") return ""
  const raw = parsed.countryCode || parsed.loc || parsed.GL
  return /^[A-Za-z]{2}$/.test(String(raw || "")) ? String(raw).toUpperCase() : ""
}

function doneAvailable(region) {
  $done({
    content: text("可用", "Available") + (region ? " (" + region + ")" : ""),
    backgroundColor: COLOR
  })
}

function doneUnavailable(region) {
  $done({
    content: text("不可用", "Unavailable") + (region ? " (" + region + ")" : ""),
    backgroundColor: "#FF3B30"
  })
}

function doneBlocked(host) {
  $done({
    content: text("被拦截", "Blocked") + (host ? " -> " + host : ""),
    backgroundColor: "#FF9500"
  })
}

function doneNetworkError() {
  $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
}

function doneError(status) {
  $done({ content: text("错误 (", "Error (") + codeOf(status) + ")", backgroundColor: "#FF9500" })
}

// JSON 端点专用的「可用」收口：背景色仍用品牌色，只是文案换成可读口径。
// 走 doneAvailable 同一个 content/region 拼装逻辑，保证双语与后缀格式和其它脚本一致。
function doneJsonOk(region) {
  $done({
    content:
      text("可用 (JSON 正常)", "Available (JSON OK)") + (region ? " (" + region + ")" : ""),
    backgroundColor: COLOR
  })
}

// JSON 端点 200 但解析不了：网关错误页 / 截断响应，既不是封锁也不是「可用」。
// 文案用「异常」而不是「错误 (200)」——状态码本身是正常的，问题在内容。
function doneJsonBroken() {
  $done({
    content: text("异常 (JSON 解析失败)", "Malformed (Invalid JSON)"),
    backgroundColor: "#FF9500"
  })
}

// JSON 端点判定：请求 /.json 这类返回结构化数据的地址。
// 它没有可参考的落地页面，所以判定顺序是：
//   1. 先过 CF 挑战页（200/403 挑战页绝不能当可用）；
//   2. 30x 仍按 DOMAINS 白名单判地区重定向/劫持；
//   3. 200 必须能 JSON.parse 才算可用，解析失败判异常。
// 上游 403/429 之类在模板里已有固定口径，这里只补 200 这一支。
async function main() {
  const { error, response, data } = await request("GET", {
    url: "https://www.reddit.com/.json",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 8
  })

  if (error || !response) {
    doneNetworkError()
    return
  }

  const status = statusOf(response)
  const body = String(data || "")
  const lower = body.toLowerCase()

  if (isChallenge(status, lower)) {
    doneBlocked("")
    return
  }

  if (
    lower.includes("not available in your country") ||
    lower.includes("not available in your region") ||
    lower.includes("isn't available in your region")
  ) {
    doneUnavailable("")
    return
  }

  // 451：因法律/地区原因不可用（机房 IP 的典型表现）
  if (status === 451) {
    doneUnavailable("")
    return
  }

  if (status === 429) {
    $done({ content: text("请求限流", "Rate Limited"), backgroundColor: "#FF9500" })
    return
  }

  if (status >= 500) {
    $done({
      content: text("服务端错误 (", "Server Error (") + codeOf(status) + ")",
      backgroundColor: "#FF9500"
    })
    return
  }

  if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
    const location = String(header(response.headers, "location") || "")
    const host = hostOf(location)

    // 跳到陌生域名：被地区重定向 / 被劫持，不能判可用
    if (host && !isDomain(host)) {
      doneBlocked(host)
      return
    }

    doneAvailable(regionOfPath(location))
    return
  }

  // 200 是 JSON 端点的正常形态：能 parse 才算「可用」。
  // 列表接口解析出来的是对象，直接取 "countryCode"/"loc" 字段做地区后缀（拿不到就不带）。
  if (status === 200) {
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch (error) {
      doneJsonBroken()
      return
    }
    doneJsonOk(regionOfJson(parsed))
    return
  }

  // Reddit 已于 2026-05 下线「未授权 JSON 访问」：所有 /xxx.json 端点对未带 OAuth
  // token 的请求一律 403（按 IP 信誉判定，改 User-Agent 无效）。实测 2026-12-27：
  // www.reddit.com/.json、/r/all/top.json、api.reddit.com 全部 403。
  // 这不是地区封锁，也不是账号问题，所以文案要说清楚；同时用同域图标复查一次，
  // 证明 reddit.com 本身是通的（图标 200 = 站点可达，只是 JSON 接口不再对匿名开放）。
  if (status === 403) {
    const fav = await request("GET", {
      url: "https://www.reddit.com/favicon.ico",
      "auto-redirect": false,
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
      timeout: 5
    }, TILE_BUDGET_MS)

    const reachable = !fav.error && fav.response && statusOf(fav.response) === 200

    // Reddit 站点本身是通的（图标 200），只是匿名 JSON 接口不再开放，
    // 所以这是「可用但需要 OAuth」而不是「受限」——用绿色更贴近真实状态。
    $done({
      content: reachable
        ? text("可用 (JSON 需 OAuth)", "Available (JSON Needs OAuth)")
        : text("受限", "Restricted"),
      backgroundColor: reachable ? "#34C759" : "#FF3B30"
    })
    return
  }

  doneError(status)
}

;(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
    })
})()
