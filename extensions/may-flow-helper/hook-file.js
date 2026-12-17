// Flow 페이지 쪽(MAIN)에서 실행: 도우미가 표시해 둔 동안(data-may-catch-file) 눌리는 사진 올리기 칸은
// 파일 창을 열지 않고 화면에 붙여 둔다 → 도우미가 파일을 넣는다 (12/17 새 Flow는 두 번째부터 화면 밖 칸을 다시 씀)
;(() => {
  if (window.__mayFileHook) return
  window.__mayFileHook = true
  document.documentElement.dataset.mayFileHook = "1"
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
})()
