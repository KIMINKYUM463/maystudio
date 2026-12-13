import { route } from "@/lib/server/http";

/**
 * 메이 12/13 「10개 중 2번째가 만드는 중으로 멈춰 있어」: Replicate also serves finished clips from
 * ai-gateway-outputs.<id>.r2.cloudflarestorage.com, which the browser can't read (no CORS) and the AI relay doesn't allow.
 * The site's server fetches that file for the student's own page. Only Replicate's file hosts are allowed.
 */
const ALLOWED = [/^replicate\.delivery$/i, /^ai-gateway-outputs\.[a-z0-9]+\.r2\.cloudflarestorage\.com$/i];
const MAX_BYTES = 200_000_000;

export const GET = route(async (request: Request) => {
  const raw = new URL(request.url).searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return Response.json({ error: "주소가 올바르지 않아요." }, { status: 400 });
  }
  if (target.protocol !== "https:" || !ALLOWED.some((re) => re.test(target.hostname))) {
    return Response.json({ error: "리플리케이트 영상 주소만 받을 수 있어요." }, { status: 400 });
  }
  const res = await fetch(target, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!res.ok || !res.body) {
    return Response.json({ error: `리플리케이트에서 영상을 받지 못했어요 (${res.status}).` }, { status: res.status === 404 ? 404 : 502 });
  }
  const size = Number(res.headers.get("content-length") || 0);
  if (size > MAX_BYTES) return Response.json({ error: "파일이 너무 커요." }, { status: 413 });
  return new Response(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") || "video/mp4",
      ...(size ? { "content-length": String(size) } : {}),
      "cache-control": "no-store",
    },
  });
});
