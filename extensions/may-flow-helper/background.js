// 메이 Flow 도우미 — 서비스 워커
// 메이 스튜디오에서 받은 사진 묶음(batch)을 쌓아 두고, 패널 버튼(영상 만들기 시작)을 Flow 탭에 전한다.
// 완성 영상은 메이 스튜디오 탭으로 조각내 넘긴다.

const FLOW_URL = "https://flow.google.com/"
const FLOW_MATCH = "https://flow.google.com/*" // Flow moved from labs.google/fx/tools/flow (308) in late 2026
const MAX_LOGS = 80
const CHUNK = 3 * 256 * 1024 // 3의 배수여야 base64 조각을 이어 붙여도 깨지지 않는다

// ---- 진짜 입력(디버거): Flow 는 스크립트가 만든 클릭·입력을 무시해서, 크롬 디버거로 사람과 같은 입력을 보낸다 ----
const attached = new Set()
chrome.debugger.onDetach.addListener((source) => attached.delete(source.tabId))

async function cdp(tabId, method, params) {
  if (!attached.has(tabId)) {
    try {
      await chrome.debugger.attach({ tabId }, "1.3")
    } catch (err) {
      if (!/already attached/i.test(String(err?.message || err))) throw err
    }
    attached.add(tabId)
    await keepFlowAwake(tabId)
  }
  return chrome.debugger.sendCommand({ tabId }, method, params)
}

/**
 * 메이 12/15 「플로우 생성 중에 창을 이동하거나 바꾸면 끊기는 것 같다」: 크롬은 안 보이는 탭을 절전시킨다
 * (포커스가 빠져 입력칸에 커서를 못 두고, 타이머가 1초~1분에 한 번으로 느려진다). 디버거를 붙인 김에
 * ① 이 탭이 늘 포커스를 가진 것처럼 ② 얼리지 말고 ③ 메모리 아끼려 버리지 말게 한다.
 */
async function keepFlowAwake(tabId) {
  await chrome.debugger.sendCommand({ tabId }, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {})
  await chrome.debugger.sendCommand({ tabId }, "Page.setWebLifecycleState", { state: "active" }).catch(() => {})
  await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {})
}

async function releaseDebugger(tabId) {
  if (tabId == null) return
  attached.delete(tabId)
  await chrome.debugger.detach({ tabId }).catch(() => {})
}

async function trustedInput(tabId, msg) {
  // 메이 12/11: 디버거 마우스 좌표는 페이지와 같은 CSS 픽셀이다. 확대 배율을 곱하면 확대된 Flow에서 한 줄 아래(「거부」)가 눌렸다
  const zoom = 1
  if (msg.type === "trusted-hover") {
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: msg.x * zoom, y: msg.y * zoom })
  } else if (msg.type === "trusted-click") {
    let { x: cx, y: cy } = msg
    if (msg.sel) {
      // 누르기 직전에 버튼 위치를 다시 잰다(스크롤로 밀렸어도 그 버튼 한가운데를 누름). 버튼이 안 보이면 누르지 않는다
      const r = await cdp(tabId, "Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => { const e = document.querySelector(${JSON.stringify(msg.sel)}); if (!e) return null; const b = e.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h) || h.contains(e)) ? { x, y } : null })()`,
      })
      const v = r?.result?.value
      if (!v) return { ok: false, error: "target moved" }
      cx = v.x
      cy = v.y
    }
    const x = cx * zoom
    const y = cy * zoom
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 })
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 })
  } else if (msg.type === "trusted-text") {
    await cdp(tabId, "Input.insertText", { text: msg.text })
  } else if (msg.type === "trusted-key") {
    const keys = {
      selectAll: { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 },
      backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
      escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
    }
    const k = keys[msg.key]
    if (!k) throw new Error("모르는 키")
    await cdp(tabId, "Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...k })
    await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...k, text: undefined })
  }
  return { ok: true }
}

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})

async function log(text) {
  const line = `${new Date().toLocaleTimeString("ko-KR", { hour12: false })}  ${text}`
  const { logs = [] } = await chrome.storage.session.get("logs")
  logs.push(line)
  await chrome.storage.session.set({ logs: logs.slice(-MAX_LOGS) })
}

const getBatch = async () => (await chrome.storage.local.get("batch")).batch || null
const setBatch = (batch) => chrome.storage.local.set({ batch })
const PENDING = ["queued", "uploaded", "running"]
const pendingJobs = (batch) => (batch?.jobs || []).filter((j) => PENDING.includes(j.status))

async function flowTabs() {
  const tabs = await chrome.tabs.query({ url: FLOW_MATCH })
  return tabs.sort((x, y) => Number(y.active) - Number(x.active) || (y.lastAccessed || 0) - (x.lastAccessed || 0))
}

async function openOrFocusFlow() {
  let [tab] = await flowTabs()
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true })
    await chrome.windows.update(tab.windowId, { focused: true })
  } else {
    tab = await chrome.tabs.create({ url: FLOW_URL, active: true })
  }
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {})
  return tab
}

async function handleBatch(jobs, sender) {
  if (!Array.isArray(jobs) || jobs.length === 0) throw new Error("보낼 사진이 없어요.")
  for (const j of jobs) {
    if (typeof j?.jobId !== "string" || typeof j.imageDataUrl !== "string" || !j.imageDataUrl.startsWith("data:image/")) {
      throw new Error("작업 정보가 올바르지 않아요.")
    }
  }
  const fresh = jobs.map((j) => ({
    jobId: j.jobId,
    label: String(j.label || "사진").slice(0, 40),
    clipUrl: typeof j.clipUrl === "string" && j.clipUrl.startsWith("/api/projects/") ? j.clipUrl : "",
    imageDataUrl: j.imageDataUrl,
    // 우리 가족 사진 (메이 12/10): uploaded first, so the place photo is still the most recent upload
    refImageDataUrl: typeof j.refImageDataUrl === "string" && j.refImageDataUrl.startsWith("data:image/") ? j.refImageDataUrl : "",
    prompt: typeof j.prompt === "string" ? j.prompt : "",
    // "image": Flow로 계절·대본에 맞춘 9:16 이미지 1장 (2026-12-10) / 기본 "video"
    kind: j.kind === "image" ? "image" : "video",
    imageModel: typeof j.imageModel === "string" ? j.imageModel.slice(0, 40) : "",
    status: "queued",
    queuedAt: Date.now(),
  }))
  let batch = await getBatch()
  // 메이 12/19: 예전에 보냈다가 남은 사진(실패·대기)이 새로 보낸 사진보다 먼저 만들어졌다
  // → 만드는 중이 아니면 6시간 넘게 남아 있던 작업은 비우고 새로 받는다
  if (batch && !batch.generating) {
    const STALE_MS = 6 * 60 * 60 * 1000
    const before = batch.jobs.length
    batch.jobs = batch.jobs.filter((j) => !(PENDING.includes(j.status) || j.status === "failed") || Date.now() - (j.queuedAt || 0) < STALE_MS)
    if (batch.jobs.length < before) await log(`예전에 남아 있던 사진 ${before - batch.jobs.length}장은 목록에서 비웠어요.`)
  }
  // 같은 작업이 두 번 오면(앱 탭에 도우미 연결이 겹친 경우 등) 하나만 받는다 (메이 12/11: 4장인데 목록이 8개)
  // 같은 사진·같은 종류(이미지/영상)가 이미 대기 중이면 또 넣지 않는다. jobId = "<종류>:<사진 id>:<시각>"
  const key = (j) => String(j.jobId).split(":").slice(0, 2).join(":")
  const seen = new Set((batch?.jobs || []).filter((j) => PENDING.includes(j.status)).map(key))
  for (let i = 0; i < fresh.length; i++) {
    if (seen.has(key(fresh[i]))) fresh.splice(i--, 1)
    else seen.add(key(fresh[i]))
  }
  if (fresh.length === 0) return { ok: true, duplicate: true }
  if (batch && pendingJobs(batch).length > 0) batch.jobs.push(...fresh) // 아직 남은 작업 뒤에 이어 붙인다
  else {
    batch = { flowTabId: null, generating: false, jobs: fresh }
    await clearResults() // 새 목록이면 지난 결과 보관분은 지운다
  }
  batch.appTabId = sender.tab?.id ?? batch.appTabId ?? null
  await setBatch(batch)
  await log(`사진 ${fresh.length}장을 받았어요. Flow에서 새 프로젝트를 만든 뒤 도우미의 '만들기 시작'을 눌러 주세요.`)
  await openOrFocusFlow()
  return { ok: true }
}

/** 패널 버튼 → 지금 보고 있는 Flow 탭에서 실행 */
async function panelAction(action) {
  const batch = await getBatch()
  // 이미 올린 사진이 실패했으면 '영상 만들기 시작'을 다시 누를 때 그 사진부터 다시 한다
  // 다시 누르면: 요청까지 갔던 사진은 새로 만들지 않고 영상 찾기만, 요청 전에 실패한 사진은 요청부터
  if (action === "generate")
    for (const j of batch?.jobs || []) {
      if (j.status === "failed" && j.sentAt) Object.assign(j, { status: "running", error: "" })
      else if (j.status === "failed" && j.fileName) Object.assign(j, { status: "uploaded", error: "" })
      else if (j.status === "failed") Object.assign(j, { status: "queued", error: "" })
    }
  if (!batch || pendingJobs(batch).length === 0) return { ok: false, error: "남은 사진이 없어요. 메이 스튜디오에서 먼저 보내 주세요." }
  const [tab] = await flowTabs()
  if (!tab) {
    await openOrFocusFlow()
    return { ok: false, error: "Flow 탭을 열었어요. 새 프로젝트를 만든 뒤 다시 눌러 주세요." }
  }
  batch.flowTabId = tab.id
  if (action === "generate") {
    batch.generating = true
    await chrome.storage.session.remove("alert")
  }
  await setBatch(batch)
  await chrome.tabs.update(tab.id, { active: true })
  try {
    // 확장을 새로고침하기 전에 열린 Flow 탭에는 도우미가 없다 → 그 자리에서 붙인다
    await chrome.tabs.sendMessage(tab.id, { type: "ping-flow" }).catch(() =>
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content-flow.js"] })
    )
    await chrome.tabs.sendMessage(tab.id, { type: action })
  } catch {
    return { ok: false, error: "Flow 화면과 연결되지 않았어요. Flow 탭을 새로고침한 뒤 다시 눌러 주세요." }
  }
  return { ok: true }
}

async function updateJob(jobId, patch) {
  const batch = await getBatch()
  const job = batch?.jobs.find((j) => j.jobId === jobId)
  if (!job) return
  Object.assign(job, patch)
  await setBatch(batch)
  if (patch.status === "failed" && batch.appTabId != null) {
    await chrome.tabs.sendMessage(batch.appTabId, { type: "job-failed", jobId, error: patch.error }).catch(() => {})
  }
  if ((patch.status === "done" || patch.status === "failed") && pendingJobs(batch).length === 0) {
    batch.generating = false
    await setBatch(batch)
    await releaseDebugger(batch.flowTabId)
    const ok = batch.jobs.filter((j) => j.status === "done").length
    await log(`모두 끝났어요. 성공 ${ok}개 / 전체 ${batch.jobs.length}개`)
  }
}

// ---- 결과 보관(다시 보내기용, 메이 12/15) ----
// 도우미는 결과를 메이 스튜디오 탭으로 넘기기만 해서, 그 화면이 못 받으면(다른 단계·새로고침·다른 탭) 그대로 사라졌다.
// 넘긴 결과를 확장 안 저장소(IndexedDB)에 두고, 메이 스튜디오가 「저장했어요」라고 답하면 「들어감」으로 표시한다.
function resultsDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("may-flow-results", 1)
    open.onupgradeneeded = () => open.result.createObjectStore("results")
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}
async function resultsTx(mode, fn) {
  const db = await resultsDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("results", mode)
    const req = fn(tx.objectStore("results"))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
  })
}
// 보관하면 목록에 표시 → 그 컷은 메이 스튜디오에 들어간 뒤에도 「다시 보내기」를 쓸 수 있다 (메이 12/15: 영상 지우고 다시 받기)
const saveResult = async (jobId, entry) => {
  const ok = await resultsTx("readwrite", (s) => s.put(entry, jobId)).then(() => true, () => false)
  const batch = ok ? await getBatch() : null
  const job = batch?.jobs.find((j) => j.jobId === jobId)
  if (job && !job.stored) {
    job.stored = true
    await setBatch(batch)
  }
}
const loadResult = (jobId) => resultsTx("readonly", (s) => s.get(jobId)).catch(() => undefined)
const clearResults = () => resultsTx("readwrite", (s) => s.clear()).catch(() => {})
const incoming = new Map() // jobId → 조각 모으는 중

const APP_URLS = [
  "http://localhost:3000/*",
  "http://localhost:3001/*",
  "https://mayaistudio.com/*",
  "https://www.mayaistudio.com/*",
  "https://maystudio-web.vercel.app/*",
]
/** 메이 스튜디오 탭: 보낸 그 탭이 아직 있으면 그 탭, 없으면 열려 있는 메이 스튜디오 탭 중 최근 것 */
async function appTab(batch) {
  if (batch?.appTabId != null) {
    const tab = await chrome.tabs.get(batch.appTabId).catch(() => null)
    if (tab && APP_URLS.some((u) => tab.url?.startsWith(u.replace("*", "")))) return tab.id
  }
  const tabs = await chrome.tabs.query({ url: APP_URLS })
  tabs.sort((x, y) => Number(y.active) - Number(x.active) || (y.lastAccessed || 0) - (x.lastAccessed || 0))
  return tabs[0]?.id ?? null
}

// 메이 12/17 「Could not establish connection」: 도우미를 새로고침하면 열려 있던 메이 탭의 다리가 끊긴다 → 끊겼으면 다시 붙인다
async function ensureAppBridge(tabId) {
  if (tabId == null) return
  try {
    await chrome.tabs.sendMessage(tabId, { type: "bridge-alive" })
  } catch (e) {
    if (/Receiving end does not exist|Could not establish connection/i.test(String(e?.message || e))) {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content-app.js"] }).catch(() => {})
      await new Promise((r) => setTimeout(r, 300))
    }
  }
}

async function resendResult(jobId) {
  const batch = await getBatch()
  const job = batch?.jobs.find((j) => j.jobId === jobId)
  if (!job) return { ok: false, error: "목록에 없는 작업이에요." }
  const entry = await loadResult(jobId)
  if (!entry?.parts?.length) return { ok: false, error: "보관된 결과가 없어요. Flow에서 내려받아 「이 컷 고치기」 → 「내 사진 파일로 바꾸기」로 넣어 주세요." }
  const tabId = await appTab(batch)
  await ensureAppBridge(tabId)
  if (tabId == null) return { ok: false, error: "메이 스튜디오 탭을 찾지 못했어요. 그 프로젝트를 열어 둔 뒤 다시 눌러 주세요." }
  batch.appTabId = tabId
  Object.assign(job, { saved: false, saveError: "" })
  await setBatch(batch)
  const total = entry.parts.length
  for (let i = 0; i < total; i++) {
    await chrome.tabs.sendMessage(tabId, { type: "video-chunk", jobId, index: i, total, mime: entry.mime, b64: entry.parts[i], ...jobInfo(batch, jobId) })
  }
  await log(`"${job.label}" 결과를 메이 스튜디오에 다시 보냈어요.`)
  return { ok: true }
}

async function markSaved(jobId, ok, error) {
  const batch = await getBatch()
  const job = batch?.jobs.find((j) => j.jobId === jobId)
  if (!job) return
  Object.assign(job, ok ? { saved: true, saveError: "" } : { saved: false, saveError: String(error || "저장하지 못했어요.").slice(0, 200) })
  await setBatch(batch)
  if (!ok) await log(`"${job.label}" 결과를 메이 스튜디오가 저장하지 못했어요: ${job.saveError} → 목록의 '다시 보내기'`)
}

// 앱 화면이 새로고침돼 작업을 잊었어도 영상이 그 카드에 붙도록 주소를 같이 보낸다
function jobInfo(batch, jobId) {
  const job = batch.jobs.find((j) => j.jobId === jobId)
  return { clipUrl: job?.clipUrl || "", label: job?.label || "", kind: job?.kind || "video" }
}

async function sendBytesToApp(jobId, bytes, mime) {
  const batch = await getBatch()
  const total = Math.max(1, Math.ceil(bytes.length / CHUNK))
  const parts = []
  for (let i = 0; i < total; i++) {
    const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK)
    let bin = ""
    for (let j = 0; j < part.length; j += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000))
    parts.push(btoa(bin))
  }
  await saveResult(jobId, { parts, mime }) // 메이 스튜디오가 못 받아도 '다시 보내기'로
  const tabId = await appTab(batch)
  await ensureAppBridge(tabId)
  if (tabId == null) throw new Error("메이 스튜디오 탭을 찾지 못했어요. 그 프로젝트를 열고 도우미 목록의 '다시 보내기'를 눌러 주세요.")
  if (batch && batch.appTabId !== tabId) await setBatch({ ...batch, appTabId: tabId })
  for (let i = 0; i < total; i++) {
    await chrome.tabs.sendMessage(tabId, { type: "video-chunk", jobId, index: i, total, mime, b64: parts[i], ...jobInfo(batch, jobId) })
  }
}

// 브라우저가 페이지 대신 받아 오게 한다(DevTools 와 같은 방식): 다른 구글 서버의 영상도 로그인 쿠키로 받아진다
async function cdpLoad(tabId, url) {
  const { frameTree } = await cdp(tabId, "Page.getFrameTree")
  const { resource } = await cdp(tabId, "Network.loadNetworkResource", {
    frameId: frameTree.frame.id,
    url,
    options: { disableCache: false, includeCredentials: true },
  })
  if (!resource?.success || !resource.stream) {
    throw new Error(`영상 받기 실패 (${resource?.httpStatusCode || resource?.netErrorName || "알 수 없음"})`)
  }
  const parts = []
  let size = 0
  for (;;) {
    const r = await cdp(tabId, "IO.read", { handle: resource.stream, size: 1 << 20 })
    const bytes = r.base64Encoded ? Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(r.data)
    parts.push(bytes)
    size += bytes.length
    if (r.eof) break
  }
  await cdp(tabId, "IO.close", { handle: resource.stream }).catch(() => {})
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  return all
}

// 페이지에서 CORS 로 못 받은 영상: ① 확장 권한으로 ② 그래도 안 되면 브라우저(디버거)로 받는다
async function fetchVideo(jobId, url, tabId) {
  let bytes = null
  let mime = "video/mp4"
  let firstError = ""
  try {
    const res = await fetch(url, { credentials: "include" })
    if (!res.ok) throw new Error(`영상 받기 실패 (${res.status})`)
    const blob = await res.blob()
    bytes = new Uint8Array(await blob.arrayBuffer())
    mime = blob.type || mime
  } catch (err) {
    firstError = String(err?.message || err)
  }
  if (!bytes || bytes.length < 50 * 1024) {
    try {
      bytes = await cdpLoad(tabId, url)
    } catch (err) {
      throw new Error(`${firstError || "작은 파일"} / ${err?.message || err}`)
    }
  }
  await sendBytesToApp(jobId, bytes, mime)
  return { ok: true, size: bytes.length }
}

// ---- 쿠팡 가져오기(웹사이트판): 쿠팡은 다른 사이트의 직접 요청을 막아서, 뒤쪽 탭으로 열어 읽는다 ----
// 0.6.6 (메이 12/14 「다른 숙소도 2분 반에 멈춰요」): 탭 「로딩 완료」를 제한 없이 기다려서 영원히 멈췄다.
// 모든 기다림에 제한 시간을 두고, 전체도 2분 안에 끝낸다. 객실이 없어도 메인 사진이 든 페이지는 돌려준다.
const PAGE_TIMEOUT_MS = 20_000
const LOAD_TIMEOUT_MS = 20_000
const FETCH_BUDGET_MS = 110_000

function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))])
}

function waitTabLoaded(tabId, ms = LOAD_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      chrome.tabs.onUpdated.removeListener(listener)
      resolve()
    }
    const timer = setTimeout(done, ms) // 광고·추적 스크립트로 「로딩 중」이 안 끝나도 그 시점 페이지로 진행
    const listener = (id, info) => id === tabId && info.status === "complete" && done()
    chrome.tabs.onUpdated.addListener(listener)
    chrome.tabs.get(tabId).then((t) => t.status === "complete" && done(), done)
  })
}

/**
 * 쿠팡 숙소는 날짜가 있어야 객실·가격 목록이 화면에 뜬다(2026-12-10). 날짜가 없는 주소면 1주 뒤 평일 1박·성인 2명을 붙인다.
 * 성인 4명으로 넣으면 4인실이 다 차 있을 때 "이용가능한 객실이 없어요"만 나와서 2명으로 조회한다(최대 인원은 객실 정보로 읽는다).
 */
function withStayDates(url, addDays = 7) {
  try {
    const u = new URL(url)
    if (!/\/tp\/products\//.test(u.pathname) || u.searchParams.get("checkIn")) return url
    const d = new Date(Date.now() + addDays * 86400000)
    while (d.getDay() === 5 || d.getDay() === 6) d.setDate(d.getDate() + 1) // 금·토 1박은 비싸서 피한다
    const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`
    const out = new Date(d.getTime() + 86400000)
    u.searchParams.set("checkIn", ymd(d))
    u.searchParams.set("checkOut", ymd(out))
    u.searchParams.set("numberOfAdults", "2")
    return u.toString()
  } catch {
    return url
  }
}

async function fetchPage(url) {
  if (!/^https:\/\/([a-z0-9-]+\.)*(coupang|yeogi)\.com\//i.test(String(url))) throw new Error("쿠팡·여기어때 주소만 가져올 수 있어요.")
  const end = Date.now() + FETCH_BUDGET_MS
  let result = await fetchPageOnce(withStayDates(url))
  // 인기 숙소는 날짜마다 다 차 있을 때가 많다(드립앤드롭: 12/16·17·24 매진, 21 있음) → 날짜를 바꿔 더 (시간이 남는 만큼만)
  if (/\/tp\/products\//.test(url) && !/checkIn=/.test(url)) {
    for (const days of [11, 15, 22]) {
      if (!result.ok || result.rooms || result.notStay || Date.now() + PAGE_TIMEOUT_MS + LOAD_TIMEOUT_MS > end) break
      const again = await fetchPageOnce(withStayDates(url, days))
      if (again.ok) result = again.rooms ? again : result
    }
  }
  if (!result.ok) return { ok: false, error: result.error || "쿠팡 페이지를 읽지 못했어요." }
  return { ok: true, html: result.html, url: result.url, rooms: result.rooms || 0 }
}

/**
 * 쿠팡 방마다(최대 8개) 「객실사진 및 정보 더보기」를 열어 사진·면적·비품을 모으고 #may-room-photos 로 붙인다.
 * 어느 방을 쓸지는 메이스튜디오가 레퍼런스 대본을 보고 고른다(없으면 가장 비싼 방). 2026-12-10
 * 메이 12/15 「객실 사진이 너무 없는데」: 이 탭은 뒤에서 열려 있어 페이지 안 타이머가 1초씩 늘어져(크롬 절전)
 * 30초 안에 못 끝나고 객실 사진이 통째로 빠졌다 → 기다리기는 여기(서비스 워커)서 하고, 페이지에는 한 동작씩만 시킨다.
 */
async function collectRoomPhotos(tabId, budgetMs = 50_000) {
  const end = Date.now() + budgetMs
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const run = async (func, args = []) => {
    const got = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func, args }), 5_000, null)
    return got?.[0]?.result
  }
  const rooms =
    (await run(() =>
      [...document.querySelectorAll(".lodging-room-result > li.lodging-room")].map((li, idx) => {
        li.dataset.mayIdx = String(idx)
        const prices = [...li.querySelectorAll(".price-value__amount")].map((e) => Number(e.textContent.replace(/[^\d]/g, ""))).filter((n) => n > 0)
        return { idx, name: li.querySelector(".room-header__item-name")?.textContent.trim() || "", price: prices.length ? Math.min(...prices) : 0 }
      }),
    )) || []
  const modalState = () =>
    run(() => {
      const box = document.querySelector(".travel-modal-container .carousel-image") ? document.querySelector(".travel-modal-container") : null
      if (!box) return { open: false }
      const m = (box.querySelector(".carousel-image")?.getAttribute("style") || "").match(/url\(["']?([^"')]+)["']?\)/)
      const url = m && !/no-image/.test(m[1]) ? (m[1].startsWith("//") ? "https:" + m[1] : m[1]) : ""
      return {
        open: true,
        url,
        total: Number((box.innerText.match(/\d+\s*\/\s*(\d+)/) || [])[1] || 1),
        detail: (box.querySelector("dl.room-detail")?.innerText || "").replace(/\s+/g, " ").slice(0, 300),
      }
    })
  const out = []
  const seen = new Set()
  // 비싼 방부터(메이스튜디오는 레퍼런스에 맞는 방이 없으면 가장 비싼 방을 쓴다) — 시간이 모자라도 그 방은 먼저 모은다
  for (const room of [...rooms].sort((a, b) => b.price - a.price).slice(0, 12)) {
    if (out.length >= 8 || Date.now() > end) break
    const clicked = await run((idx) => {
      const li = document.querySelector(`li.lodging-room[data-may-idx="${idx}"]`)
      const open = li && [...li.querySelectorAll("a,button")].find((a) => /객실사진/.test(a.textContent))
      if (!open) return false
      open.click()
      return true
    }, [room.idx])
    if (!clicked) continue
    let st = { open: false }
    for (let i = 0; i < 20 && !st?.open; i++) {
      await sleep(250)
      st = await modalState()
    }
    if (!st?.open) continue
    const photos = []
    let detail = st.detail || ""
    for (let i = 0; i < Math.min(st.total || 1, 10) && Date.now() < end; i++) {
      for (let k = 0; k < 10 && !st?.url; k++) {
        await sleep(150)
        st = await modalState()
      }
      if (st?.url && !photos.includes(st.url)) photos.push(st.url)
      detail = detail || st?.detail || ""
      const prev = st?.url
      await run(() => document.querySelector(".travel-modal-container .carousel-nav.next")?.click())
      for (let k = 0; k < 10; k++) {
        await sleep(150)
        st = await modalState()
        if (st?.url && st.url !== prev) break
      }
    }
    await run(() => (document.querySelector(".travel-modal-container .close, .travel-modal-container [class*='close']"))?.click())
    for (let i = 0; i < 10; i++) {
      await sleep(150)
      if (!(await modalState())?.open) break
    }
    // 같은 방이 한글·영문 이름으로 두 번 나올 때가 있다 → 첫 사진이 같으면 하나만
    if (!photos.length || seen.has(photos[0])) continue
    seen.add(photos[0])
    out.push({ name: room.name, price: room.price, photos, detail })
  }
  if (!out.length) return ""
  return (
    (await run((json) => {
      let tag = document.getElementById("may-room-photos")
      if (!tag) {
        tag = document.createElement("script")
        tag.type = "application/json"
        tag.id = "may-room-photos"
        document.body.appendChild(tag)
      }
      tag.textContent = json
      return document.documentElement.outerHTML
    }, [JSON.stringify({ rooms: out })])) || ""
  )
}

async function fetchPageOnce(url) {
  const tab = await chrome.tabs.create({ url, active: false })
  // 뒤쪽 탭을 브라우저가 절전으로 내리지 않게
  chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {})
  try {
    await waitTabLoaded(tab.id)
    const deadline = Date.now() + PAGE_TIMEOUT_MS
    // 보안 확인 화면이 먼저 뜨면 상품 데이터가 나올 때까지 조금 기다린다
    while (true) {
      const ran = await withTimeout(
        chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // 쿠팡: 상품 데이터 / 여기어때: Next.js 페이지 데이터(__NEXT_DATA__)
          const product = !!document.querySelector("#travel-detail-product-data, #__NEXT_DATA__, meta[property='og:title']")
          // 메이 12/26 주렁주렁: 입장권(TICKET)·투어도 /tp/products/ 주소라 객실 목록을 날짜 4개로 기다리다 1분 반이 걸렸다 → 숙소일 때만 기다린다
          const type = (/"productType":"([A-Z_]+)"/.exec(document.querySelector("#travel-detail-product-data")?.textContent || "") || [])[1] || ""
          const isStay = /\/tp\/products\//.test(location.pathname) && (!type || /STAY|ACCOMMODATION|LODGING|HOTEL/.test(type))
          const rooms = document.querySelectorAll(".lodging-room-result li.lodging-room").length
          const noRooms = /이용가능한 객실이 없어요/.test(document.body?.innerText || "")
          return {
            // 숙소 상품이면 객실 목록(또는 "객실 없음")이 뜰 때까지 기다린다
            ready: product && (!isStay || rooms > 0 || noRooms),
            rooms,
            notStay: !isStay,
            html: document.documentElement.outerHTML,
            url: location.href,
            blocked: /보안 확인|자동입력 방지|Access Denied|로봇이 아닙니다|captcha/i.test(document.body?.innerText || ""),
          }
        },
        }),
        8_000,
        null,
      )
      const result = ran?.[0]?.result
      if (!result) {
        if (Date.now() > deadline) return { ok: false, error: "쿠팡 페이지가 응답하지 않아요." }
        await new Promise((r) => setTimeout(r, 1000))
        continue
      }
      if (result.blocked) return { ok: false, error: "쿠팡 보안 확인 화면이 떠 있어요. 쿠팡을 직접 한 번 열어 확인을 마친 뒤 다시 가져와 주세요." }
      if (result.ready || Date.now() > deadline) {
        // 가장 비싼 방의 「객실사진 및 정보 더보기」를 열어 그 방 사진·면적·비품을 모아 페이지에 붙인 뒤 HTML을 다시 읽는다 (2026-12-10)
        if (result.rooms > 0) {
          try {
            const html = await collectRoomPhotos(tab.id)
            if (html) return { ok: true, html, url: result.url, rooms: result.rooms }
          } catch {
            /* 방 사진을 못 모아도 객실·가격은 이미 있다 */
          }
        }
        return { ok: true, html: result.html, url: result.url, rooms: result.rooms, notStay: result.notStay }
      }
      await new Promise((r) => setTimeout(r, 1000))
    }
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function fetchImage(url) {
  if (!/^https:\/\/([a-z0-9-]+\.)*(coupang|coupangcdn)\.com\//i.test(String(url))) throw new Error("쿠팡 사진만 가져올 수 있어요.")
  const res = await fetch(url)
  if (!res.ok) throw new Error(`사진을 받지 못했어요 (${res.status}).`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  let bin = ""
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { ok: true, b64: btoa(bin), mime: res.headers.get("content-type") || "image/jpeg" }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg?.type) {
      case "flow-batch":
        return handleBatch(msg.jobs, sender)
      case "driver-state": {
        const batch = await getBatch()
        return { ok: true, driver: !!batch && sender.tab?.id === batch.flowTabId, batch }
      }
      case "generate":
        return panelAction(msg.type)
      case "stop-generating": {
        const batch = await getBatch()
        if (batch) {
          batch.generating = false
          await setBatch(batch)
        }
        await log("멈췄어요. 목록은 그대로예요. '만들기 시작'을 다시 누르면 이어서 해요(이미 Flow에 보낸 사진은 새로 만들지 않고 결과만 찾아요).")
        return { ok: true }
      }
      case "trusted-hover":
      case "hook-download":
        // 페이지 쪽(MAIN)에서 Flow가 만드는 다운로드 파일을 가로채 content script로 넘긴다. 실제 다운로드는 막는다.
        await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id },
          world: "MAIN",
          func: () => {
            // 한 번만 가로챈다: 사용자가 나중에 직접 내려받는 건 그대로 둔다
            window.__mayDlArmed = Date.now()
            if (window.__mayDlHook) return
            window.__mayDlHook = true
            let last = null
            const oc = URL.createObjectURL
            URL.createObjectURL = function (b) {
              if (b instanceof Blob && /^image\//.test(b.type)) last = b
              return oc.apply(this, arguments)
            }
            // 링크를 click() 대신 이벤트로 누르거나, 파일 주소(blob 아님)로 바로 내려받는 경우도 잡는다 (메이 12/11)
            const grab = (a) => {
              const armed = window.__mayDlArmed && Date.now() - window.__mayDlArmed < 60000
              if (!armed || !a || !a.download || !a.href) return false
              window.__mayDlArmed = 0
              const pending = a.href.startsWith("blob:") && last ? Promise.resolve(last) : fetch(a.href, { credentials: "include" }).then((r) => r.blob())
              last = null
              pending.then((blob) => blob.arrayBuffer().then((buffer) => window.postMessage({ source: "may-dl", buffer, mime: blob.type }, location.origin, [buffer]))).catch(() => {})
              return true
            }
            document.addEventListener(
              "click",
              (e) => {
                const a = e.target instanceof Element ? e.target.closest("a[download]") : null
                if (a && grab(a)) {
                  e.preventDefault()
                  e.stopImmediatePropagation()
                }
              },
              true,
            )
            const ac = HTMLAnchorElement.prototype.click
            HTMLAnchorElement.prototype.click = function () {
              const armed = window.__mayDlArmed && Date.now() - window.__mayDlArmed < 60000
              if (armed && grab(this)) return
              return ac.apply(this, arguments)
            }
          },
        })
        return { ok: true }
      case "hook-file-input":
        // 12/17 새 Flow: 사진 올리기 칸(input type=file)을 처음 한 번만 화면에 붙이고, 다음부턴 화면 밖 칸을 다시 눌러 파일 창을 연다
        // → 도우미가 표시해 둔 동안(data-may-catch-file) 눌리는 파일 칸은 창을 열지 않고 화면에 붙여 두어 도우미가 파일을 넣게 한다
        await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id },
          world: "MAIN",
          func: () => {
            if (window.__mayFileHook) return
            window.__mayFileHook = true
            const orig = HTMLInputElement.prototype.click
            HTMLInputElement.prototype.click = function () {
              if (this.type === "file" && document.documentElement.dataset.mayCatchFile === "1") {
                this.setAttribute("data-may-caught", "1")
                if (!this.isConnected) {
                  this.style.display = "none"
                  document.body.appendChild(this)
                }
                return
              }
              return orig.apply(this, arguments)
            }
          },
        })
        return { ok: true }
      case "sleep":
        // Flow 탭이 뒤로 가면 그 탭의 setTimeout 이 1분에 한 번까지 느려진다 → 기다리기는 도우미 본체가 대신 잰다
        await new Promise((r) => setTimeout(r, Math.max(0, Math.min(Number(msg.ms) || 0, 60_000))))
        return { ok: true }
      case "trusted-attach": {
        // 디버거를 처음 붙이면 크롬이 위에 「…디버깅을 시작함」 띠를 띄워 화면이 아래로 밀린다 → 먼저 붙이고 알려 준다
        const fresh = !attached.has(sender.tab.id)
        await cdp(sender.tab.id, "Runtime.evaluate", { expression: "1" })
        return { ok: true, fresh }
      }
      case "trusted-click":
      case "trusted-text":
      case "trusted-key":
        return trustedInput(sender.tab.id, msg)
      case "generation-finished": {
        await releaseDebugger(sender.tab?.id)
        const batch = await getBatch()
        if (batch) await setBatch({ ...batch, generating: false })
        return { ok: true }
      }
      case "job-update":
        await updateJob(msg.jobId, msg.patch || {})
        return { ok: true }
      case "video-chunk": {
        const batch = await getBatch()
        // 조각을 모아 두었다가 다 오면 보관한다 ('다시 보내기'용)
        let got = incoming.get(msg.jobId)
        if (!got || msg.index === 0) incoming.set(msg.jobId, (got = { parts: [], mime: msg.mime }))
        got.parts[msg.index] = msg.b64
        if (msg.index === msg.total - 1) {
          incoming.delete(msg.jobId)
          await saveResult(msg.jobId, { parts: got.parts, mime: msg.mime || got.mime })
        }
        const tabId = await appTab(batch)
        await ensureAppBridge(tabId)
  await ensureAppBridge(tabId)
        if (tabId == null) throw new Error("메이 스튜디오 탭을 찾지 못했어요. 그 프로젝트를 열고 도우미 목록의 '다시 보내기'를 눌러 주세요.")
        if (batch && batch.appTabId !== tabId) await setBatch({ ...batch, appTabId: tabId })
        return chrome.tabs.sendMessage(tabId, { ...msg, ...jobInfo(batch, msg.jobId) })
      }
      case "result-saved":
      case "result-save-failed":
        await markSaved(msg.jobId, msg.type === "result-saved", msg.error)
        return { ok: true }
      case "resend":
        return resendResult(msg.jobId)
      case "remove-job": {
        const batch = await getBatch()
        if (!batch) return { ok: false, error: "목록이 비어 있어요." }
        const job = batch.jobs.find((j) => j.jobId === msg.jobId)
        if (!job) return { ok: false, error: "그 사진을 목록에서 찾지 못했어요." }
        batch.jobs = batch.jobs.filter((j) => j.jobId !== msg.jobId)
        if (batch.jobs.length === 0) await chrome.storage.local.remove("batch")
        else await setBatch(batch)
        await log(`「${job.label}」을(를) 목록에서 뺐어요.`)
        return { ok: true }
      }
      case "remake": {
        // 실패한 사진 하나를 처음부터 다시: 올린 파일·요청 기록을 지우고 대기로 → 돌고 있으면 그 줄에 끼고, 아니면 시작
        const batch = await getBatch()
        const job = batch?.jobs?.find((j) => j.jobId === msg.jobId)
        if (!job) return { ok: false, error: "그 사진을 목록에서 찾지 못했어요." }
        Object.assign(job, { status: "queued", error: "", sentAt: 0, fileName: "", refName: "", retries: 0, baseline: [], thumbBaseline: 0 })
        await setBatch(batch)
        await log(`「${job.label}」을(를) 새로 만들게요.`)
        if (batch.generating) return { ok: true }
        return panelAction("generate")
      }
      case "clear-results":
        await clearResults()
        return { ok: true }
      case "fetch-video":
        return fetchVideo(msg.jobId, msg.url, sender.tab.id)
      case "log":
        await log(String(msg.text || ""))
        return { ok: true }
      case "alert":
        await log(String(msg.text || ""))
        await chrome.storage.session.set({ alert: String(msg.text || "") })
        return { ok: true }
      case "page-fetch":
        return fetchPage(msg.url)
      case "image-fetch":
        return fetchImage(msg.url)
      case "open-flow":
        await openOrFocusFlow()
        return { ok: true }
      default:
        return undefined
    }
  }
  run()
    .then((res) => sendResponse(res ?? { ok: true }))
    .catch((err) => {
      void log(`오류: ${err?.message || err}`)
      sendResponse({ ok: false, error: String(err?.message || err) })
    })
  return true
})

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const batch = await getBatch()
  if (batch?.generating && batch.flowTabId === tabId) {
    await setBatch({ ...batch, generating: false })
    await log("Flow 탭이 닫혀서 멈췄어요. Flow 프로젝트를 다시 열고 '만들기 시작'을 누르면 이어서 합니다.")
  }
})

// 확장을 설치·새로고침하면 열려 있는 메이 화면에 다리 스크립트를 다시 넣는다(화면 새로고침 없이 바로 쓰게)
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts.find((c) => c.js.includes("content-app.js")).matches })
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content-app.js"] }).catch(() => {})
  }
})

// 도우미를 다시 불러오거나 브라우저를 다시 켜면 돌던 작업은 멈춘 상태다. 「만드는 중」 표시만 남아 시작 버튼이 막히지 않게
// 풀어 준다 (메이 12/10). 작업 목록·상태는 그대로라 「시작」을 다시 누르면 새로 만들지 않고 결과 가져오기부터 이어 간다.
async function releaseStaleRun() {
  const batch = await getBatch()
  if (batch?.generating) {
    await setBatch({ ...batch, generating: false })
    await log("도우미를 다시 불러와서 멈춘 작업을 풀었어요. '시작'을 누르면 이어서 해요.")
  }
}
chrome.runtime.onInstalled.addListener(() => void releaseStaleRun())
chrome.runtime.onStartup.addListener(() => void releaseStaleRun())
