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

/** The listing page as the helper saw it (rooms and prices rendered). Null when there is no helper or it failed. */
export async function fetchPageWithHelper(url: string, timeoutMs = 120_000): Promise<{ html: string; url: string } | null> {
  if (!(await helperPresent())) return null;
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
  return res.ok && res.html ? { html: res.html, url: res.url || url } : null;
}
