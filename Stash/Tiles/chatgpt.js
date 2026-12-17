// 非浏览器 UA：与真实客户端身份一致即可，trace 端点不按 UA 拦截（2026-11-30 验证）。
const UA = "Stash/1.0 CFNetwork"

// 整个 tile 的 $done 总预算：主探针 + 回退共享，保证「回调永不返回」时也能在预算内收口。
const TILE_BUDGET_MS = 3000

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

// 按顺序尝试多个正则，返回第一个命中并归一为大写的两字母国家码
function codeOf(body, patterns) {
  const source = String(body || "")
  for (let i = 0; i < patterns.length; i++) {
    const match = source.match(patterns[i])
    if (match) return match[1].toUpperCase()
  }
  return ""
}

// Cloudflare 挑战页识别（组合判断，避免误伤正常页面）：
//   · 200 + 挑战页是真实存在的形态（部分请求 CF 直接回 200），必须判为「被拦截」，
//     否则会被当成「可用」——这是最严重的一类误报。
//   · 但正常页面也可能引用 CF 资源而出现 "challenge-platform" 字样，
//     因此它只作为「辅助特征」，必须再叠加一条语义强特征才算数。
function isChallenge(status, body) {
  const lower = String(body || "").toLowerCase()
  // 语义强特征：挑战页独有文案，正常页面几乎不可能出现
  const strong =
    lower.includes("just a moment") ||
    lower.includes("enable javascript and cookies") ||
    lower.includes("cf-chl") ||
    lower.includes("checking your browser")
  // "challenge-platform" 等辅助特征单独出现不算数，必须同时命中一条语义强特征
  if (!strong) return false
  return status === 200 || status === 403 || status === 503 || status === undefined
}

// OpenAI 官方「Supported countries and territories」里**没有**的地区
// （developers.openai.com/api/docs/supported-countries，实测 208 个国家/地区）。
// 注意 Afghanistan / Myanmar / Yemen / Turkmenistan 在 OpenAI 名单里是支持的，
// 与 Anthropic、Gemini 的名单都不同，不要互相照抄。
const BLOCKED_REGIONS = ["BY", "CN", "CU", "HK", "IR", "KP", "MO", "RU", "SY", "VE"]

// 把一次 trace 探测归类：region（拿到地区）/ network / challenge / rate / no-loc / error
function classify(result) {
  const { error, response, data } = result
  if (error || !response) return { kind: "network" }

  const status = statusOf(response)
  const body = String(data || "")

  if (isChallenge(status, body)) return { kind: "challenge" }
  if (status === 429) return { kind: "rate" }
  if (status !== 200) return { kind: "error", status }

  // trace 是每行 key=value 的纯文本
  const country = codeOf(body, [/^loc=([A-Za-z]{2})$/m])
  if (country) return { kind: "region", country }
  return { kind: "no-loc" }
}

function doneByRegion(country) {
  if (BLOCKED_REGIONS.indexOf(country) >= 0) {
    $done({ content: text("被封锁", "Blocked") + " (" + country + ")", backgroundColor: "#FF3B30" })
    return
  }
  $done({ content: text("可用", "Available") + " (" + country + ")", backgroundColor: "#34C759" })
}

async function main() {
  // 主探针：chatgpt.com 的 cdn-cgi/trace 是 CF 免挑战的纯文本端点，稳定给出出口地区 loc=XX。
  // 但个别脏出口上 chatgpt.com zone 仍会对 trace 下挑战；api.openai.com 是同账户的另一 zone、
  // 挑战规则不同（2026-11-30 实测两者都开放），主探针被拦时用它回退一次。
  const started = Date.now()
  const first = classify(
    await request("GET", {
      url: "https://chatgpt.com/cdn-cgi/trace",
      "auto-redirect": false,
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
      timeout: 3
    }, TILE_BUDGET_MS)
  )

  if (first.kind === "region") {
    doneByRegion(first.country)
    return
  }

  // 回退只在还有预算时进行：两次请求共享 TILE_BUDGET_MS，不拖垮面板。
  const remaining = TILE_BUDGET_MS - (Date.now() - started)
  if (remaining > 300) {
    const second = classify(
      await request("GET", {
        url: "https://api.openai.com/cdn-cgi/trace",
        "auto-redirect": false,
        headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
        timeout: 3
      }, remaining)
    )

    if (second.kind === "region") {
      doneByRegion(second.country)
      return
    }
  }

  // 回退也没拿到地区：按主探针的形态收口（主探针才是 ChatGPT 可用性的权威口径）。
  if (first.kind === "network") {
    $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
    return
  }
  if (first.kind === "challenge") {
    $done({ content: text("被拦截", "Blocked"), backgroundColor: "#FF9500" })
    return
  }
  if (first.kind === "rate") {
    $done({ content: text("请求限流", "Rate Limited"), backgroundColor: "#FF9500" })
    return
  }
  if (first.kind === "no-loc") {
    $done({ content: text("地区未知", "Region Unknown"), backgroundColor: "#FF9500" })
    return
  }
  $done({ content: text("错误 (", "Error (") + (first.status || "?") + ")", backgroundColor: "#FF9500" })
}

;(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({ content: text("网络错误", "Network Error"), backgroundColor: "#FF9500" })
    })
})()
