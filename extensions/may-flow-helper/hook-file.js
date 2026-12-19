// Flow 페이지 쪽(MAIN)에서 실행: 도우미가 표시해 둔 동안(data-may-catch-file 또는 may-catch 신호) 눌리는 사진 올리기 칸은
// 파일 창을 열지 않고 화면에 붙여 둔다 → 도우미가 파일을 넣는다 (12/17 새 Flow는 두 번째부터 화면 밖 칸을 다시 씀)
// 메이 12/19: Flow가 처음 뜰 때 <html> 표시를 지워 버려 도우미가 「연결 안 됨」으로 봤다 → 신호를 받을 때마다 다시 표시하고,
// 잡기 켜기·끄기도 <html> 표시와 별도로 신호(may-catch)로 받는다. 칸을 직접 누르지 않는(label·클릭 이벤트) 경우도 막는다
;(() => {
  if (window.__mayFileHook) return
  window.__mayFileHook = true
  const html = () => document.documentElement
  const mark = () => { if (html()) html().dataset.mayFileHook = "1" }
  mark()
  let catchOn = false
  const catching = () => catchOn || html()?.dataset.mayCatchFile === "1"
  document.addEventListener("may-hook-ping", mark)
  document.addEventListener("may-catch", (e) => { catchOn = e.detail === "on"; mark() })
  const caught = []
  const grab = (input, how) => {
    input.setAttribute("data-may-caught", "1")
    if (!input.isConnected) {
      input.style.display = "none"
      document.body.appendChild(input)
    }
    caught.push(how)
    html().dataset.mayCaughtHow = how
  }
  const orig = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {
    if (this.type === "file" && catching()) return grab(this, "click")
    return orig.apply(this, arguments)
  }
  if (HTMLInputElement.prototype.showPicker) {
    const origShow = HTMLInputElement.prototype.showPicker
    HTMLInputElement.prototype.showPicker = function () {
      if (this.type === "file" && catching()) return grab(this, "showPicker")
      return origShow.apply(this, arguments)
    }
  }
  // label 이나 클릭 이벤트로 열리는 경우
  document.addEventListener("click", (e) => {
    if (!catching()) return
    const t = e.target
    const input = t instanceof HTMLInputElement && t.type === "file" ? t
      : t?.closest?.("label")?.control?.type === "file" ? t.closest("label").control : null
    if (input) { e.preventDefault(); grab(input, "event") }
  }, true)
  // 새 방식 파일 창(showOpenFilePicker)을 쓰면 가로챌 수 없다 → 표시만 남겨 진단에 보이게
  if (window.showOpenFilePicker) {
    const origOpen = window.showOpenFilePicker
    window.showOpenFilePicker = function () {
      if (catching()) html().dataset.mayCaughtHow = "showOpenFilePicker(가로채지 못함)"
      return origOpen.apply(this, arguments)
    }
  }
})()
