/**
 * 웹사이트판 쿠팡 가져오기: 쿠팡은 다른 사이트에서 직접 읽는 걸 막아서
 * "메이 Flow 도우미" 확장이 뒤쪽 탭으로 페이지를 읽고 사진을 받아 준다(extensions/may-flow-helper).
 */
const APP = "wings-app";
const EXT = "wings-flow-helper";
const TIMEOUT_MS = 45_000;

export const NO_EXTENSION_MESSAGE =
  "웹사이트에서 쿠팡 사진을 가져오려면 ‘메이 Flow 도우미’ 확장 프로그램(0.4.0 이상)이 필요해요. 설치하거나 chrome://extensions 에서 새로고침(↻)한 뒤 이 화면도 새로고침해 주세요. 사진을 직접 올려도 돼요.";

type Result = { ok?: boolean; error?: string; html?: string; url?: string; buffer?: ArrayBuffer; mime?: string };

function ask(type: "page-fetch" | "image-fetch", url: string, timeoutMs = TIMEOUT_MS): Promise<Result> {
  const reqId = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error(NO_EXTENSION_MESSAGE));
    }, timeoutMs);
    function onMessage(event: MessageEvent) {
      const data = event.data as Result & { source?: string; type?: string; reqId?: string };
      if (event.source !== window || data?.source !== EXT || data.type !== "fetch-result" || data.reqId !== reqId) return;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (data.ok) resolve(data);
      else reject(new Error(data.error || "확장 프로그램이 가져오지 못했어요."));
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type, reqId, url }, window.location.origin);
  });
}

/** The extension answers a ping right away; without it (or an old one), fail fast instead of waiting 45 s. */
function hasExtension(): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => done(false), 1500);
    function done(found: boolean) {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(found);
    }
    function onMessage(event: MessageEvent) {
      const data = event.data as { source?: string; type?: string; version?: string };
      if (event.source !== window || data?.source !== EXT || data.type !== "hello") return;
      const [major = 0, minor = 0] = String(data.version ?? "").split(".").map(Number);
      done(major > 0 || minor >= 4); // page-fetch arrived in 0.4.0
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: APP, type: "ping" }, window.location.origin);
  });
}

/**
 * 확장이 없으면(휴대폰 등) 사이트 서버가 대신 받아 온다 (메이 12/13 「폰에서도 컴퓨터처럼」).
 * 서버로 받은 페이지에는 날짜별 객실·가격 목록이 없어서(쿠팡이 화면에서 그린다) 숙소 소개·사진·후기까지만 채워진다.
 */
let extensionKnown: boolean | null = null;
async function extensionReady(): Promise<boolean> {
  if (extensionKnown === null) extensionKnown = await hasExtension();
  return extensionKnown;
}

async function viaServer(url: string): Promise<Response> {
  const res = await fetch(`/api/coupang-proxy?url=${encodeURIComponent(url)}`);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `쿠팡에서 받지 못했어요 (${res.status}). 사진을 직접 올려도 돼요.`);
  }
  return res;
}

export async function extFetchPage(url: string): Promise<{ html: string; url: string }> {
  if (!(await extensionReady())) {
    const res = await viaServer(url);
    return { html: await res.text(), url: res.headers.get("x-final-url") || url };
  }
  const res = await ask("page-fetch", url);
  return { html: res.html ?? "", url: res.url || url };
}

export async function extFetchImage(url: string): Promise<ArrayBuffer> {
  if (!(await extensionReady())) return (await viaServer(url)).arrayBuffer();
  return (await ask("image-fetch", url, 20_000)).buffer ?? new ArrayBuffer(0);
}

/** 반응 랭킹 숙소는 쿠팡 링크가 없어서 이름으로 쿠팡 여행을 검색해 1등 결과를 쓴다(검색 결과 JSON 의 첫 productId = 화면 1번). */
export async function findCoupangStay(name: string): Promise<string> {
  const q = name.replace(/\(.*?\)|\[.*?\]/g, " ").replace(/\s+/g, " ").trim();
  const { html } = await extFetchPage(
    `https://trip.coupang.com/tp/search?q=${encodeURIComponent(q)}&productType=ACCOMMODATION`,
  );
  const id = html.match(/"productId":(\d{6,})/)?.[1];
  if (!id) throw new Error(`쿠팡에서 ‘${q}’ 숙소를 찾지 못했어요.`);
  return `https://trip.coupang.com/tp/products/${id}`;
}
