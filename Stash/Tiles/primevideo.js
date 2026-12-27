const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

// ---- 本脚本配置 ----
// primevideo.com 会 302 到同域 /offers/nonprimehomepage；primevideo.com 的账号体系挂在 amazon 上，
// 地区重定向/登录跳转常落在 amazon.com / amazon.co.jp。三个域名都必须在白名单里，
// 否则这些同服务的跳转会被当成「被拦截」。
const DOMAINS = ["primevideo.com", "amazon.com", "amazon.co.jp"]
const COLOR = "#34C759"

// CloudFront POP（x-amz-cf-pop）→ 国家码：反映客户端实际接入的边缘节点，
// 也就是代理出口所在地区，用作 tile 的地区后缀。
const POP_COUNTRY = {
  SFO: "US", LAX: "US", SEA: "US", PDX: "US", ORD: "US", DFW: "US", ATL: "US", MIA: "US",
  IAD: "US", JFK: "US", EWR: "US", YYZ: "CA", YUL: "CA", YVR: "CA",
  LHR: "GB", DUB: "IE", CDG: "FR", PAR: "FR", FRA: "DE", MUC: "DE", AMS: "NL", BRU: "BE",
  MAD: "ES", BCN: "ES", MIL: "IT", ZRH: "CH", VIE: "AT", CPH: "DK", ARN: "SE", OSL: "NO",
  HEL: "FI", WAW: "PL", PRG: "CZ", BUD: "HU", IST: "TR", SVO: "RU", DME: "RU",
  NRT: "JP", KIX: "JP", ICN: "KR", SIN: "SG", HKG: "HK", TPE: "TW", KHH: "TW",
  BOM: "IN", MAA: "IN", SYD: "AU", MEL: "AU", AKL: "NZ",
  GRU: "BR", GIG: "BR", SCL: "CL", MEX: "MX", YYZ2: "CA", JNB: "ZA", CPT: "ZA",
  DXB: "AE", TLV: "IL", BKK: "TH", KUL: "MY", CGK: "ID", MNL: "PH", SGN: "VN"
}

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

// 从 x-amz-cf-pop 头解析出口地区：形如 "SFO53-P10" → "SFO" → "US"。
// 拿不到就返回空串（只显示「可用」，不猜地区）。
function popRegion(headers) {
  // POP 形如 "SFO53-P10"：机场三字码后面可能带数字，取前 3 个字母。
  const raw = String(header(headers, "x-amz-cf-pop") || "").split("-")[0].toUpperCase()
  const code = raw.match(/^([A-Z]{3})/)
  return code ? POP_COUNTRY[code[1]] || "" : ""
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

// Prime Video 的主探针改成站点图标。
// 实测（2026-12-27）：primevideo.com 首页是 5MB+ 的 SSR 页面，整页下载要 10~20s，
// 放在 tile 里必然超时 → 长期显示「网络错误」，看不出服务到底通没通。
// 而 /favicon.ico 是 CloudFront 上的 1KB 静态资源，TTFB < 1s，能真实反映连通性；
// 同一个响应头里的 x-amz-cf-pop 顺带给出代理出口地区。
// 首页探针保留为回退：图标被 404/403 时再去看落地页与地区重定向。
async function main() {
  const started = Date.now()

  // 探针 1：站点图标（轻量、含 POP 地区信号）
  const fav = await request("GET", {
    url: "https://www.primevideo.com/favicon.ico",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 5
  }, TILE_BUDGET_MS)

  if (!fav.error && fav.response) {
    const status = statusOf(fav.response)
    const location = String(header(fav.response.headers, "location") || "")
    const host = hostOf(location)

    if (status === 200) {
      doneAvailable(popRegion(fav.response.headers))
      return
    }

    if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
      // 跳到陌生域名：被地区重定向 / 被劫持，不能判可用
      if (host && !isDomain(host)) {
        doneBlocked(host)
        return
      }
      doneAvailable(popRegion(fav.response.headers))
      return
    }

    if (status === 403 || status === 451) {
      $done({ content: text("受限", "Restricted"), backgroundColor: "#FF3B30" })
      return
    }
  }

  // 探针 2（回退）：落地首页。慢，但能识别地区重定向与封锁文案。
  const remaining = TILE_BUDGET_MS - (Date.now() - started)
  if (remaining <= 1000) {
    doneNetworkError()
    return
  }

  const { error, response, data } = await request("GET", {
    url: "https://www.primevideo.com/",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 8
  }, remaining)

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

  // 451：因法律/地区原因不可用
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

    if (host && !isDomain(host)) {
      doneBlocked(host)
      return
    }

    doneAvailable(regionOfPath(location))
    return
  }

  if (status === 200) {
    doneAvailable("")
    return
  }

  if (status === 403) {
    $done({ content: text("受限", "Restricted"), backgroundColor: "#FF3B30" })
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
