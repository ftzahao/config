const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

// ---- 本脚本配置 ----
// xAI 已于 2026-02 被 SpaceX 全资收购，2026-05 宣布解散独立公司实体，
// 2026-07 更名为 SpaceXAI，2026-10-04 由马斯克确认对外品牌改为 SpaceXSI
// （「SpaceX Super Intelligence」）。因此本脚本不再叫 xAI，改名 spacexsi.js，
// 对外展示名统一为 SpaceXSI；x.ai 域名仍然保留并承载 SpaceXSI 品牌。
//
// 允许出现的业务域名：x.ai / grok.com / api.x.ai / spacex.ai 同属 SpaceXSI 的产品与接口入口，
// 任一落点都说明请求没有被地区重定向或劫持，所以都放进白名单。
const DOMAINS = ["x.ai", "grok.com", "api.x.ai", "spacex.ai"]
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

// 大小写不敏感地判断 host 是否属于 DOMAINS（允许 www. / accounts. 之类的子域）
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

// SpaceXSI 的主探针是 API 网关而不是官网首页。
// 实测（2026-12-27）：x.ai 首页对机房出口恒返回 403（Cloudflare 拦截页，约 5.5KB，
// 没有挑战页文案），直接拿它当判据只能显示「受限」，无法区分「服务挂了」和「站点反爬」。
// 而 api.x.ai/v1/models 无 key 时稳定返回 401（说明服务在线、只是缺凭证），
// 这才是判断 SpaceXSI 是否可用最可靠的信号。
// grok.com 是 SpaceXSI 的消费者产品首页（200 可用），作为回退探针。
async function main() {
  const started = Date.now()

  // 探针 1：API 网关。401 = 服务在线但需要 API Key，200 = 直接可用。
  const api = await request("GET", {
    url: "https://api.x.ai/v1/models",
    "auto-redirect": false,
    headers: { "User-Agent": UA, "Accept": "application/json" },
    timeout: 5
  }, TILE_BUDGET_MS)

  if (!api.error && api.response) {
    const status = statusOf(api.response)
    const body = String(api.data || "")

    if (status === 401 || status === 403) {
      // 401/403 出现在 API 网关上是「鉴权失败」，不是地区封锁：服务本身在线。
      $done({ content: text("可用 (需 Key)", "Available (Key Required)"), backgroundColor: "#34C759" })
      return
    }

    if (status === 200) {
      $done({ content: text("可用", "Available"), backgroundColor: "#34C759" })
      return
    }

    if (status === 429) {
      $done({ content: text("请求限流", "Rate Limited"), backgroundColor: "#FF9500" })
      return
    }
  }

  // 探针 2：grok.com 消费者首页。200 = 可用；403/451 = 站点风控或地区封锁。
  const remaining = TILE_BUDGET_MS - (Date.now() - started)
  if (remaining > 800) {
    const grok = await request("GET", {
      url: "https://grok.com/",
      "auto-redirect": false,
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
      timeout: 5
    }, remaining)

    if (!grok.error && grok.response) {
      const status = statusOf(grok.response)
      const lower = String(grok.data || "").toLowerCase()

      if (isChallenge(status, lower)) {
        $done({ content: text("被拦截", "Blocked"), backgroundColor: "#FF9500" })
        return
      }

      if (
        lower.includes("not available in your country") ||
        lower.includes("not available in your region") ||
        lower.includes("isn't available in your region")
      ) {
        $done({ content: text("不可用", "Unavailable"), backgroundColor: "#FF3B30" })
        return
      }

      if (status === 200) {
        $done({ content: text("可用", "Available"), backgroundColor: "#34C759" })
        return
      }

      if (status === 403 || status === 451) {
        $done({ content: text("受限", "Restricted"), backgroundColor: "#FF3B30" })
        return
      }

      if (status >= 500) {
        $done({
          content: text("服务端错误 (", "Server Error (") + codeOf(status) + ")",
          backgroundColor: "#FF9500"
        })
        return
      }
    }
  }

  // 探针 3：官网首页（x.ai）。机房出口常年 403，仅作最后兜底。
  //   （x.ai/favicon.ico 是 15KB 的静态资源，200 即说明站点可达，
  //     比 403 的首页更适合当兜底判据。）
  const last = TILE_BUDGET_MS - (Date.now() - started)
  if (last > 800) {
    const site = await request("GET", {
      url: "https://x.ai/",
      "auto-redirect": false,
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
      timeout: 5
    }, last)

    if (!site.error && site.response) {
      const status = statusOf(site.response)
      const location = String(header(site.response.headers, "location") || "")
      const host = hostOf(location)

      if (status === 200) {
        $done({ content: text("可用", "Available"), backgroundColor: "#34C759" })
        return
      }

      if (
        status === 301 || status === 302 || status === 303 || status === 307 || status === 308
      ) {
        if (host && !isDomain(host)) {
          $done({ content: text("被拦截", "Blocked") + " -> " + host, backgroundColor: "#FF9500" })
          return
        }
        $done({ content: text("可用", "Available"), backgroundColor: "#34C759" })
        return
      }

      if (status === 403 || status === 451) {
        $done({ content: text("受限", "Restricted"), backgroundColor: "#FF3B30" })
        return
      }

      if (status === 429) {
        $done({ content: text("请求限流", "Rate Limited"), backgroundColor: "#FF9500" })
        return
      }
    }
  }

  $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
}

;(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
    })
})()
