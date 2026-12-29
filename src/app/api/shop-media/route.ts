import { route } from "@/lib/server/http";
import { MEDIA_HOSTS, MEDIA_UA } from "@/lib/server/shop/tikhub";

/**
 * 쇼핑숏폼 영상 받기 중계 (웹판): 틱톡·더우인·샤오홍슈·인스타·유튜브 영상 서버는 다른 사이트의 브라우저 요청을 막는다.
 * 사이트 서버 응답은 4.5MB 까지라 조각(Range)으로 나눠 준다. 정해 둔 영상 서버 주소만 받는다.
 */
const REFERER: Record<string, string> = { douyin: "https://www.douyin.com/", xiaohongshu: "https://www.xiaohongshu.com/" };
const MAX_CHUNK = 4_000_000;

export const GET = route(async (request: Request) => {
  const params = new URL(request.url).searchParams;
  let target: URL;
  try {
    target = new URL(params.get("url") ?? "");
  } catch {
    return Response.json({ error: "주소가 올바르지 않아요." }, { status: 400 });
  }
  if (target.protocol !== "https:" || !MEDIA_HOSTS.test(target.hostname)) {
    return Response.json({ error: "영상 서버 주소만 받을 수 있어요." }, { status: 400 });
  }
  const start = Math.max(0, Number(params.get("start")) || 0);
  const end = Math.min(start + MAX_CHUNK - 1, Number(params.get("end")) || start + MAX_CHUNK - 1);
  const platform = params.get("platform") ?? "";
  const res = await fetch(target, {
    headers: { "User-Agent": MEDIA_UA, Range: `bytes=${start}-${end}`, ...(REFERER[platform] ? { Referer: REFERER[platform] } : {}) },
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  const finalHost = new URL(res.url || target.toString()).hostname;
  if (!MEDIA_HOSTS.test(finalHost)) return Response.json({ error: "영상 서버 밖으로 넘어가서 멈췄어요." }, { status: 400 });
  if (!res.ok) return Response.json({ error: `영상 서버에서 받지 못했어요 (${res.status}).` }, { status: 502 });
  // Range 를 무시하고 통째로 주는 서버면 한도까지만 잘라 보낸다(다음 조각은 그 위치부터 다시 요청).
  let body = new Uint8Array(await res.arrayBuffer());
  let total = Number(res.headers.get("content-range")?.split("/")[1]);
  if (res.status === 200) {
    total = body.byteLength;
    body = body.slice(start, end + 1);
  }
  return new Response(body, {
    headers: {
      // 썸네일(그림)도 이 길로 받는다 (메이 12/29 「소스 고르기 썸네일을 못 불러왔어요」) — 그림이면 그 종류 그대로
      "content-type": /^image\//.test(res.headers.get("content-type") ?? "") ? String(res.headers.get("content-type")) : "video/mp4",
      "x-total": String(Number.isFinite(total) ? total : start + body.byteLength),
      "cache-control": "no-store",
    },
  });
});
