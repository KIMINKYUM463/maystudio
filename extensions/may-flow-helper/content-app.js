// 메이 스튜디오 페이지 ↔ 확장 다리 (window.postMessage)
// app→ext: {source:'wings-app', type:'ping'|'flow-batch', jobs}
// ext→app: {source:'wings-flow-helper', type:'hello'|'job-accepted'|'job-error'|'video-result', jobId, ...}
;(function () {
  const OUT = "wings-flow-helper"
  // 확장을 새로고침하면 옛 스크립트가 페이지에 남는다. 가장 나중에 들어온 스크립트만 답한다
  const token = Math.random().toString(36).slice(2)
  window.__mayAppToken = token
  const live = () => window.__mayAppToken === token && !!chrome.runtime?.id
  const post = (data, transfer) => window.postMessage({ source: OUT, ...data }, window.location.origin, transfer || [])

  post({ type: "hello", version: chrome.runtime.getManifest().version })

  window.addEventListener("message", (event) => {
    if (!live()) return
    if (event.source !== window || event.origin !== window.location.origin) return
    const data = event.data
    if (!data || data.source !== "wings-app") return
    if (data.type === "ping") {
      post({ type: "hello", version: chrome.runtime.getManifest().version })
      return
    }
    // 쿠팡 페이지·사진 읽기(웹사이트판): 확장이 대신 받아서 돌려준다
    if (data.type === "page-fetch" || data.type === "image-fetch") {
      const answer = (res) => {
        if (res?.ok && res.b64) {
          const bin = atob(res.b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          post({ type: "fetch-result", reqId: data.reqId, ok: true, mime: res.mime, buffer: bytes.buffer }, [bytes.buffer])
        } else post({ type: "fetch-result", reqId: data.reqId, ...res })
      }
      try {
        chrome.runtime.sendMessage({ type: data.type, url: data.url }, (res) =>
          answer(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : res)
        )
      } catch (e) {
        answer({ ok: false, error: String(e?.message || e) })
      }
      return
    }
    // 메이 스튜디오가 결과를 저장했는지 (메이 12/15) → 도우미 목록에 「들어감」/「다시 보내기」
    if (data.type === "result-saved" || data.type === "result-save-failed") {
      try {
        chrome.runtime.sendMessage({ type: data.type, jobId: data.jobId, error: data.error || "" }).catch(() => {})
      } catch {}
      return
    }
    if (data.type === "flow-batch") {
      const jobs = Array.isArray(data.jobs) ? data.jobs : []
      const reply = (err) => {
        for (const job of jobs) {
          if (err) post({ type: "job-error", jobId: job?.jobId, error: err })
          else post({ type: "job-accepted", jobId: job?.jobId })
        }
      }
      try {
        chrome.runtime.sendMessage({ type: "flow-batch", jobs }, (res) => {
          reply(chrome.runtime.lastError?.message || (res && !res.ok ? res.error : ""))
        })
      } catch (e) {
        reply(chrome.runtime?.id ? `Flow 도우미에 넘기지 못했어요: ${e?.message || e}` : "Flow 도우미가 새로고침됐어요. 이 화면을 새로고침한 뒤 다시 눌러 주세요.")
      }
    }
  })

  // 영상은 base64 조각으로 들어온다 → 모아서 ArrayBuffer 로 앱에 넘긴다(transfer)
  const pending = new Map()
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "job-failed") {
      post({ type: "job-error", jobId: msg.jobId, error: msg.error || "Flow에서 영상을 받지 못했어요." })
      sendResponse({ ok: true })
      return
    }
    if (msg?.type !== "video-chunk") return
    let entry = pending.get(msg.jobId)
    if (!entry || msg.index === 0) {
      entry = { parts: [], total: msg.total }
      pending.set(msg.jobId, entry)
    }
    entry.parts[msg.index] = msg.b64
    if (msg.index === msg.total - 1) {
      pending.delete(msg.jobId)
      const bin = atob(entry.parts.join(""))
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      post(
        { type: msg.kind === "image" ? "image-result" : "video-result", jobId: msg.jobId, mime: msg.mime || (msg.kind === "image" ? "image/png" : "video/mp4"), videoBuffer: bytes.buffer, clipUrl: msg.clipUrl, label: msg.label, kind: msg.kind || "video" },
        [bytes.buffer]
      )
    }
    sendResponse({ ok: true })
  })
})()
