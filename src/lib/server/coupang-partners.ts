import { BadRequestError } from "@/lib/server/http";
import type { Settings } from "@/lib/types";

const HOST = "https://api-gateway.coupang.com";
const PATH = "/v2/providers/affiliate_open_api/apis/openapi/v1/deeplink";

/** 쿠팡(trip.coupang.com 숙소 포함) 주소인가 */
export function isCoupangUrl(url: string): boolean {
  return /^https?:\/\/([a-z0-9-]+\.)*coupang\.com\//i.test(url.trim());
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function signedDate(): string {
  // yyMMddTHHmmssZ (GMT)
  return new Date().toISOString().replace(/^\d\d(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d).*$/, "$1$2$3T$4$5$6Z");
}

/** 웹사이트판은 브라우저 안에서 돌아서 쿠팡이 직접 요청을 막는다 → 우리 서버 중간 창구(/api/coupang-deeplink)로 보낸다 (메이 12/22). */
const IN_BROWSER = process.env.NEXT_PUBLIC_MAYSTUDIO_WEB === "1" && typeof window !== "undefined";

/** 쿠팡 파트너스 딥링크: 쿠팡 주소 → 내 수익링크 (2026-12-19 메이 키로 숙소 주소 변환 확인) */
export async function coupangDeeplink(url: string, settings: Settings): Promise<string> {
  const access = settings.coupangAccessKey.trim();
  const secret = settings.coupangSecretKey.trim();
  if (!access || !secret) throw new BadRequestError("설정에서 쿠팡 파트너스 Access Key와 Secret Key를 넣어 주세요.");
  if (!isCoupangUrl(url)) throw new BadRequestError("쿠팡 주소만 수익링크로 바꿀 수 있어요.");
  if (IN_BROWSER) return viaRelay(url.trim(), access, secret);
  return requestCoupangDeeplink(url.trim(), access, secret);
}

async function viaRelay(url: string, accessKey: string, secretKey: string): Promise<string> {
  const res = await fetch("/api/coupang-deeplink", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, accessKey, secretKey }),
  });
  const data = (await res.json().catch(() => ({}))) as { link?: string; error?: string };
  if (!res.ok || !data.link) throw new BadRequestError(data.error || "쿠팡에서 수익링크를 만들지 못했어요.");
  return data.link;
}

/** 서버에서만: 받은 키로 쿠팡에 서명 요청을 보내고 수익링크만 돌려준다. 키는 저장·기록하지 않는다. */
export async function requestCoupangDeeplink(url: string, access: string, secret: string): Promise<string> {
  const dt = signedDate();
  const signature = await hmacHex(secret, `${dt}POST${PATH}`);
  const res = await fetch(HOST + PATH, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `CEA algorithm=HmacSHA256, access-key=${access}, signed-date=${dt}, signature=${signature}`,
      "Content-Type": "application/json;charset=UTF-8",
    },
    body: JSON.stringify({ coupangUrls: [url] }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { rCode?: string; rMessage?: string; data?: { shortenUrl?: string }[] };
  if (!res.ok || String(data.rCode) !== "0") {
    if (res.status === 401 || res.status === 403) throw new BadRequestError("쿠팡 파트너스 키가 맞지 않아요. 설정에서 키를 다시 확인해 주세요.");
    throw new BadRequestError(`쿠팡에서 수익링크를 만들지 못했어요. ${data.rMessage || ""}`.trim());
  }
  const short = data.data?.[0]?.shortenUrl;
  if (!short) throw new BadRequestError("쿠팡에서 수익링크를 만들지 못했어요.");
  return short;
}
