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
          if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "alert", text: res.error })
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
          if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "alert", text: res.error })
          const { batch } = await chrome.storage.local.get("batch")
          renderBatch(batch)
        })
        text.append(remake)
      }
      // 메이 12/19 「목록 개별로 삭제 · 만드는 중에도」: 언제든 한 장씩 뺀다. 지금 Flow에서 만드는 사진이면 결과를 안 가져온다고 한 번 더 묻는다
      {
        const del = document.createElement("button")
        del.type = "button"
        del.className = "job-del"
        del.title = "목록에서 빼기"
        del.setAttribute("aria-label", `${i + 1}번 목록에서 빼기`)
        del.textContent = "×"
        del.addEventListener("click", async () => {
          const busy = batch?.generating && (j.status === "uploaded" || j.status === "running")
          const ask = busy
            ? `${i + 1}번 「${j.label}」은(는) 지금 만드는 중이에요. 빼면 이 사진은 결과를 가져오지 않아요. 뺄까요?`
            : `${i + 1}번 「${j.label}」을(를) 목록에서 뺄까요?`
          if (!confirm(ask)) return
          del.disabled = true
          const res = await chrome.runtime.sendMessage({ type: "remove-job", jobId: j.jobId }).catch((e) => ({ ok: false, error: e.message }))
          if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "alert", text: res.error })
        })
        li.append(img, text, del)
      }
      return li
    })
  )
  $("generate").disabled = !!batch?.generating || !jobs.some((j) => j.status !== "done")
  // 메이 12/19: 이미지만 보냈는데 「영상 만들기 시작 / 영상 만드는 중」이라 수강생이 헷갈렸다 → 보낸 종류대로
  const kinds = new Set(jobs.filter((j) => j.status !== "done").map((j) => (j.kind === "image" ? "image" : "video")))
  if (kinds.size === 0) jobs.forEach((j) => kinds.add(j.kind === "image" ? "image" : "video"))
  const what = kinds.size === 1 ? (kinds.has("image") ? "이미지" : "영상") : "이미지·영상"
  $("generate").textContent = batch?.generating ? `${what} 만드는 중…` : `${what} 만들기 시작`
  $("stop").hidden = !batch?.generating
  $("generate-what").textContent = what === "이미지" ? "이미지를" : `${what}을`
}

async function call(type, button) {
  button.disabled = true
  const res = await chrome.runtime.sendMessage({ type }).catch((e) => ({ ok: false, error: e.message }))
  if (res && res.ok === false && res.error) await chrome.runtime.sendMessage({ type: "alert", text: res.error })
  const { batch } = await chrome.storage.local.get("batch")
  renderBatch(batch)
}

$("generate").addEventListener("click", () => call("generate", $("generate")))
$("openFlow").addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-flow" }))
$("reset").addEventListener("click", async () => {
  const { batch } = await chrome.storage.local.get("batch")
  if (batch?.generating && !confirm("만드는 중이에요. 멈추고 목록을 모두 비울까요?\n(목록은 두고 멈추기만 하려면 '중지'를 누르세요)")) return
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

// 멈춘 이유는 패널 맨 위 빨간 상자로 (메이 12/19)
function renderAlert(text) {
  $("alert").hidden = !text
  $("alert-text").textContent = text || ""
}
chrome.storage.session.get("alert").then(({ alert }) => renderAlert(alert))
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.alert) renderAlert(changes.alert.newValue)
})
$("alert-close").addEventListener("click", () => chrome.storage.session.remove("alert"))

// 메이 12/19 「중지 버튼」: 목록과 사진 상태는 그대로 두고 만들기만 멈춘다. 다시 '만들기 시작'을 누르면 이어서
$("stop").addEventListener("click", async () => {
  $("stop").disabled = true
  await chrome.runtime.sendMessage({ type: "stop-generating" }).catch(() => {})
  $("stop").disabled = false
})
