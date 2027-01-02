import { route } from "@/lib/server/http";

/**
 * 휴대폰처럼 「메이 Flow 도우미」 확장을 못 까는 곳에서 쿠팡 **사진**을 서버가 받아 온다 (메이 12/13 「폰에서도 컴퓨터처럼」).
 * 페이지는 수강생이 폰에서 직접 열어 「메이」 즐겨찾기로 복사해 온다(쿠팡은 서버의 페이지 요청을 막는다 → 우회하지 않음).
 * 쿠팡 사진 주소(coupangcdn)만 받는다 — 다른 주소는 거절.
 */
const ALLOWED = /^([a-z0-9-]+\.)*coupangcdn\.com$/i;
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
  "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6",
  Accept: "text/html,application/xhtml+xml,image/avif,image/webp,image/*,*/*;q=0.8",
};
const MAX_BYTES = 8_000_000;

export const GET = route(async (request: Request) => {
  const raw = new URL(request.url).searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return Response.json({ error: "주소가 올바르지 않아요." }, { status: 400 });
  }
  if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) {
    return Response.json({ error: "쿠팡 사진 주소만 가져올 수 있어요." }, { status: 400 });
  }
  const res = await fetch(target, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  const finalHost = new URL(res.url || target.toString()).hostname;
  if (!ALLOWED.test(finalHost)) return Response.json({ error: "쿠팡 밖으로 넘어가서 멈췄어요." }, { status: 400 });
  if (!res.ok) return Response.json({ error: `쿠팡에서 받지 못했어요 (${res.status}).` }, { status: 502 });
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return Response.json({ error: "파일이 너무 커요." }, { status: 413 });
  return new Response(body, {
    headers: {
      "content-type": res.headers.get("content-type") || "application/octet-stream",
      "x-final-url": res.url || target.toString(),
      "cache-control": "no-store",
    },
  });
});
