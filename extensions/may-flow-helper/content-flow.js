// 메이 Flow 도우미 — Google Flow 페이지 콘텐츠 스크립트
// 패널의 '영상 만들기 시작': 한 장씩 사진 올리기 → 대화창에 요청 → 크레딧 승인 → 새 영상이 나오면 메이로 보내기 → 다음 장.
// Flow 화면 구조는 공개 규격이 없어 자주 바뀐다 → 모든 탐색은 추측(heuristic)이다. 막히면 시간 초과로 그 사진만 실패 처리하고 진단을 남긴다.
// 보안 확인(reCAPTCHA 등)은 절대 건드리지 않는다: 보이면 멈추고 사용자에게 맡긴다.
;(function () {
  // 확장을 새로고침하면 옛 스크립트는 연결이 끊긴 채 남는다 → 살아 있는 것이 있을 때만 건너뛴다
  if (window.__mayFlowAlive?.()) return
  window.__mayFlowAlive = () => {
    try {
      return !!chrome.runtime?.id
    } catch {
      return false
    }
  }

  const JOB_TIMEOUT_MS = 8 * 60 * 1000 // 이미지·영상 모두 보통 1~4분
  const POLL_MS = 3000
  const MIN_VIDEO_BYTES = 50 * 1024
  const MIN_IMAGE_BYTES = 20 * 1024

  const log = (text) => chrome.runtime.sendMessage({ type: "log", text }).catch(() => {})
  // 멈출 때 알림: 패널 맨 위 빨간 상자로 (메이 12/19: 「진행 기록」 맨 아래 한 줄은 아무도 안 본다)
  const alertUser = (text) => chrome.runtime.sendMessage({ type: "alert", text }).catch(() => {})
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null)
  // 탭이 안 보일 땐 이 탭의 타이머가 절전으로 느려진다 → 도우미 본체(서비스 워커)가 대신 잰다 (메이 12/15). 연결이 안 되면 원래대로.
  const pageSleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const sleep = async (ms) => {
    if (!document.hidden) return pageSleep(ms)
    const started = Date.now()
    const res = await send({ type: "sleep", ms })
    if (!res?.ok) return pageSleep(Math.max(0, ms - (Date.now() - started)))
  }

  const CHAT_RE = /무엇을 만들|what do you want|prompt|프롬프트|describe|메시지|message/i
  const UPLOAD_RE = /업로드|upload|add image|이미지 추가/i
  const SEND_RE = /^(send|보내기|제출|submit|전송)$|arrow_forward|arrow_upward|send/i
  const APPROVE_ALWAYS_RE = /^(프로젝트에서 항상 승인|always approve.*|approve always.*)$/i
  const APPROVE_RE = /^(승인|approve|확인)$/i
  const CHALLENGE_TEXT_RE = /unusual traffic|verify (that )?you('| a)re (a )?human|i'?m not a robot|로봇이 아닙니다|비정상적인 트래픽|본인 확인/i

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"
  }
  const labelOf = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("title"), el.getAttribute("data-placeholder"), el.textContent]
      .filter(Boolean)
      .join(" ")
      .trim()
      .slice(0, 200)
  // 아이콘 글꼴 이름(check, close …)을 떼어 낸 보이는 글자
  const shownText = (el) => (el.innerText || el.textContent || "").replace(/^[a-z_]{3,}\s+/, "").trim()
  const enabled = (b) => !b.disabled && b.getAttribute("aria-disabled") !== "true"

  function challengeVisible() {
    const frames = document.querySelectorAll('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA" i], iframe[src*="challenge"]')
    if ([...frames].some(isVisible)) return true
    return CHALLENGE_TEXT_RE.test((document.body?.innerText || "").slice(0, 20000))
  }

  function findButtons(re, root = document) {
    return [...root.querySelectorAll('button, [role="button"], a')].filter((b) => isVisible(b) && enabled(b) && re.test(labelOf(b)))
  }

  // ---- 대화창 ----
  function chatBox() {
    const all = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')].filter(isVisible)
    return all.find((el) => CHAT_RE.test(labelOf(el)) || CHAT_RE.test(el.parentElement?.textContent || "")) ||
      all.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || null
  }

  // 디버거로 보내는 진짜 입력. 실패하면 null (그땐 스크립트 입력으로 시도)
  async function trusted(msg) {
    const res = await send(msg)
    return res?.ok ? res : null
  }
  const center = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  // 메이 12/11: 디버거 띠가 뜨면서 화면이 밀려 「프로젝트에서 항상 승인」 대신 한 줄 아래 「거부」가 눌림
  // → 디버거를 먼저 붙이고(띠가 자리 잡을 때까지 기다린 뒤) 위치를 재고, 그 자리에 정말 그 버튼이 있을 때만 누른다
  async function trustedClick(el) {
    const att = await trusted({ type: "trusted-attach" })
    if (att?.fresh) await sleep(700)
    // 메이 12/11: 질문이 뜨면 대화창이 스르륵 스크롤돼서, 잰 자리와 누른 자리 사이에 한 줄이 밀려 「거부」가 눌렸다
    // → 버튼이 0.4초 동안 움직이지 않을 때까지 기다리고, 위치는 누르는 그 순간 디버거 쪽에서 다시 잰다
    let last = null
    for (let i = 0; i < 15; i++) {
      const r = el.getBoundingClientRect()
      if (last && Math.abs(r.top - last.top) < 1 && Math.abs(r.left - last.left) < 1) break
      last = r
      await sleep(400)
    }
    const c = center(el)
    const hit = document.elementFromPoint(c.x, c.y)
    if (!(hit && (hit === el || el.contains(hit) || hit.contains(el)))) return null
    const tag = Math.random().toString(36).slice(2)
    el.setAttribute("data-may-click", tag)
    try {
      return await trusted({ type: "trusted-click", sel: `[data-may-click="${tag}"]`, ...c })
    } finally {
      el.removeAttribute("data-may-click")
    }
  }


  // Flow 입력칸은 자체 편집기라 화면 글자만 바꾸면(execCommand) 내부는 빈칸으로 남는다 →
  // 사람이 붙여넣을 때와 같은 paste·beforeinput 신호로 넣는다
  async function fillChat(text) {
    const box = chatBox()
    if (!box) return false
    box.focus()
    if (box.tagName === "TEXTAREA") {
      // React 가 값 변경을 인식하도록 기본 setter 로 넣는다
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, text)
      box.dispatchEvent(new Event("input", { bubbles: true }))
      return true
    }
    const selectAll = () => {
      const range = document.createRange()
      range.selectNodeContents(box)
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    }
    const has = () => chatText(chatBox() || box).includes(text.slice(0, 40))
    // ① 진짜 입력: 입력칸을 눌러 커서를 둔 뒤 글자 넣기.
    // 키 입력은 커서가 입력칸 안에 있을 때만 보낸다 — 밖에서 Ctrl+A·지우기를 누르면 Flow 사진이 선택돼 휴지통으로 간다
    const focused = () => {
      const a = document.activeElement
      return !!a && (a === box || box.contains(a))
    }
    if (await trustedClick(box)) {
      await sleep(300)
      if (!focused()) box.focus()
      if (!focused()) {
        log("입력칸에 커서를 두지 못했어요. Flow 화면에 다른 창이 열려 있으면 닫아 주세요.")
        return false
      }
      if (chatText(box)) {
        const clear = findButtons(/프롬프트 지우기|clear prompt/i)[0]
        if (clear) if (!(await trustedClick(clear))) (clear).click()
        else if (focused()) {
          await trusted({ type: "trusted-key", key: "selectAll" })
          if (focused()) await trusted({ type: "trusted-key", key: "backspace" })
        }
        await sleep(400)
        if (!(await trustedClick(chatBox() || box))) (chatBox() || box).click()
        await sleep(200)
      }
      if (!focused()) return false
      await trusted({ type: "trusted-text", text })
      await sleep(600)
      if (has()) return true
      log("진짜 입력으로 글이 안 들어갔어요. 다른 방법으로 넣어요.")
    }
    selectAll()
    if (chatText(box)) {
      box.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }))
      await sleep(200)
      if (chatText(box)) document.execCommand("delete")
      await sleep(200)
    }
    const dt = new DataTransfer()
    dt.setData("text/plain", text)
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))
    await sleep(500)
    if (!has()) {
      box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true }))
      await sleep(500)
    }
    if (!has()) {
      log("입력칸에 붙여넣기가 안 돼서 글자만 넣어요. 안 보내지면 '진단 복사'를 보내 주세요.")
      document.execCommand("insertText", false, text)
    }
    return true
  }

  const chatText = (box) => (box ? (box.value ?? box.textContent ?? "").trim() : "")

  function realClick(el) {
    const r = el.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 }
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, at))
    }
    el.click()
  }

  // 보내기 버튼: 이름(arrow_forward·send·보내기)으로, 없으면 위치(대화창 오른쪽 아래 가장 오른쪽 버튼)로 찾는다.
  // 왼쪽 메뉴의 '도구 만들기' 같은 버튼이나 대화창의 '+'(첨부)는 누르지 않는다.
  function sendButton(box) {
    const b = box.getBoundingClientRect()
    const dist = (el) => {
      const r = el.getBoundingClientRect()
      return Math.hypot(r.left + r.width / 2 - b.right, r.top + r.height / 2 - b.bottom)
    }
    const notPlus = (el) => !/^(add|\+|첨부|attach.*)$/i.test(labelOf(el)) && !/소재 추가|add_photo|attach/i.test(labelOf(el))
    // 1) 이름이 맞는 버튼 중 입력칸에 가장 가까운 것 (실제 Flow: "생성 시작 arrow_forward")
    const named = findButtons(SEND_RE).filter((el) => notPlus(el) && !el.contains(box) && dist(el) < 400).sort((x, y) => dist(x) - dist(y))
    if (named[0]) return named[0]
    // 2) 이름이 없으면 입력칸 오른쪽 아래 가장 오른쪽 버튼
    const near = [...document.querySelectorAll('button, [role="button"]')].filter((el) => {
      if (!isVisible(el) || !enabled(el) || el.contains(box) || !notPlus(el)) return false
      const r = el.getBoundingClientRect()
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      return cx > b.left + b.width * 0.5 && cx < b.right + 80 && cy > b.top - 20 && cy < b.bottom + 90
    })
    return near.sort((x, y) => y.getBoundingClientRect().right - x.getBoundingClientRect().right)[0] || null
  }

  const pressEnter = (box) => {
    for (const type of ["keydown", "keypress", "keyup"]) {
      box.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }))
    }
  }

  async function submitChat() {
    const box = chatBox()
    if (!box) return false
    await sleep(500) // 입력이 화면에 반영될 시간
    const btn = sendButton(box)
    if (btn) {
      log(`보내기 버튼: "${labelOf(btn).slice(0, 30) || "(아이콘)"}"`)
      if (!(await trustedClick(btn))) realClick(btn)
    } else if (!(await trusted({ type: "trusted-key", key: "enter" }))) pressEnter(box)
    for (let i = 0; i < 4 && chatText(chatBox()); i++) await sleep(1000)
    if (chatText(chatBox())) {
      if (!(await trustedClick(chatBox() || box))) (chatBox() || box).click()
      if (!(await trusted({ type: "trusted-key", key: "enter" }))) pressEnter(chatBox() || box)
      for (let i = 0; i < 3 && chatText(chatBox()); i++) await sleep(1000)
    }
    return !chatText(chatBox())
  }

  // ---- 올린 사진을 대화에 붙이기 (메이 12/17) ----
  // 이름만 글로 적어 보내면 Flow가 사진을 못 찾고 글만 보고 새로 그렸다(다른 사진 두 장에서 똑같은 눈 덮인 산장이 나옴).
  // 입력칸 끝에 「@」를 넣으면 애셋 고르기 창이 뜬다 → 파일 이름으로 찾아 고르고 「프롬프트에 추가」 → 입력칸에 사진 칩이 붙는다.
  const caretToEnd = (box) => {
    box.focus()
    const range = document.createRange()
    range.selectNodeContents(box.querySelector("p:last-of-type") || box)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  }
  const assetSearch = () => [...document.querySelectorAll('input[aria-label="애셋 검색"], input[placeholder="애셋 검색"], input[aria-label*="asset" i]')].find(isVisible)
  const chipNames = (box) => [...(box || chatBox() || document).querySelectorAll(".mention-chip")].map((c) => (c.textContent || "").trim())
  const baseName = (n) => n.replace(/\.(jpe?g|png|webp)$/i, "")
  async function appendText(text) {
    const box = chatBox()
    if (!box) return false
    caretToEnd(box)
    document.execCommand("insertText", false, text)
    await sleep(200)
    return true
  }
  // 사진 고르기 창의 사진 칸: 첫 줄은 아이콘 글자(image)라 줄마다 이름을 비교한다 (메이 12/17 웨일 시험)
  const optionHasName = (o, name) => (o.innerText || "").split("\n").some((l) => baseName(l.trim()) === baseName(name))
  const findAssetOption = (name) => [...document.querySelectorAll('[role="option"]')].find((o) => isVisible(o) && optionHasName(o, name) && !/업로드 중|uploading/i.test(o.innerText || ""))
  const closePicker = async () => {
    for (let i = 0; i < 3 && assetSearch(); i++) {
      const s = assetSearch()
      ;(s || document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }))
      await sleep(400)
      if (assetSearch()) await trusted({ type: "trusted-key", key: "escape" })
      await sleep(400)
    }
  }
  // 새 Flow(12/17): 대화창 '+' → 사진 고르기 창 → '미디어 업로드'를 눌러야 파일 입력칸이 생긴다. 올린 뒤 창에 그 이름이 뜨면 성공
  // 메이 12/19 수강생 3명(윈도우) 「0/12 전부 입력칸에 못 붙임」: 사진이 Flow에 안 올라갔는데 끌어다 놓기가 「올라간 것 같다」고
  // 넘어갔고, 왜 안 올라갔는지 기록이 없어 원인을 못 찾았다 → 올리기 단계마다 기록해 진단에 담는다
  let uploadTrace = []
  const trace = (s) => {
    uploadTrace.push(`${new Date().toTimeString().slice(0, 8)} ${s}`)
    if (uploadTrace.length > 60) uploadTrace.shift()
  }
  // Flow가 띄운 알림 문구(업로드 실패 등)
  const flowToasts = () =>
    [...new Set([...document.querySelectorAll('[role="alert"], [role="status"], mat-snack-bar-container, .mat-mdc-snack-bar-label, .toast, [class*="snackbar"], [class*="toast"]')]
      .filter(isVisible).map((e) => (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 160)).filter(Boolean))].slice(0, 6)
  // 사진 고르기 창(대화창 +)을 연다
  async function openAssetPicker() {
    if (assetSearch()) return true
    const box = chatBox()
    let root = box?.parentElement
    for (let i = 0; root && i < 6; i++, root = root.parentElement) {
      const plus = findButtons(/소재 추가|add media|^(add|\+|add_2|add_circle)$/i, root).find(isVisible)
      if (plus) {
        plus.click()
        for (let k = 0; k < 10; k++) { await sleep(300); if (assetSearch()) return true }
        return false
      }
    }
    return false
  }
  // 올린 사진이 Flow 사진 목록에 진짜 생겼는가 (화면에 그림이 늘었다는 것만으로는 믿지 않는다)
  async function confirmInAssets(name, waitSec = 20) {
    if (!(await openAssetPicker())) { trace(`확인: 사진 고르기 창을 못 열었어요`); return false }
    const s = assetSearch()
    if (s) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(s, baseName(name))
      s.dispatchEvent(new Event("input", { bubbles: true }))
    }
    for (let k = 0; k < waitSec; k++) {
      await sleep(1000)
      if (findAssetOption(name)) { await closePicker(); return true }
    }
    const listText = ([...document.querySelectorAll('[role="listbox"], [role="dialog"]')].filter(isVisible).map((e) => e.innerText).join(" ") || "").replace(/\s+/g, " ").slice(0, 200)
    trace(`확인: Flow 사진 목록에 ${name} 없음 | 목록: ${listText} | 알림: ${flowToasts().join(" / ")}`)
    await closePicker()
    return false
  }

  async function uploadViaPicker(file) {
    let btn = findButtons(/미디어 업로드|upload media/i).find(isVisible)
    if (!btn) {
      const box = chatBox()
      let root = box?.parentElement
      for (let i = 0; root && i < 6 && !btn; i++, root = root.parentElement) {
        const plus = findButtons(/소재 추가|add media|^(add|\+|add_2|add_circle)$/i, root).find(isVisible)
        if (plus) {
          plus.click()
          for (let k = 0; k < 10 && !btn; k++) { await sleep(300); btn = findButtons(/미디어 업로드|upload media/i).find(isVisible) }
        }
      }
    }
    if (!btn) { trace("1) 미디어 업로드 버튼 없음"); return false }
    // 도우미를 새로 깔거나 ↻ 한 뒤 Flow 탭을 새로고침하지 않으면 파일 칸 잡기가 없다 → 탭을 새로고침하고 이어서 (메이 12/17 may 계정)
    // 잡기가 있으면 신호를 받고 표시를 다시 붙인다 (Flow가 처음 뜰 때 표시를 지움, 메이 12/19)
    document.dispatchEvent(new CustomEvent("may-hook-ping"))
    await sleep(50)
    const lastReload = Number(sessionStorage.getItem("mayHookReload") || 0)
    if (document.documentElement.dataset.mayFileHook !== "1") trace("1) 파일 칸 잡기가 연결 안 됨")
    if (document.documentElement.dataset.mayFileHook !== "1" && Date.now() - lastReload > 5 * 60 * 1000) {
      sessionStorage.setItem("mayHookReload", String(Date.now()))
      log("Flow 탭에 도우미가 아직 연결되지 않아 새로고침하고 이어서 할게요")
      await sleep(500)
      location.reload()
      await sleep(60000)
      return false
    }
    document.querySelectorAll("input[data-may-caught]").forEach((i) => i.removeAttribute("data-may-caught"))
    delete document.documentElement.dataset.mayCaughtHow
    document.documentElement.dataset.mayCatchFile = "1"
    document.dispatchEvent(new CustomEvent("may-catch", { detail: "on" }))
    // 윈도우 「열기」 파일 창이 뜨면 이 탭이 초점을 잃는다 → 가로채지 못했다는 표시
    let blurred = false
    const onBlur = () => { blurred = true }
    window.addEventListener("blur", onBlur)
    btn.click()
    let input = null
    for (let k = 0; k < 10 && !(input = document.querySelector("input[data-may-caught]") || imageInputs().pop()); k++) await sleep(300)
    window.removeEventListener("blur", onBlur)
    delete document.documentElement.dataset.mayCatchFile
    document.dispatchEvent(new CustomEvent("may-catch", { detail: "off" }))
    trace(`1) 업로드 칸 ${input ? (input.getAttribute("data-may-caught") ? "잡음" : "화면에서 찾음") : "못 잡음"} (방법 ${document.documentElement.dataset.mayCaughtHow || "-"}, 잡기 표시 ${document.documentElement.dataset.mayFileHook || "없음"}, 파일 칸 ${imageInputs().length}개${blurred ? ", 파일 창이 열린 것 같음" : ""})`)
    if (blurred && !input) log("컴퓨터의 '열기' 파일 창이 떴다면 '취소'로 닫아 주세요. 도우미가 다른 방법으로 올려 볼게요.")
    if (!input) { await closePicker(); return false }
    setInputFile(input, file)
    trace(`1) 파일 넣음 ${file.name} ${file.type} ${Math.round(file.size / 1024)}KB`)
    // 사진이 많은 계정은 「오래된 순」 목록 맨 아래라 안 보인다 → 검색칸에 이름을 넣어 걸러서 확인 (메이 12/17 may 계정)
    const filter = () => {
      const s = assetSearch()
      if (!s || s.value === baseName(file.name)) return
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(s, baseName(file.name))
      s.dispatchEvent(new Event("input", { bubbles: true }))
    }
    for (let k = 0; k < 60; k++) {
      await sleep(1000)
      if (k % 5 === 2) filter()
      if (findAssetOption(file.name)) { await closePicker(); trace("1) Flow 목록에 생김 → 성공"); return true }
    }
    trace(`1) 60초 지나도 Flow 목록에 없음 | 알림: ${flowToasts().join(" / ")}`)
    await closePicker()
    return false
  }

  async function attachMention(name) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const box = chatBox()
      if (!box) return false
      const before = chipNames(box).filter((t) => baseName(t) === baseName(name)).length
      caretToEnd(box)
      document.execCommand("insertText", false, " @")
      let search = null
      for (let i = 0; i < 15 && !(search = assetSearch()); i++) await sleep(200)
      if (!search) {
        await trusted({ type: "trusted-text", text: "@" })
        for (let i = 0; i < 15 && !(search = assetSearch()); i++) await sleep(200)
      }
      if (!search) {
        log(`사진 고르기 창이 안 열렸어요 (${name}).`)
        continue
      }
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, baseName(name))
      search.dispatchEvent(new Event("input", { bubbles: true }))
      let option = null
      for (let i = 0; i < 25 && !option; i++) {
        await sleep(400)
        option = findAssetOption(name)
      }
      if (!option) {
        log(`Flow 미디어에서 ${name} 을(를) 못 찾았어요.`)
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
        await sleep(500)
        continue
      }
      option.click()
      await sleep(700)
      const add = findButtons(/프롬프트에 추가|add to prompt/i).find(isVisible)
      if (add) add.click()
      for (let i = 0; i < 10; i++) {
        await sleep(300)
        if (chipNames().filter((t) => baseName(t) === baseName(name)).length > before) return true
      }
      log(`${name} 을(를) 입력칸에 붙이지 못했어요. 다시 해 볼게요.`)
    }
    return false
  }

  // ---- 사진 올리기 ----
  async function jobImageFile(job, name) {
    const blob = await (await fetch(job.imageDataUrl)).blob()
    return new File([blob], name, { type: blob.type || "image/jpeg" })
  }
  const imageInputs = () =>
    [...document.querySelectorAll('input[type="file"]')].filter((i) => {
      const a = (i.getAttribute("accept") || "").toLowerCase()
      return !a || a.includes("image") || /\.(png|jpe?g|webp)/.test(a)
    })

  // 올라간 사진 확인: 화면에 보이는 개수뿐 아니라 처음 보는 사진 주소가 생겼는지도 본다 (메이 12/11: 두 번째 사진이 올라갔는데 개수가 그대로라 「실패」)
  const imageSrcs = () => new Set([...document.querySelectorAll("img")].map((i) => i.currentSrc || i.src || "").filter((s) => s && !/gstatic|ogw\/|=s32/.test(s)))
  const visibleImages = () => ({ n: [...document.querySelectorAll("img")].filter(isVisible).length, srcs: imageSrcs() })
  const uploadingText = () => /(^|\s)\d{1,2}%(\s|$)/.test(document.body.innerText.slice(0, 30000))

  function setInputFile(input, file) {
    const dt = new DataTransfer()
    dt.items.add(file)
    input.files = dt.files
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }

  function dropOn(target, file) {
    const dt = new DataTransfer()
    dt.items.add(file)
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }))
    }
  }

  // 올라가는 동안 '20%' 같은 숫자가 보인다 → 사라질 때까지(최대 90초). 사진이 늘었거나 진행 숫자가 보였으면 성공
  async function uploadSettled(imagesBefore) {
    let sawProgress = false
    for (let i = 0; i < 4; i++) {
      await sleep(1000)
      sawProgress ||= uploadingText()
    }
    for (let i = 0; i < 45 && uploadingText(); i++) await sleep(2000)
    const now = visibleImages()
    return sawProgress || now.n > imagesBefore.n || [...now.srcs].some((s) => !imagesBefore.srcs.has(s))
  }

  function dropTarget() {
    const hint = [...document.querySelectorAll("body *")].find(
      (el) => isVisible(el) && el.children.length === 0 && /드롭|drop/i.test(el.textContent || "")
    )
    return hint || document.elementFromPoint(Math.round(window.innerWidth * 0.35), Math.round(window.innerHeight * 0.5))
  }

  // 방법을 차례로 시도: ① 이미 있는 파일 입력칸 ② 왼쪽 '업로드' 메뉴 ③ 화면에 끌어다 놓기 ④ 대화창 '+'
  async function uploadImage(job, name) {
    const file = await jobImageFile(job, name)
    trace(`올리기 시작 ${name}`)
    if (await uploadViaPicker(file)) return true
    // 다른 방법은 「화면에 뭔가 늘었다」로 성공을 짐작한다 → Flow 사진 목록에서 꼭 다시 확인 (메이 12/19)
    const verified = async (how) => {
      if (await confirmInAssets(name)) { trace(`${how} → Flow 목록에서 확인, 성공`); return true }
      trace(`${how} → 올라간 것 같았지만 Flow 목록에 없음`)
      return false
    }
    const viaInput = async () => {
      const inputs = imageInputs()
      if (!inputs.length) return false
      const before = visibleImages()
      setInputFile(inputs[inputs.length - 1], file)
      return uploadSettled(before)
    }
    if ((await viaInput()) && (await verified("2) 파일 칸"))) return true
    const opener = findButtons(UPLOAD_RE)[0]
    if (opener) {
      opener.click()
      await sleep(1200)
      if ((await viaInput()) && (await verified("3) 업로드 메뉴"))) return true
    }
    const target = dropTarget()
    if (target) {
      const before = visibleImages()
      dropOn(target, file)
      if ((await uploadSettled(before)) && (await verified("4) 화면에 끌어다 놓기"))) {
        log("사진을 화면에 끌어다 놓아 올렸어요.")
        return true
      }
    }
    const box = chatBox()
    // 대화 입력칸에 바로 끌어다 놓기 (사람이 할 때도 입력칸에 한 장씩 놓음)
    if (box) {
      const before = visibleImages()
      dropOn(box.parentElement || box, file)
      if ((await uploadSettled(before)) && (await verified("5) 입력칸에 끌어다 놓기"))) {
        log("사진을 입력칸에 끌어다 놓아 올렸어요.")
        return true
      }
    }
    let root = box?.parentElement
    for (let i = 0; root && i < 6; i++, root = root.parentElement) {
      const plus = findButtons(/소재 추가|^(add|\+|첨부|attach.*|add_circle|add_photo_alternate.*)$/i, root)[0]
      if (plus) {
        plus.click()
        await sleep(1000)
        if ((await viaInput()) && (await verified("6) 입력칸 +"))) return true
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
        break
      }
    }
    trace(`모든 방법 실패 ${name}`)
    return false
  }

  // ---- 영상 찾기·보내기 ----
  const videoSrc = (v) => v.currentSrc || v.src || v.querySelector("source")?.src || ""
  const srcKey = (src) => (src.startsWith("blob:") ? src : src.split("?")[0])
  const currentVideoKeys = () => [...document.querySelectorAll("video")].map(videoSrc).filter(Boolean).map(srcKey)

  // 결과 썸네일(대화창의 '편집기에서 동영상 열기')은 마우스를 올려야 <video> 가 생긴다
  const PLAY_RE = /동영상 열기|open video|play_circle/i
  // 12/17 새 Flow 대화창: 결과 영상 칸은 버튼이 아니라 <flow-video-tile> 안의 썸네일 그림이다 (눌러야 영상이 생긴다)
  const resultThumbs = () => {
    const btns = findButtons(PLAY_RE)
    const tiles = [...document.querySelectorAll("flow-video-tile img.thumbnail, flow-video-tile img")].filter(isVisible)
    return [...new Set([...btns, ...tiles])]
  }

  // ---- 이미지 결과 (kind: "image") ----
  const imgKey = (img) => srcKey(img.currentSrc || img.src || "")
  const resultImages = () =>
    [...document.querySelectorAll("img")].filter((img) => {
      const src = img.currentSrc || img.src || ""
      // Flow가 만든 결과(구글 저장소·blob). 작은 아이콘·프로필 사진은 뺀다
      // 대화창 안 결과는 작은 미리보기(가로 300px 안팎)로 뜬다 → 200px 이상이면 결과로 본다 (메이 12/10: 만들어졌는데 못 가져옴)
      const big = Math.max(img.naturalWidth || 0, img.getBoundingClientRect().width || 0) >= 200 && Math.max(img.naturalHeight || 0, img.getBoundingClientRect().height || 0) >= 200
      // 메이 12/17 경주 「원본 그대로 들어옴」: Flow가 「문제가 발생했습니다」로 실패했을 때, 내 메시지에 붙은 사진 칩(소재 이미지,
      // 화면엔 32px지만 원본 크기가 커서 위 조건을 통과)을 결과로 가져갔다 → 칩·내가 올린 소재는 결과가 아니다
      if (img.closest("flow-image-ingredient-chip, flow-chat-ingredient-row, .chip-container, .mention-chip")) return false
      if ((img.alt || "") === "소재 이미지") return false
      return src && /googleusercontent|ggpht|storage\.googleapis|labs\.google|flow\.google\.com\/asb\/|^blob:|^data:image/.test(src) && big
    })
  const chatErrorCards = () => [...document.querySelectorAll(".chat-error-card")]
  const currentImageKeys = () => resultImages().map(imgKey)
  // 12/17 새 Flow: 만드는 동안 대화창에 흐린 미리보기(올린 사진)가 먼저 뜬다 → 「중지」 버튼이 있거나 「생성 중」이면 아직 결과가 아니다
  const stillGenerating = () =>
    findButtons(/중지|^stop$|stop_circle/i).some((b) => /중지|stop/i.test(b.getAttribute("aria-label") || b.textContent || ""))
  function newImage(baseline) {
    if (stillGenerating()) return null
    const seen = new Set(baseline)
    // 세로(9:16)로 만든 결과를 먼저
    const fresh = resultImages().filter((img) => !seen.has(imgKey(img)) && isFresh(img))
    const mine = fresh.filter(promptMatch)
    const pool = mine.length ? mine : fresh
    return pool.find((img) => img.naturalHeight > img.naturalWidth) || pool[0] || null
  }

  // 메이 12/15 수강생 「사진에 안 맞는 영상」: 예전 결과 썸네일도 마우스가 올라가면 그때 <video> 가 생겨서, 보내기 전 기준
  // 목록에 없던 옛 영상(다른 컷 것)을 새 결과로 잘못 가져갔다 → 보낼 때 이미 있던 썸네일을 기억해 두고 그 안의 영상은 버린다.
  const oldThumbs = new WeakSet()
  // 보낼 때 대화창 맨 아래 결과(썸네일·이미지). 새 결과는 대화창에서 그보다 뒤(아래)에만 생긴다 — 위쪽 옛 결과는
  // 스크롤·마우스로 나중에 불려 와도(그래서 기준 목록에 없어도) 가져가지 않는다.
  let lastOldResult = null
  let firstOldResult = null
  // 메이 12/15 수강생 「계속 실패」: 에이전트를 끈 Flow(라이브러리 목록)는 새 결과가 맨 위에 쌓인다. 아래에만 생긴다고
  // 보고 진짜 결과를 옛것으로 버려 8분 뒤 실패 → 다시 올려 또 만들었다. 방금 올린 사진이 목록 어디에 생겼는지로 방향을 정한다.
  let newestFirst = false
  const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) // b 가 a 뒤
  const markOldThumbs = (uploadName = "") => {
    const all = [...resultThumbs(), ...resultImages()]
    all.forEach((t) => oldThumbs.add(t))
    oldKeys.clear()
    // 아직 안 불러온(lazy) 썸네일도 src 속성은 있다 → 화면의 Flow 이미지 주소를 전부 옛것으로 기억
    for (const img of document.querySelectorAll("img")) {
      const k = mediaKey(img)
      if (k) oldKeys.add(k)
    }
    lastOldResult = all.reduce((last, el) => (!last || follows(last, el) ? el : last), null)
    firstOldResult = all.reduce((first, el) => (!first || follows(el, first) ? el : first), null)
    newestFirst = false
    if (uploadName && firstOldResult && lastOldResult && firstOldResult !== lastOldResult) {
      const upload = [...document.querySelectorAll("button, [role='button'], img, [aria-label]")].find((e) =>
        `${e.getAttribute("aria-label") || ""} ${e.getAttribute("alt") || ""} ${e.textContent || ""}`.includes(uploadName),
      )
      if (upload) {
        const nearTop = upload.contains(firstOldResult) || firstOldResult.contains(upload) || follows(upload, firstOldResult)
        const nearBottom = upload.contains(lastOldResult) || lastOldResult.contains(upload) || follows(lastOldResult, upload)
        newestFirst = nearTop && !nearBottom
      }
    }
  }
  // 메이 12/15 maytube 「완성됐는데 계속 만드는 중」: 새 Flow 화면은 왼쪽 목록(최신이 위)과 오른쪽 에이전트 대화창(최신이 아래)에
  // 결과가 같이 나온다. 올린 사진 위치로 방향을 정하면 대화창의 진짜 결과를 옛것으로 버린다 → 위치 말고 「보낼 때 없던 썸네일 주소」와
  // 「썸네일 설명(alt)이 이 컷 프롬프트로 시작하는지」로 새 결과를 알아본다. 위치는 둘 다 없을 때만 쓴다.
  const oldKeys = new Set()
  let wantPrompt = ""
  // 메이 12/15 「5번에 8번 침실 영상」: 다른 컷 결과가 늦게 나오면 새 주소라서 지금 컷 것으로 가져갔다 →
  // 썸네일 설명이 다른 컷 프롬프트로 시작하면 그 컷 것이므로 절대 가져가지 않는다
  let otherPrompts = []
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase()
  const mediaKey = (el) => {
    const img = el.tagName === "IMG" ? el : el.querySelector("img")
    const src = img ? img.getAttribute("src") || img.currentSrc || "" : ""
    if (!src) return ""
    const m = src.match(/\/asb\/([\w-]{40})/)
    return m ? m[1] : srcKey(src)
  }
  const altOf = (el) => norm((el.tagName === "IMG" ? el : el.querySelector("img"))?.getAttribute("alt") || el.getAttribute("aria-label") || "")
  const promptMatch = (el) => wantPrompt.length >= 20 && altOf(el).startsWith(wantPrompt)
  const othersResult = (el) => {
    const alt = altOf(el)
    return alt.length >= 20 && !promptMatch(el) && otherPrompts.some((p) => p.length >= 20 && alt.startsWith(p))
  }
  const knownOld = (el) => oldThumbs.has(el) || othersResult(el) || (mediaKey(el) !== "" && oldKeys.has(mediaKey(el)))
  /** 새 결과인가: 옛 주소면 아니고, 프롬프트가 맞으면 맞고, 주소를 알 수 있으면 새것, 그래도 모르면 위치로 */
  const isFresh = (el) => {
    if (knownOld(el)) return false
    if (promptMatch(el)) return true
    // 기준 주소 목록이 있을 때만(이 페이지에서 보낸 작업) 주소로 판단. 새로고침 뒤 이어 하는 작업은 위치로
    if (mediaKey(el) && oldKeys.size > 0) return true
    return afterOld(el)
  }
  const afterOld = (el) => {
    if (newestFirst) {
      if (!firstOldResult || !firstOldResult.isConnected) return true
      if (el === firstOldResult) return false
      return follows(el, firstOldResult) // 새 결과는 맨 위(기존 결과보다 앞)
    }
    if (!lastOldResult || !lastOldResult.isConnected) return true
    if (el === lastOldResult) return false
    return follows(lastOldResult, el)
  }
  function inOldThumb(v) {
    for (let el = v.parentElement, depth = 0; el && depth < 8; el = el.parentElement, depth++) {
      const thumbs = findButtons(PLAY_RE, el)
      if (thumbs.length === 1) return !isFresh(thumbs[0])
      if (thumbs.length > 1) return false // 여러 썸네일을 품은 큰 상자까지 올라왔다 — 어느 것인지 모름
    }
    return false
  }
  function newVideo(baseline) {
    const seen = new Set(baseline)
    return [...document.querySelectorAll("video")].find((v) => {
      const src = videoSrc(v)
      return src && !seen.has(srcKey(src)) && !inOldThumb(v)
    }) || null
  }

  /**
   * 원본 크기 이미지 (메이 12/10): Flow 화면의 결과는 286px 미리보기뿐이라, 결과를 열고 「미디어 다운로드 → 1K 원본 크기」를
   * 눌러 Flow가 만드는 파일을 내려받기 직전에 잡는다(페이지 쪽 갈고리, Downloads 폴더엔 안 남음). 못 잡으면 null.
   */
  async function originalImageBytes(img) {
    await send({ type: "hook-download" })
    const got = new Promise((resolve) => {
      const onMsg = (e) => {
        if (e.source !== window || e.data?.source !== "may-dl" || !(e.data.buffer instanceof ArrayBuffer)) return
        window.removeEventListener("message", onMsg)
        resolve({ bytes: new Uint8Array(e.data.buffer), mime: e.data.mime || "image/jpeg" })
      }
      window.addEventListener("message", onMsg)
      setTimeout(() => {
        window.removeEventListener("message", onMsg)
        resolve(null)
      }, 25000)
    })
    const opener = img.closest('[aria-label="편집기에서 이미지 열기"], [role="button"], button') || img
    if (!(await trustedClick(opener))) (opener).click()
    openedViewer = true
    let dl = null
    for (let i = 0; i < 20 && !dl; i++) {
      await sleep(500)
      dl = findButtons(/미디어 다운로드|download/i)[0] || null
    }
    if (!dl) return null
    if (!(await trustedClick(dl))) (dl).click()
    let item = null
    for (let i = 0; i < 12 && !item; i++) {
      await sleep(400)
      // 1K 원본만 (메이 12/10: 2K·4K 업스케일은 크레딧이 들 수 있음)
      item = [...document.querySelectorAll('[role="menuitem"], button, li')].find((e) => isVisible(e) && /^1K\s*원본|original/i.test((e.textContent || "").trim())) || null
    }
    if (!item) return null
    if (!(await trustedClick(item))) (item).click()
    return got
  }

  async function largestAsbImage(src) {
    const base = src.replace(/=[^/=]*$/, "")
    let best = null
    for (const suffix of ["=s0", "=w2160-h3840", "=s2048", "=d", ""]) {
      try {
        const res = await fetch(base + suffix, { credentials: "include" })
        if (!res.ok) continue
        const blob = await res.blob()
        if (!/^image\//.test(blob.type)) continue
        const bm = await createImageBitmap(blob)
        const area = bm.width * bm.height
        if (!best || area > best.w * best.h) best = { w: bm.width, h: bm.height, bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type }
        bm.close?.()
        if (best && Math.max(best.w, best.h) >= 1500) break
      } catch {
        /* 이 크기는 안 됨 → 다음 */
      }
    }
    return best && Math.max(best.w, best.h) > 600 && best.bytes.length >= MIN_IMAGE_BYTES ? best : null
  }

  async function sendBytes(job, bytes, mime) {
    const CHUNK = 3 * 256 * 1024
    const total = Math.max(1, Math.ceil(bytes.length / CHUNK))
    for (let i = 0; i < total; i++) {
      const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK)
      let bin = ""
      for (let j = 0; j < part.length; j += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000))
      const r = await send({ type: "video-chunk", jobId: job.jobId, index: i, total, mime, b64: btoa(bin) })
      if (r && r.ok === false) throw new Error(r.error)
    }
  }

  async function deliver(video, job) {
    const isImage = job.kind === "image"
    if (isImage) {
      const original = await originalImageBytes(video).catch(() => null)
      if (original && original.bytes.length >= MIN_IMAGE_BYTES) {
        log("원본 크기(1K)로 받았어요.")
        return sendBytes(job, original.bytes, original.mime)
      }
      log("원본을 못 받아서 화면의 이미지로 보내요.")
    }
    let src = isImage ? video.currentSrc || video.src || "" : videoSrc(video)
    // 미리보기 크기로 줄인 구글 이미지 주소(=w300-h533 등)는 원본 크기(=s0)로 받는다
    if (isImage && /googleusercontent|ggpht/.test(src) && /=[swh]\d+[^/=]*$/.test(src)) src = src.replace(/=[swh]\d+[^/=]*$/, "=s0")
    // Flow 결과 주소(flow.google.com/asb/…)는 크기 지정이 없으면 286px 미리보기를 준다 (메이 12/11: 286×512로 들어옴)
    // → 크기를 붙인 주소들을 받아 보고 가장 큰 그림을 쓴다
    if (isImage && /flow\.google\.com\/asb\//.test(src)) {
      const best = await largestAsbImage(src)
      if (best) {
        log(`큰 이미지(${best.w}×${best.h})로 받았어요.`)
        return sendBytes(job, best.bytes, best.mime)
      }
    }
    const MIN_BYTES = isImage ? MIN_IMAGE_BYTES : MIN_VIDEO_BYTES
    let bytes = null
    let mime = isImage ? "image/png" : "video/mp4"
    try {
      const res = await fetch(src, { credentials: "include" })
      if (res.ok) {
        const blob = await res.blob()
        bytes = new Uint8Array(await blob.arrayBuffer())
        mime = blob.type || mime
      }
    } catch {
      /* CORS 등 → 아래에서 확장 권한으로 다시 받는다 */
    }
    if (!bytes) {
      if (src.startsWith("blob:")) throw new Error("영상 주소를 읽지 못했어요.")
      const res = await send({ type: "fetch-video", jobId: job.jobId, url: new URL(src, location.href).href })
      if (!res?.ok) throw new Error(res?.error || "영상 받기 실패")
      if (res.size < MIN_BYTES) throw new Error(isImage ? "받은 파일이 이미지가 아닌 것 같아요." : "받은 파일이 영상이 아닌 것 같아요.")
      return
    }
    if (bytes.length < MIN_BYTES) throw new Error(isImage ? "받은 파일이 이미지가 아닌 것 같아요." : "받은 파일이 영상이 아닌 것 같아요.")
    const CHUNK = 3 * 256 * 1024
    const total = Math.max(1, Math.ceil(bytes.length / CHUNK))
    for (let i = 0; i < total; i++) {
      const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK)
      let bin = ""
      for (let j = 0; j < part.length; j += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000))
      const r = await send({ type: "video-chunk", jobId: job.jobId, index: i, total, mime, b64: btoa(bin) })
      if (r && r.ok === false) throw new Error(r.error)
    }
  }

  // ---- 크레딧 승인 ----
  const oldApprovals = new WeakSet()
  // Flow의 크레딧 질문 선택지(승인·항상 승인·거부)는 button이 아닌 일반 칸이다 (메이 12/11 진단: 버튼 목록에 없음)
  // → 글자로 찾고, 누를 수 있는 가장 가까운 칸을 고른다
  const approvalNodes = () => {
    const out = new Set()
    for (const e of document.querySelectorAll('button, [role="button"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="radio"], li, div, span')) {
      if (!isVisible(e) || !enabled(e) || e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-selected") === "true") continue
      const t = shownText(e)
      if (t.length > 20) continue
      if (!APPROVE_ALWAYS_RE.test(t) && !APPROVE_RE.test(t) && !/^(거부|reject|deny)$/i.test(t)) continue
      out.add(e) // 글자 칸 자체를 누른다(누르면 선택지 줄로 전달됨). 같은 줄의 큰 칸·작은 칸이 다 잡히면 pick이 가장 작은 칸을 고른다
    }
    return [...out]
  }
  const rememberApprovals = () => approvalNodes().forEach((e) => oldApprovals.add(e))

  async function clickApproval() {
    const nodes = approvalNodes().filter((e) => !oldApprovals.has(e))
    const pick = (re) => nodes.filter((e) => re.test(shownText(e))).sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0]
    const btn = pick(APPROVE_ALWAYS_RE) || pick(APPROVE_RE)
    if (!btn) return false
    log(`크레딧 승인: "${shownText(btn)}"`)
    if (!(await trustedClick(btn))) btn.click()
    nodes.forEach((e) => oldApprovals.add(e)) // 같은 질문의 다른 선택지(승인·거부)는 다시 누르지 않는다
    return true
  }

  // 대화창 위쪽 마지막 글(입력칸 바로 위까지)
  function lastChatReply() {
    const box = chatBox()
    let root = box?.parentElement
    for (let i = 0; root && i < 4; i++) root = root.parentElement // 입력칸을 감싼 대화 패널
    const text = (root || document.body).innerText || ""
    return text
      .replace(chatText(box), "")
      .replace(/(thumb_up|thumb_down|content_copy|flag|add|arrow_forward|close)\s*/g, "")
      .trim()
      .split(/\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      // 입력칸 안내 문구·아래 경고 문구·「다시 시도」 버튼 글자는 답이 아니다 — 이게 끝 3줄을 차지해서 실패 문구를 못 봤다 (메이 12/12)
      .filter((l) => !/^(무엇을 만들고 싶으신가요\?|What do you want to (make|create)\??|다시 시도|계속|Retry|Try again|Continue|error)$/i.test(l))
      .filter((l) => !/^Google Flow(는| can)/i.test(l))
      .slice(-3)
      .join(" ")
  }

  // ---- 진단: 막혔을 때 화면 구조를 남긴다(패널의 '진단 복사') ----
  function diagnose(reason) {
    const box = chatBox()
    const diag = {
      reason,
      version: chrome.runtime.getManifest?.().version || "?",
      platform: navigator.userAgentData?.platform || navigator.platform || "?",
      browser: (navigator.userAgent.match(/(Whale|Edg|Chrome)\/[\d.]+/g) || []).join(" "),
      uploadTrace: uploadTrace.slice(-30),
      toasts: flowToasts(),
      fileHook: document.documentElement.dataset.mayFileHook || "없음",
      at: new Date().toISOString(),
      url: location.href,
      chatBox: box ? { tag: box.tagName, label: labelOf(box).slice(0, 80) } : null,
      buttons: [...document.querySelectorAll('button, [role="button"]')].filter(isVisible).slice(0, 120).map((b) => labelOf(b).slice(0, 60)),
      fileInputs: imageInputs().length,
      videos: [...document.querySelectorAll("video")].map((v) => ({
        src: videoSrc(v).slice(0, 120),
        poster: (v.poster || "").slice(0, 80),
        w: Math.round(v.getBoundingClientRect().width),
        h: Math.round(v.getBoundingClientRect().height),
      })),
      text: (document.body.innerText || "").slice(-1500),
      // 결과 썸네일 속 구조: 영상 주소가 어디 있는지 찾는 단서
      thumbs: resultThumbs().slice(-3).map((t) => t.outerHTML.slice(0, 2500)),
      images: [...document.querySelectorAll("img")].filter(isVisible).slice(-8).map((i) => i.src.slice(0, 200)),
      mediaUrls: [...new Set(performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /video|mp4|media|download|getMedia/i.test(n)))].slice(-15).map((n) => n.slice(0, 250)),
    }
    return chrome.storage.local.set({ diag })
  }

  const update = (job, patch) => {
    Object.assign(job, patch)
    return send({ type: "job-update", jobId: job.jobId, patch })
  }
  const state = async () => (await send({ type: "driver-state" })) || {}

  let busy = false

  // ---- 영상 만들기: 한 장씩 ----
  const lastOpen = new WeakMap()
  let openedViewer = false
  let projectUrl = ""
  // 썸네일을 눌러 연 화면을 닫는다(대화창이 가려지지 않게). 주소가 바뀐 경우에만 뒤로 간다
  // 대화창 입력칸이 다른 창에 가려졌는가
  const chatCovered = () => {
    const box = chatBox()
    if (!box) return true
    const c = center(box)
    const el = document.elementFromPoint(c.x, c.y)
    return !(el && (el === box || box.contains(el) || el.contains(box)))
  }
  const CLOSE_RE = /^(닫기|close|뒤로|back)|arrow_back|^close$|닫기 close/i
  // 크레딧 질문(승인·항상 승인·거부)이 떠 있는가 — 이때 Esc·닫기를 누르면 「거부」가 된다 (메이 12/11)
  const approvalShown = () => approvalNodes().filter((e) => !oldApprovals.has(e)).some((e) => APPROVE_ALWAYS_RE.test(shownText(e)) || APPROVE_RE.test(shownText(e)))
  const REJECT_RE = /거부|거절|reject|deny|decline|cancel|취소/i
  async function closeViewer() {
    if (approvalShown()) return
    await trusted({ type: "trusted-key", key: "escape" })
    await sleep(800)
    for (let i = 0; i < 3 && chatCovered(); i++) {
      // 대화 패널을 닫는 '닫기 right_panel_close'·'프롬프트 지우기'는 누르지 않는다
      if (approvalShown()) break
      const btn = findButtons(CLOSE_RE).filter((b) => !/right_panel|프롬프트|prompt/i.test(labelOf(b)) && !REJECT_RE.test(labelOf(b) + " " + shownText(b))).pop()
      if (!btn) break
      if (!(await trustedClick(btn))) (btn).click()
      await sleep(800)
    }
    if (projectUrl && location.href !== projectUrl) {
      history.back()
      await sleep(1500)
    }
  }

  // ---- 생성 설정(모델·9:16·x1)을 도우미가 직접 맞춘다 (메이 12/14 「수강생이 설정하게 하지 말고 직접」) ----
  // Flow 입력칸 오른쪽 칩(🍌 모델 · 비율 · x1)을 열어 이미지는 Nano Banana 3(없으면 그대로), 9:16, x1 / 동영상은 9:16, x1.
  // Nano Banana Pro는 12/22 지원 중단 예정이라 고르지 않는다. 못 찾으면 그냥 넘어간다(생성은 계속).
  const IMAGE_MODEL_RE = /Nano Banana 3\b/
  async function ensureFlowSettings(kind) {
    try {
      const vis = (e) => e && isVisible(e)
      const chip = [...document.querySelectorAll("button")].find(
        (b) => vis(b) && !b.getAttribute("aria-haspopup") && !b.getAttribute("role") && /crop_/.test(b.textContent || "") && /x\d/.test(b.textContent || ""),
      )
      if (!chip) return
      chip.click()
      await sleep(700)
      const tab = [...document.querySelectorAll('button[role="radio"]')].find((b) => vis(b) && (kind === "image" ? /이미지|^image/i : /동영상|videocam/i).test(b.textContent || ""))
      if (tab && tab.getAttribute("aria-checked") !== "true") {
        tab.click()
        await sleep(600)
      }
      // 비율 9:16
      const ratio = [...document.querySelectorAll('button[role="radio"]')].find((b) => vis(b) && /9:16/.test(b.textContent || ""))
      if (ratio && ratio.getAttribute("aria-checked") !== "true") {
        ratio.click()
        await sleep(400)
      } else if (!ratio) {
        const dd = [...document.querySelectorAll('button[aria-haspopup="menu"]')].find((b) => vis(b) && /\d+:\d+/.test(b.textContent || ""))
        if (dd && !/9:16/.test(dd.textContent || "")) {
          dd.click()
          await sleep(500)
          const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => vis(e) && /9:16/.test(e.textContent || ""))
          if (item) item.click()
          await sleep(500)
        }
      }
      // 이미지 모델 → Nano Banana 3
      if (kind === "image") {
        const dd = [...document.querySelectorAll('button[aria-haspopup="menu"]')].find((b) => vis(b) && /Nano Banana/.test(b.textContent || ""))
        if (dd && !IMAGE_MODEL_RE.test(dd.textContent || "")) {
          dd.click()
          await sleep(600)
          const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => vis(e) && IMAGE_MODEL_RE.test(e.textContent || ""))
          if (item) {
            item.click()
            log("이미지 모델을 Nano Banana 3으로 맞췄어요")
          } else dd.click() // 3이 없는 계정: 메뉴만 닫고 지금 모델 그대로
          await sleep(600)
        }
      }
      const x1 = [...document.querySelectorAll('button[role="radio"]')].find((b) => vis(b) && /^x1$/.test((b.textContent || "").trim()))
      if (x1 && x1.getAttribute("aria-checked") !== "true") {
        x1.click()
        await sleep(400)
      }
      // 설정 창은 Esc로 안 닫힌다 → 칩을 한 번 더 눌러 닫는다 (메이 12/14 실제 Flow 화면에서 확인)
      const panelOpen = () => [...document.querySelectorAll('button[role="radio"]')].some((b) => vis(b) && /이미지|동영상|^image|videocam/i.test(b.textContent || ""))
      if (panelOpen()) {
        const again = [...document.querySelectorAll("button")].find(
          (b) => vis(b) && !b.getAttribute("aria-haspopup") && !b.getAttribute("role") && /crop_/.test(b.textContent || "") && /x\d/.test(b.textContent || ""),
        )
        ;(again || chip).click()
        await sleep(500)
      }
    } catch (error) {
      log(`생성 설정 맞추기를 건너뛰었어요: ${error && error.message ? error.message : error}`)
    }
  }

  async function runJob(job, index) {
    // 메이 12/15 「다 만들어졌는데 못 찾을 때 새로고침해서 다시 받아오기」: 이미 보낸 컷을 다시 시작하면 시간이 다 지나 있어
    // 한 번만 보고 바로 멈췄다 → 2분 동안 다시 찾게 시계를 돌려 둔다 (새로 만들지 않음, 크레딧 안 씀)
    if (job.status === "running" && Date.now() - (job.sentAt || 0) > JOB_TIMEOUT_MS - 2 * 60 * 1000) {
      log(`${index + 1}번: 이미 만든 결과를 다시 찾아볼게요.`)
      await update(job, { sentAt: Date.now() - JOB_TIMEOUT_MS + 2 * 60 * 1000, reloadedAt: Date.now(), error: "" })
      wantPrompt = norm(job.prompt).slice(0, 60)
      otherPrompts = ((await state()).batch?.jobs || []).filter((j) => j.jobId !== job.jobId).map((j) => norm(j.prompt).slice(0, 60))
    }
    // 한 장씩: 이 사진만 올리고 → 바로 그 사진으로 요청 → 영상이 나오면 메이로 → 다음 사진
    if (job.status === "queued") {
      if (!/\/project\//.test(location.pathname)) {
        alertUser("Flow 첫 화면이에요. Flow에서 프로젝트를 연 뒤 다시 '만들기 시작'을 눌러 주세요.")
        await send({ type: "generation-finished" })
        return "stop"
      }
      if (openedViewer || chatCovered()) {
        openedViewer = false
        await closeViewer()
      }
      const name = `may_${index + 1}_${job.jobId.slice(-4)}.jpg`
      let refName = ""
      if (job.refImageDataUrl) {
        refName = `may_family_${job.jobId.slice(-4)}.jpg`
        log(`${index + 1}번: 가족 사진을 먼저 올리는 중`)
        if (!(await uploadImage({ imageDataUrl: job.refImageDataUrl }, refName))) {
          diagnose("upload-family")
          await update(job, { status: "failed", error: "Flow에 가족 사진을 올리지 못했어요." })
          await send({ type: "generation-finished" })
          return "stop"
        }
        await sleep(2000)
      }
      log(`${index + 1}번 "${job.label}" 사진을 올리는 중`)
      let up = await uploadImage(job, name)
      if (!up) {
        log(`${index + 1}번: 한 번 더 올려 볼게요`)
        if (openedViewer || chatCovered()) await closeViewer()
        await sleep(3000)
        up = await uploadImage(job, name)
      }
      if (!up) {
        diagnose("upload")
        await update(job, { status: "failed", error: "Flow에 사진을 올리지 못했어요. 패널 아래 '진단 복사'를 눌러 보내 주세요." })
        alertUser(`${index + 1}번 사진이 Flow에 안 올라가서 멈췄어요. 아래 '진단 복사'를 눌러 메이에게 보내 주세요.`)
        await send({ type: "generation-finished" })
        return "stop"
      }
      await update(job, { status: "uploaded", fileName: name, refName })
      await sleep(2000)
    }
    if (job.status === "uploaded") {
      if (openedViewer || !chatBox() || chatCovered()) {
        openedViewer = false
        await closeViewer()
      }
      await ensureFlowSettings(job.kind)
      const baseline = job.kind === "image" ? currentImageKeys() : currentVideoKeys()
      const thumbBefore = resultThumbs().length
      wantPrompt = norm(job.prompt).slice(0, 60)
      otherPrompts = ((await state()).batch?.jobs || []).filter((j) => j.jobId !== job.jobId).map((j) => norm(j.prompt).slice(0, 60))
      markOldThumbs(job.fileName)
      if (newestFirst) log("새 결과가 목록 맨 위에 쌓이는 화면이에요. 위쪽에서 결과를 찾을게요.")
      const message =
        job.kind === "image" && job.refName
          ? `Edit the image named ${job.fileName} (the photo I uploaded last) and generate exactly 1 image in vertical 9:16 portrait` +
            `${job.imageModel ? ` with ${job.imageModel}` : ""}. The image named ${job.refName} is our family: put these same people ` +
            `(same faces, hair, glasses, hair ties) into the edited ${job.fileName}. Do not make a video. ` +
            `Do not ask me any questions, just start generating. Image prompt: ${job.prompt.replace(/\s+/g, " ")}`
          : job.kind === "image"
          ? `Edit only the image named ${job.fileName} (the photo I uploaded just now) and generate exactly 1 image ` +
            `in vertical 9:16 portrait${job.imageModel ? ` with ${job.imageModel}` : ""}. Do not make a video. ` +
            `Do not ask me any questions, just start generating. Image prompt: ${job.prompt.replace(/\s+/g, " ")}`
          : `Use only the image named ${job.fileName} (the photo I uploaded just now) as the starting frame ` +
            `and generate exactly 1 video in vertical 9:16 portrait, 3 seconds long, with no sound (silent, no audio, no music). ` +
            `Do not ask me any questions, just start generating. Video prompt: ${job.prompt.replace(/\s+/g, " ")}`
      // 사진을 입력칸에 칩으로 붙여서 보낸다 (가족 사진 → 고칠 사진 순서)
      let filled = await fillChat(message)
      if (filled) {
        let attached = true
        if (job.refName) {
          await appendText(" Family photo (attached):")
          attached = (await attachMention(job.refName)) && attached
        }
        await appendText(job.kind === "image" ? " Photo to edit (attached):" : " Starting frame (attached):")
        attached = (await attachMention(job.fileName)) && attached
        if (!attached) {
          // 메이 12/17: 사진 없이 이름만 보내면 Flow가 전혀 다른 장소를 지어낸다 → 절대 보내지 않는다
          diagnose("attach")
          const b = chatBox()
          if (b) { b.focus(); document.execCommand("selectAll"); document.execCommand("delete") }
          await update(job, { status: "failed", error: "사진을 Flow 입력칸에 붙이지 못해 보내지 않았어요. '만들기 시작'을 다시 누르면 이 사진부터 다시 해요." })
          log(`${index + 1}번: 사진을 입력칸에 붙이지 못해 보내지 않았어요 (엉뚱한 장소가 나오는 걸 막으려고). 다음 사진으로 가요.`)
          return
        }
      }
      // 「중지」를 눌렀으면 보내기 직전에 멈춘다 (크레딧 안 씀). 이 사진은 「대기」로 남아 다시 시작하면 이어서 한다
      {
        const st = await state()
        if (st.batch && !st.batch.jobs.some((j) => j.jobId === job.jobId)) {
          log(`「${job.label}」은(는) 목록에서 빠져서 보내지 않았어요.`)
          return
        }
        if (!st.batch?.generating) {
          await update(job, { status: "queued", fileName: "", refName: "" })
          return "stop"
        }
      }
      if (!filled || !(await submitChat())) {
        diagnose("send")
        await update(job, { error: "보내기 버튼을 못 눌렀어요. Flow 대화창의 → 를 직접 누르면 이어서 진행해요." })
        // 사용자가 → 를 직접 누를 수 있게 1분 더 기다린다
        for (let i = 0; i < 20 && chatText(chatBox()); i++) await sleep(3000)
        if (chatText(chatBox())) {
          await send({ type: "generation-finished" })
          log("요청을 보내지 못해 멈췄어요. '진단 복사'를 눌러 보내 주세요.")
          return "stop"
        }
      }
      await update(job, { status: "running", sentAt: Date.now(), baseline, thumbBaseline: thumbBefore, errCards: chatErrorCards().length, error: "" })
      log(`${index + 1}번 "${job.label}" ${job.kind === "image" ? "이미지" : "영상"}를 만드는 중`)
    }

    while (true) {
      if (challengeVisible()) {
        log("Flow에서 확인을 직접 완료해 주세요. (도우미는 기다립니다)")
        await sleep(10000)
        continue
      }
      {
        const st = await state()
        if (!st.batch?.generating) return // 초기화·멈추기
        // 메이 12/19: 만드는 중에 「×」로 이 사진을 뺐으면 결과를 기다리지 않고 다음 사진으로
        if (!st.batch.jobs.some((j) => j.jobId === job.jobId)) {
          log(`「${job.label}」은(는) 목록에서 빠져서 결과를 기다리지 않고 다음으로 가요.`)
          return
        }
      }
      if (await clickApproval()) {
        job.approvedAt = Date.now()
        await sleep(3000)
        continue
      }
      if (approvalShown()) {
        // 질문이 아직 떠 있으면 다른 동작(썸네일 열기·Esc)을 하지 않고 기다린다
        await sleep(POLL_MS)
        continue
      }
      // Flow 생성 실패(「문제가 발생했습니다. 다시 시도해 주세요」+「계속」) → 두 번까지 「계속」을 눌러 다시 시도,
      // 그래도 안 되면 이 사진만 실패로 넘기고 다음 사진으로 (메이 12/10)
      // 12/17 새 Flow: 실패는 대화창에 오류 카드(.chat-error-card)로 뜨고, 끝 3줄은 입력칸 안내 글자라 글자로는 못 봤다 → 보낸 뒤 새로 생긴 오류 카드로 본다.
      // 메이 12/17 「다시 시도가 나오면 또 눌러도 안 돼, 새 프로젝트로 열어야 해」 → 「다시 시도」는 누르지 않고, 이 사진을 대기로 돌린 뒤
      // Flow 첫 화면으로 가서 새 프로젝트를 만들고 그 사진부터 이어 간다. 새 프로젝트에서도 두 번 실패하면 그 사진만 실패로 넘긴다.
      const newErrorCard = chatErrorCards().length > (job.errCards ?? chatErrorCards().length)
      if (newErrorCard || /문제가 발생했습니다|Something went wrong|오류가 발생했습니다/.test(lastChatReply())) {
        const tries = (job.newProjectTries || 0) + 1
        if (tries > 2) {
          log(`${index + 1}번: 새 프로젝트에서도 Flow가 계속 실패했어요. 이 사진은 넘기고 다음으로 가요.`)
          await update(job, { status: "failed", error: "Flow에서 생성이 계속 실패했어요.", sentAt: 0, fileName: "", refName: "", retries: 0, newProjectTries: 0 })
          return
        }
        log(`${index + 1}번: Flow에 「문제가 발생했습니다」가 떠서 새 프로젝트를 만들어 이 사진부터 다시 해요 (${tries}/2)`)
        await update(job, { status: "queued", sentAt: 0, fileName: "", refName: "", retries: 0, errCards: null, baseline: [], thumbBaseline: [], newProjectTries: tries })
        location.href = "https://flow.google.com/"
        return "stop"
      }
      // 크레딧이 모자라면 Flow 는 질문처럼 답하고 영상을 안 만든다 → 기다리지 말고 멈추고 알린다 (메이 12/10: 개인 계정 2크레딧에서 멈춰 있었음)
      if (/need \d+ credits|only have \d+ credits|not enough credits|get more credits|크레딧이 (부족|모자)/i.test(lastChatReply())) {
        const msg = "Flow 크레딧이 모자라요. 크레딧이 있는 계정(울트라)으로 바꾸고 새 프로젝트에서 '만들기 시작'을 다시 눌러 주세요."
        log(msg)
        for (const j of ((await state()).batch?.jobs || []).filter((x) => ["queued", "uploaded", "running"].includes(x.status))) {
          await update(j, { status: "failed", error: msg })
        }
        return
      }
      // 1분이 지나도 승인·결과가 없고 Flow 가 물음표로 끝나는 답을 했으면 사람에게 알린다(한 번만)
      if (!job.askedLogged && !job.approvedAt && Date.now() - (job.sentAt || Date.now()) > 60000 && /\?\s*$/.test(lastChatReply())) {
        job.askedLogged = true
        log(`${index + 1}번: Flow가 질문을 했어요. Flow 대화창에서 직접 답해 주면 이어서 기다려요.`)
      }
      wantPrompt = norm(job.prompt).slice(0, 60)
      otherPrompts = ((await state()).batch?.jobs || []).filter((j) => j.jobId !== job.jobId).map((j) => norm(j.prompt).slice(0, 60))
      const others = ((await state()).batch?.jobs || []).filter((j) => j.jobId !== job.jobId).flatMap((j) => j.claimed || [])
      let video = job.kind === "image" ? newImage([...(job.baseline || []), ...others]) : newVideo([...(job.baseline || []), ...others])
      // 12/17 새 Flow: 보내고 나면 「전체 미디어」 화면의 작은 대화창에 머무는데, 여기엔 다 만든 결과가 안 뜬다 → 20초 지나면 그 대화를 연다
      if (!video && !location.pathname.includes("/chat/") && Date.now() - (job.sentAt || 0) > 20000) {
        const chat = [...document.querySelectorAll('a[href*="/chat/"]')].find(isVisible)
        if (chat) {
          log(`${index + 1}번: 결과를 보려고 Flow 대화를 열어요.`)
          if (!(await trustedClick(chat))) chat.click()
          await sleep(3000)
        }
      }
      if (!video && job.kind !== "image") {
        // 새 결과 썸네일이 생겼으면 마우스를 올려 영상을 불러온다
        const thumbs = resultThumbs()
        // 예전 버전에서 넘어온 작업은 기준 개수가 없다 → 처음부터 차례로 올려 보고, 다른 사진이 가져간 영상은 건너뛴다
        // 12/15 새 Flow 화면: 새 결과가 목록 맨 앞에 생긴다 → 기준 개수만큼 뒤가 아니라 앞쪽(늘어난 만큼)을 본다
        // 12/15: 위치(앞·뒤)로 자르지 않는다 — 목록과 대화창이 방향이 반대라서. 옛 주소가 아닌 썸네일만, 프롬프트 맞는 것 먼저
        const freshAll = thumbs.filter(isFresh)
        const fresh = [...freshAll.filter(promptMatch), ...freshAll.filter((t) => !promptMatch(t))]
        for (const thumb of fresh) {
          await trusted({ type: "trusted-hover", ...center(thumb) })
          await sleep(2500)
          video = newVideo([...(job.baseline || []), ...others])
          if (video) break
          // 마우스만 올려서는 안 나온다(실제 Flow) → 30초마다 한 번 눌러서 열어 본다
          if (Date.now() - (lastOpen.get(thumb) || 0) > 30000) {
            lastOpen.set(thumb, Date.now())
            projectUrl = location.href
            if (!(await trustedClick(thumb))) (thumb).click()
            for (let i = 0; i < 4 && !video; i++) {
              await sleep(1500)
              video = newVideo([...(job.baseline || []), ...others])
            }
            if (video) {
              openedViewer = true
              break
            }
            await closeViewer()
          }
        }
      }
      if (video) {
        await sleep(3000) // 주소가 자리 잡을 때까지
        const src = job.kind === "image" ? video.currentSrc || video.src || "" : videoSrc(video)
        await update(job, { claimed: [...new Set([...(job.claimed || []), srcKey(src)])] })
        try {
          await deliver(video, job)
          await update(job, { status: "done", error: "" })
          log(`${index + 1}번 "${job.label}" ${job.kind === "image" ? "이미지" : "영상"}를 메이로 보냈어요.`)
          if (openedViewer) {
            openedViewer = false
            await closeViewer()
          }
          return
        } catch (err) {
          diagnose(`deliver: ${err?.message || err} | src: ${src.slice(0, 300)}`)
          // 영상은 이미 만들어졌다 → 다음 사진으로 넘어가 크레딧을 더 쓰지 않고 멈춘다. 다시 누르면 가져오기만 다시 한다
          await update(job, { error: `영상은 만들어졌는데 메이로 못 가져왔어요: ${err?.message || err}` })
          await send({ type: "generation-finished" })
          log("영상을 가져오지 못해 멈췄어요. '진단 복사'를 보내 주세요. '만들기 시작'을 다시 누르면 새로 만들지 않고 가져오기만 다시 해요.")
          return "stop"
        }
      }
      // 메이 12/15 「계속 못 찾거나 멈춘 것 같을 때 새로고침」: 4분 지나도 못 가져왔으면 Flow 탭을 한 번 새로고침한다.
      // 새로고침 뒤에는 도우미가 저절로 이어서(만든 결과를 프롬프트로 찾아) 가져온다. 컷마다 한 번만.
      if (!job.reloadedAt && Date.now() - (job.sentAt || Date.now()) > 4 * 60 * 1000 && Date.now() - (job.sentAt || 0) < JOB_TIMEOUT_MS) {
        log(`${index + 1}번: 결과를 아직 못 가져와서 Flow 화면을 한 번 새로고침할게요.`)
        await update(job, { reloadedAt: Date.now() })
        location.reload()
        return "stop"
      }
      if (Date.now() - (job.sentAt || Date.now()) > JOB_TIMEOUT_MS) {
        diagnose("timeout")
        const noResult = resultThumbs().length <= (job.thumbBaseline ?? 0) && !(job.kind === "image" && newImage(job.baseline || []))
        if (noResult) {
          // Flow가 결과를 안 만들었다(실패·응답 없음) → 이 사진은 실패로 두고 다음 사진으로. 올린 기록을 지워서
          // 다 끝난 뒤 「시작」을 다시 누르면 이 사진만 처음부터 새로 만든다 (메이 12/10: 수강생이 매번 손대지 않게)
          log(`${index + 1}번: 결과가 안 나와서 넘어가요. 다 끝난 뒤 '시작'을 다시 누르면 이 사진만 새로 만들어요.`)
          await update(job, { status: "failed", error: "Flow에서 결과가 안 나왔어요.", sentAt: 0, fileName: "", refName: "", retries: 0 })
          return
        }
        await update(job, { error: "결과는 있는데 가져오지 못했어요." })
        await send({ type: "generation-finished" })
        log("결과를 가져오지 못해 멈췄어요(크레딧을 더 쓰지 않게). '진단 복사'를 보내 주세요. 다시 누르면 가져오기만 다시 해요.")
        return "stop"
      }
      await sleep(POLL_MS)
    }
  }

  async function generateAll() {
    if (busy) return log("이미 진행 중이에요.")
    busy = true
    try {
      rememberApprovals()
      // 12/17: 새로고침 직후엔 입력칸이 늦게 생긴다 → 20초까지 기다리고, 그래도 없으면 「만드는 중」 표시를 풀어 다시 누를 수 있게
      // 메이 12/17: Flow 첫 화면(프로젝트 목록)에서 눌렀거나, 「문제가 발생했습니다」로 새 프로젝트가 필요해 첫 화면으로 왔으면 도우미가 새 프로젝트를 만든다
      // 메이 12/19 윈도우 영상: 첫 화면 가운데에도 입력칸(「무엇을 만들까요?」)이 있다. 화면이 작으면 「새 프로젝트」 버튼이 화면 아래로
      // 밀려 있어 진짜 클릭이 빈 곳을 눌렀고, 도우미가 첫 화면 입력칸에 사진·글을 넣었다 → 첫 화면 입력칸에는 「@」로 고를 사진이 없어
      // 「입력칸에 붙이지 못해」로 전부 실패. → 버튼을 화면 안으로 끌어온 뒤 누르고, 프로젝트 화면으로 넘어간 것을 확인한 뒤에만 시작한다
      const onProject = () => /\/project\//.test(location.pathname)
      for (let attempt = 0; attempt < 3 && !onProject(); attempt++) {
        let btn = null
        let tabTries = 0
        for (let i = 0; i < 15 && !btn && !onProject(); i++) {
          btn = findButtons(/새 프로젝트|New project/i).pop()
          if (!btn) {
            // 윈도우 테스트(12/19): 탭 이름이 「grid_view프로젝트」처럼 아이콘 글자와 붙어 있고,
            // 어떤 계정은 「프로젝트」 탭만 눌러도 새 프로젝트(/project/…/chat/new)가 바로 열린다
            const tab = [...document.querySelectorAll('[role="tab"], button')].find((t) => {
              if (!isVisible(t) || t.getAttribute("aria-selected") === "true") return false
              const names = [t.getAttribute("aria-label") || "", t.innerText || "", labelOf(t)].map((x) => x.trim().replace(/^[a-z_]+/, "").trim())
              return names.some((n) => /^(프로젝트|Projects?)$/i.test(n))
            })
            if (tab && tabTries < 3) {
              tabTries++
              tab.scrollIntoView({ block: "center" })
              await sleep(500)
              if (!(await trustedClick(tab))) tab.click()
            }
            await sleep(1000)
          }
        }
        if (onProject()) break
        if (!btn) {
          diagnose(`no-new-project-btn | tabs: ${[...document.querySelectorAll('[role="tab"]')].map((t) => labelOf(t).slice(0, 30)).join(", ")}`)
          break
        }
        log("Flow 새 프로젝트를 만들어요.")
        btn.scrollIntoView({ block: "center" })
        await sleep(800)
        if (attempt === 0) { if (!(await trustedClick(btn))) btn.click() }
        else btn.click()
        for (let i = 0; i < 15 && !onProject(); i++) await sleep(1000)
      }
      if (!onProject()) {
        await send({ type: "generation-finished" })
        return alertUser("Flow 첫 화면에서 새 프로젝트를 못 열었어요. Flow 화면 아래 '프로젝트' → '새 프로젝트'를 눌러 프로젝트를 연 뒤, 여기서 다시 '만들기 시작'을 눌러 주세요.")
      }
      for (let i = 0; i < 20 && !chatBox(); i++) await sleep(1000)
      if (!chatBox()) {
        await send({ type: "generation-finished" })
        return alertUser("Flow 프로젝트 화면에서 다시 '만들기 시작'을 눌러 주세요.")
      }
      while (true) {
        const st = await state()
        if (!st.driver || !st.batch?.generating) return
        const jobs = st.batch.jobs
        const index = jobs.findIndex((j) => j.status === "queued" || j.status === "uploaded" || j.status === "running")
        if (index < 0) {
          await send({ type: "generation-finished" })
          return
        }
        if ((await runJob(jobs[index], index)) === "stop") return
      }
    } finally {
      busy = false
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "ping-flow") return void sendResponse({ ok: true })
    if (msg?.type === "diagnose-now") {
      diagnose("manual").then(() => sendResponse({ ok: true }))
      return true
    }
    if (msg?.type === "generate") void generateAll()
    else return
    sendResponse({ ok: true })
  })
  // 생성 중에 페이지가 새로 열리면 이어서 한다
  state().then((st) => st.driver && st.batch?.generating && sleep(3000).then(generateAll))
})()
