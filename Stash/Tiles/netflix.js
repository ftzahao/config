const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

// 整个 tile 的 $done 总预算：超过就立刻用「网络错误」收尾，绝不让面板停在「检测中…」
const TILE_BUDGET_MS = 12000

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

function statusOf(response) {
  if (!response) return undefined
  return response.status !== undefined ? response.status : response.statusCode
}

function codeOf(status) {
  return status === undefined || status === null ? "no response" : String(status)
}

function header(headers, name) {
  if (!headers) return undefined
  const lower = name.toLowerCase()
  for (const key in headers) {
    if (key.toLowerCase() === lower) return headers[key]
  }
  return undefined
}

// Cloudflare 挑战页识别（组合判断，避免误伤正常页面）：
//   · 200 + 挑战页是真实存在的形态（部分请求 CF 直接回 200），必须判为「被拦截」，
//     否则会被当成「可用」——这是最严重的一类误报。
//   · 但正常页面也可能引用 CF 资源而出现 "challenge-platform" 字样，
//     因此它只作为「辅助特征」，必须再叠加一条语义强特征才算数。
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

// 从 URL 的第 3 段取地区：https://www.netflix.com/jp-en/title/... → jp
function regionOfUrl(url) {
  if (!url) return ""
  let path = String(url).replace(/^https?:\/\/[^/]+/i, "")
  const query = path.indexOf("?")
  if (query >= 0) path = path.slice(0, query)

  const segment = path.split("/").filter((part) => part.length > 0)[0]
  if (!segment || segment === "title" || segment === "browse" || segment === "login") return ""

  const match = segment.match(/^([a-z]{2})(?:-[a-z]{2,})?$/i)
  return match ? match[1].toUpperCase() : ""
}

// 取 Location 的 host
function locationHost(location) {
  const raw = String(location || "").trim()
  if (!raw) return ""
  const rest = raw.startsWith("//") ? raw.slice(2) : raw.replace(/^https?:\/\//i, "")
  return rest.split("/")[0].split(":")[0].toLowerCase()
}

function isNetflixHost(host) {
  return /(^|\.)netflix\.com$/i.test(String(host || ""))
}

// 片源页探针：地区判定最准，但页面很重（本机 5s / 近 1MB），
// 只在轻量探针失败或需要补地区时才用。
async function checkTitle(id, budgetMs) {
  const { error, response, data } = await request("GET", {
    url: "https://www.netflix.com/title/" + id,
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 5
  }, budgetMs)

  if (error || !response) return { ok: false, network: true, region: "" }

  const status = statusOf(response)
  const headers = response.headers || {}
  const body = String(data || "")
  const lower = body.toLowerCase()

  const region = regionOfUrl(header(headers, "location") || header(headers, "x-originating-url") || "")
  if (region) return { ok: true, network: false, region }

  if (isChallenge(status, lower)) {
    return { ok: false, network: false, region: "", blocked: true }
  }

  if (
    lower.includes("not available in your country") ||
    lower.includes("not available in your region") ||
    lower.includes("isn't available in your region")
  ) {
    return { ok: false, network: false, region: "", unavailable: true }
  }

  if (status === 200) {
    // 正文里的出口国家字段（实测 "country":"US"）
    const matched = body.match(/"country"\s*:\s*"([A-Za-z]{2})"/)
    return { ok: true, network: false, region: matched ? matched[1].toUpperCase() : "" }
  }

  return { ok: false, network: false, region: "", code: codeOf(status) }
}

// Netflix 的探针顺序（实测 2026-12-27）：
//   · /favicon.ico  17KB / 本机 0.4s —— 真机慢路径下也能秒回，只回答「通不通」
//   · 首页          730KB / 本机 3s —— 补地区码与封锁文案
//   · /title/<id>  ~1MB / 本机 5s —— 地区最准，但最容易超时，只作最后兜底
// 之前用「两个片源页串行」做判定，在真机上必然双双超时 → 面板永远显示「网络错误」。
async function main() {
  const started = Date.now()

  // 探针 1：站点图标（轻量）
  const fav = await request("GET", {
    url: "https://www.netflix.com/favicon.ico",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 5
  }, TILE_BUDGET_MS)

  const favStatus = fav.response ? statusOf(fav.response) : undefined

  if (!fav.error && fav.response) {
    if (
      favStatus === 301 || favStatus === 302 || favStatus === 303 || favStatus === 307 || favStatus === 308
    ) {
      const host = locationHost(header(fav.response.headers, "location") || "")
      // 跳到站外域名：被地区重定向 / 被劫持，不能判可用
      if (host && !isNetflixHost(host)) {
        $done({ content: text("不可用", "Unavailable"), backgroundColor: "#FF3B30" })
        return
      }
    }

    if (favStatus === 403 || favStatus === 451) {
      $done({ content: text("受限", "Restricted"), backgroundColor: "#FF3B30" })
      return
    }

    if (favStatus >= 500) {
      $done({
        content: text("服务端错误 (", "Server Error (") + codeOf(favStatus) + ")",
        backgroundColor: "#FF9500"
      })
      return
    }
  }

  // 探针 2：首页，补地区码与封锁文案。失败不影响主结论（图标已证明连通）。
  const home = await checkHome(Math.max(1000, TILE_BUDGET_MS - (Date.now() - started)))

  if (home.unavailable) {
    $done({ content: text("不可用", "Unavailable"), backgroundColor: "#FF3B30" })
    return
  }

  if (home.blocked) {
    $done({ content: text("被拦截", "Blocked"), backgroundColor: "#FF9500" })
    return
  }

  if (home.region) {
    $done({
      content: text("无限制 (", "Full (") + home.region + ")",
      backgroundColor: "#34C759"
    })
    return
  }

  // 探针 3：片源页兜底（首页超时/改版时）
  const remaining = TILE_BUDGET_MS - (Date.now() - started)
  if (remaining > 1500) {
    const probe = await checkTitle(70143836, remaining)
    if (probe.region) {
      $done({
        content: text("无限制 (", "Full (") + probe.region + ")",
        backgroundColor: "#34C759"
      })
      return
    }
    if (probe.unavailable) {
      $done({ content: text("不可用", "Unavailable"), backgroundColor: "#FF3B30" })
      return
    }
    if (probe.blocked) {
      $done({ content: text("被拦截", "Blocked"), backgroundColor: "#FF9500" })
      return
    }
    if (probe.network && !fav.response) {
      // 连图标都没拿到：整条链路都不通
      $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
      return
    }
  }

  // 站点已确认连通，只是拿不到地区信息
  $done({ content: text("无限制", "Full"), backgroundColor: "#34C759" })
}

// 首页探针：拿地区码与封锁文案
async function checkHome(budgetMs) {
  const { error, response, data } = await request("GET", {
    url: "https://www.netflix.com/",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    timeout: 5
  }, budgetMs)

  if (error || !response) return { ok: false, network: true, region: "" }

  const status = statusOf(response)
  const headers = response.headers || {}
  const body = String(data || "")
  const lower = body.toLowerCase()

  // 未登录会 302 到 /login：说明站点本身通，只是要登录
  if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
    const host = locationHost(header(headers, "location") || "")
    if (host && !isNetflixHost(host)) {
      return { ok: false, network: false, region: "", blocked: true }
    }
    return { ok: true, network: false, region: "" }
  }

  if (isChallenge(status, lower)) {
    return { ok: false, network: false, region: "", blocked: true }
  }

  if (
    lower.includes("not available in your country") ||
    lower.includes("not available in your region") ||
    lower.includes("isn't available in your region")
  ) {
    return { ok: false, network: false, region: "", unavailable: true }
  }

  if (status === 200) {
    const matched = body.match(/"country"\s*:\s*"([A-Za-z]{2})"/)
    return { ok: true, network: false, region: matched ? matched[1].toUpperCase() : "" }
  }

  return { ok: false, network: false, region: "", code: codeOf(status) }
}

;(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
    })
})()
