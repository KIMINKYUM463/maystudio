/**
 * Bridge to the 메이 Flow 도우미 extension (content-app.js, window.postMessage).
 * Coupang only shows rooms and prices after the page opens in a real browser for given dates, so the helper opens the
 * listing in the user's own browser, waits for the room list and hands back the HTML (2026-12-10).
 */
const APP = "wings-app";
const EXT = "wings-flow-helper";

type FetchResult = { ok: boolean; html?: string; url?: string; error?: string };

/** True when the helper answers a ping (it also says hello on its own when the page loads). */
export function helperPresent(timeoutMs = 800): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(v);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source === window && e.data?.source === EXT && e.data?.type === "hello") done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type: "ping" }, window.location.origin);
  });
}

/** Installed helper version from its hello, or null when no helper answers. */
export function helperVersion(timeoutMs = 1500): Promise<string | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (v: string | null) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(v);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source === window && e.data?.source === EXT && e.data?.type === "hello") done(String(e.data.version || "0"));
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type: "ping" }, window.location.origin);
  });
}

/** The listing page as the helper saw it (rooms and prices rendered). Null when there is no helper or it failed. */
/** Why the last fetchPageWithHelper came back empty (메이 12/13 수강생 「도우미가 있는데 자꾸 『도우미가 없어서』」). */
export let lastHelperFetchError = "";

/** The page kept a connection to a helper that was reloaded or updated since; a page reload fixes it. */
export function staleHelperConnection(error: string): boolean {
  return /context invalidated|Receiving end does not exist|message port closed/i.test(error);
}

/** "0.6.5" < "0.6.6". Unknown version → treated as old. */
export function helperOlderThan(version: string | null, min: string): boolean {
  if (!version) return true;
  const a = version.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

/** The reason in plain words, with what to do. */
export function helperFetchFailMessage(error: string): string {
  if (error === "no-helper")
    return "메이 Flow 도우미가 대답하지 않아요. 크롬 확장 프로그램 관리에서 도우미가 켜져 있는지 보고, ↻(새로고침)을 누른 뒤 이 화면도 새로고침(F5)해 주세요.";
  if (error === "timeout")
    return "도우미가 쿠팡 페이지를 4분 넘게 읽다가 멈췄어요. 쿠팡을 직접 한 번 열어 페이지가 정상으로 보이는지(보안 확인 화면이 아닌지) 확인한 뒤 다시 가져오기를 눌러 주세요.";
  if (/context invalidated|Receiving end does not exist|message port closed/i.test(error))
    return "도우미를 새로 켰거나 업데이트한 뒤 이 화면을 새로고침하지 않았어요. 화면을 새로고침(F5)하고 다시 가져와 주세요.";
  return `도우미가 쿠팡 페이지를 읽지 못했어요 (${error.slice(0, 120)}). 크롬 확장 프로그램 관리에서 도우미 ↻(새로고침) → 이 화면 새로고침(F5) 뒤 다시 가져와 주세요.`;
}

// 메이 12/14 수강생 「다른 숙소도 2분 반에 멈춰요」: 객실 칸이 안 잡히는 날엔 도우미가 날짜 4개를 30초씩 기다리고
// (약 3분) 그래도 메인 사진이 든 페이지를 돌려준다. 앱이 2분 반에 먼저 포기해서 아무것도 못 가져왔다 → 4분 기다린다.
export async function fetchPageWithHelper(url: string, timeoutMs = 240_000): Promise<{ html: string; url: string } | null> {
  lastHelperFetchError = "";
  // The helper answers in well under a second, but a busy computer was missing the 0.8 s window.
  if (!(await helperPresent(2000))) {
    lastHelperFetchError = "no-helper";
    return null;
  }
  const reqId = Math.random().toString(36).slice(2);
  const res = await new Promise<FetchResult>((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window || e.data?.source !== EXT || e.data?.type !== "fetch-result" || e.data?.reqId !== reqId) return;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(e.data as FetchResult);
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, error: "timeout" });
    }, timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type: "page-fetch", url, reqId }, window.location.origin);
  });
  if (res.ok && res.html) return { html: res.html, url: res.url || url };
  lastHelperFetchError = res.error || "빈 페이지";
  return null;
}

export type FlowJob = {
  jobId: string;
  label: string;
  imageDataUrl: string;
  prompt: string;
  kind: "image" | "video";
  imageModel?: string;
  /** 우리 가족 사진: the helper uploads it before the place photo and names both in the request. */
  refImageDataUrl?: string;
};

/**
 * 메이 12/14: 12장(겨울 이미지 PNG)을 한 번에 넘기자 「Message exceeded maximum allowed size of 64MiB」 → big pictures are
 * re-saved as JPEG (long side ≤ 2048px, plenty for Flow) and the jobs go to the helper in several smaller messages.
 * The helper appends each message to the same waiting list, so order stays the same.
 */
const SLIM_OVER_CHARS = 2_500_000;
const MAX_MESSAGE_CHARS = 24_000_000;

async function slimDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.length <= SLIM_OVER_CHARS) return dataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image"));
      el.src = dataUrl;
    });
    const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return dataUrl;
  }
}

function jobChars(j: FlowJob): number {
  return j.imageDataUrl.length + (j.refImageDataUrl?.length ?? 0) + j.prompt.length;
}

/** Hands photos to the helper, which opens Flow and works through them one by one. Resolves when the helper took them. */
export async function sendFlowBatch(jobs: FlowJob[], timeoutMs = 15_000): Promise<void> {
  const slim: FlowJob[] = [];
  for (const j of jobs) {
    slim.push({
      ...j,
      imageDataUrl: await slimDataUrl(j.imageDataUrl),
      ...(j.refImageDataUrl ? { refImageDataUrl: await slimDataUrl(j.refImageDataUrl) } : {}),
    });
  }
  const chunks: FlowJob[][] = [];
  let size = 0;
  for (const j of slim) {
    if (!chunks.length || size + jobChars(j) > MAX_MESSAGE_CHARS) {
      chunks.push([]);
      size = 0;
    }
    chunks[chunks.length - 1].push(j);
    size += jobChars(j);
  }
  for (const chunk of chunks) await sendFlowChunk(chunk, timeoutMs);
}

function sendFlowChunk(jobs: FlowJob[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const waiting = new Set(jobs.map((j) => j.jobId));
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window || e.data?.source !== EXT || !waiting.has(e.data?.jobId)) return;
      if (e.data.type === "job-error") {
        cleanup();
        reject(new Error(String(e.data.error || "Flow 도우미가 작업을 받지 못했어요.")));
      } else if (e.data.type === "job-accepted") {
        waiting.delete(e.data.jobId);
        if (waiting.size === 0) {
          cleanup();
          resolve();
        }
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Flow 도우미가 답하지 않아요. 도우미가 켜져 있는지 확인하고 이 화면을 새로고침해 주세요."));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type: "flow-batch", jobs }, window.location.origin);
  });
}

export type FlowResult = { jobId: string; kind: "image" | "video"; mime: string; bytes: ArrayBuffer };

/** Results the helper brings back from Flow (images and clips). Returns a function that stops listening. */
export function onFlowResults(handler: (result: FlowResult) => void): () => void {
  const onMessage = (e: MessageEvent) => {
    if (e.source !== window || e.data?.source !== EXT) return;
    const type = e.data.type;
    if ((type === "video-result" || type === "image-result") && e.data.videoBuffer instanceof ArrayBuffer) {
      const kind = type === "image-result" || String(e.data.mime || "").startsWith("image/") ? "image" : "video";
      handler({ jobId: String(e.data.jobId), kind, mime: String(e.data.mime || ""), bytes: e.data.videoBuffer });
    }
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}

/**
 * Tell the helper whether a result was saved (메이 12/15: 도우미는 「메이로 보냄」인데 사진에 안 들어간 수강생).
 * The helper shows 「메이스튜디오에 들어감」 only after this, and keeps the result for 「다시 보내기」 otherwise.
 */
export function ackFlowResult(jobId: string, ok: boolean, error = ""): void {
  window.postMessage({ source: APP, type: ok ? "result-saved" : "result-save-failed", jobId, error }, window.location.origin);
}

/** A project photo as a data URL for the helper (Flow gets the photo itself, not a link). */
export async function photoDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * A video job's start picture cut to 9:16 (메이 2026-12-11: a wide 쿠팡 photo went to Flow as is, so the vertical clip had to
 * invent the top and bottom or squeeze the room). Cut around focusX (the photo's subject, picked by AI) — a plain centre cut
 * can lose the tub or bed. Already-vertical pictures (Flow/계절 images) pass through untouched.
 */
export async function verticalPhotoDataUrl(url: string, focusX = 0.5): Promise<string> {
  const original = await photoDataUrl(url);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("사진을 읽지 못했어요."));
    el.src = original;
  });
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h || w / h <= 9 / 16 + 0.02) return original;
  const cw = Math.round((h * 9) / 16);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(img, Math.max(0, Math.min(w - cw, Math.round(focusX * w - cw / 2))), 0, cw, h, 0, 0, cw, h);
  return canvas.toDataURL("image/jpeg", 0.92);
}
