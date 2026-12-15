const $ = (id) => document.getElementById(id)
const STATUS = { queued: "대기", uploaded: "올림", running: "만드는 중", done: "완료 · 메이로 보냄", failed: "실패" }
// 메이 12/15: 「메이로 보냄」 = 넘기기만 한 것. 메이 스튜디오가 저장했다고 답해야 「들어감」
const doneLabel = (j) => (j.saved ? "완료 · 메이 스튜디오에 들어감" : j.saveError ? "완료 · 메이 스튜디오 저장 실패" : "완료 · 들어갔는지 확인 안 됨")

function renderLogs(logs = []) {
  $("log").replaceChildren(
    ...logs.slice().reverse().map((t) => {
      const li = document.createElement("li")
      li.textContent = t
      return li
    })
  )
}

function renderBatch(batch) {
  const jobs = batch?.jobs || []
  $("empty").hidden = jobs.length > 0
  $("batch").hidden = jobs.length === 0
  $("summary").textContent = `완료 ${jobs.filter((j) => j.status === "done").length} / ${jobs.length}`
  $("jobs").replaceChildren(
    ...jobs.map((j, i) => {
      const li = document.createElement("li")
      li.className = `job ${j.status}`
      const img = document.createElement("img")
      img.src = j.imageDataUrl
      img.alt = ""
      const text = document.createElement("div")
      const title = document.createElement("b")
      title.textContent = `${i + 1}. ${j.label} · ${j.status === "done" ? doneLabel(j) : STATUS[j.status] || j.status}`
      const prompt = document.createElement("small")
      prompt.textContent = j.saveError || j.error || j.prompt.slice(0, 90)
      text.append(title, prompt)
      if (j.status === "done" && !j.stored && !j.saved) {
        // 0.6.8 전에 만든 결과는 도우미에 보관본이 없다
        const note = document.createElement("small")
        note.textContent = "보관본 없음 · Flow에서 내려받아 「이 컷 고치기」 → 「내 사진 파일로 바꾸기」로 넣어 주세요."
        text.append(note)
      }
      if (j.status === "done" && j.stored) {
        // 메이 스튜디오에 안 들어갔으면 크레딧을 더 쓰지 않고 보관한 결과를 다시 넘긴다
        const again = document.createElement("button")
        again.type = "button"
        again.className = "btn small"
        again.textContent = j.saved ? "메이로 다시 보내기" : "다시 보내기"
        again.addEventListener("click", async () => {
          again.disabled = true
          const res = await chrome.runtime.sendMessage({ type: "resend", jobId: j.jobId }).catch((e) => ({ ok: false, error: e.message }))
          if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "log", text: res.error })
          again.disabled = false
        })
        text.append(again)
      }
      if (j.status === "failed") {
        // 메이 12/15 「실패한 거 새로 만들기 버튼」: 이 사진만 처음부터(사진 올리기부터) 다시 만든다
        const remake = document.createElement("button")
        remake.type = "button"
        remake.className = "btn small"
        remake.textContent = "새로 만들기"
        remake.addEventListener("click", async () => {
          remake.disabled = true
          const res = await chrome.runtime.sendMessage({ type: "remake", jobId: j.jobId }).catch((e) => ({ ok: false, error: e.message }))
          if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "log", text: res.error })
          const { batch } = await chrome.storage.local.get("batch")
          renderBatch(batch)
        })
        text.append(remake)
      }
      li.append(img, text)
      return li
    })
  )
  $("generate").disabled = !!batch?.generating || !jobs.some((j) => j.status !== "done")
  $("generate").textContent = batch?.generating ? "영상 만드는 중…" : "영상 만들기 시작"
}

async function call(type, button) {
  button.disabled = true
  const res = await chrome.runtime.sendMessage({ type }).catch((e) => ({ ok: false, error: e.message }))
  if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "log", text: res.error })
  const { batch } = await chrome.storage.local.get("batch")
  renderBatch(batch)
}

$("generate").addEventListener("click", () => call("generate", $("generate")))
$("openFlow").addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-flow" }))
$("reset").addEventListener("click", async () => {
  const { batch } = await chrome.storage.local.get("batch")
  if (batch?.generating && !confirm("영상을 만드는 중이에요. 멈추고 목록을 비울까요?")) return
  await chrome.storage.local.remove("batch") // 생성 중이던 Flow 탭은 목록이 없어진 걸 보고 멈춘다
  await chrome.runtime.sendMessage({ type: "clear-results" }).catch(() => {})
  await chrome.runtime.sendMessage({ type: "log", text: "목록을 비웠어요. 메이 스튜디오에서 다시 보내 주세요." })
})
$("clearLog").addEventListener("click", () => chrome.storage.session.set({ logs: [] }))
$("copyDiag").addEventListener("click", async () => {
  // 누른 그 순간의 Flow 화면을 담는다
  const tabs = await chrome.tabs.query({ url: "https://flow.google.com/*" })
  const tab = tabs.find((t) => t.active) || tabs[0]
  if (tab) await chrome.tabs.sendMessage(tab.id, { type: "diagnose-now" }).catch(() => {})
  const { diag } = await chrome.storage.local.get("diag")
  await navigator.clipboard.writeText(JSON.stringify(diag || { note: "진단 기록이 없어요" }, null, 2))
  $("copyDiag").textContent = "복사됨"
  setTimeout(() => ($("copyDiag").textContent = "진단 복사"), 1500)
})

chrome.storage.local.get("batch").then(({ batch }) => renderBatch(batch))
chrome.storage.session.get("logs").then(({ logs }) => renderLogs(logs))
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.batch) renderBatch(changes.batch.newValue)
  if (area === "session" && changes.logs) renderLogs(changes.logs.newValue)
})
