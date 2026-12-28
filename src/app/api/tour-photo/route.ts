import { route } from "@/lib/server/http";
import { nearbySights, tourSearch } from "@/lib/server/scenery";

/**
 * 한국관광공사 포토코리아 중계 (메이 12/20 「무료 풍경 컷을 관광공사 API로」). 웹사이트판은 서버 코드가 브라우저에서 돌아
 * 사이트의 TOURAPI_KEY를 못 쓰고, 사진 주소(tong.visitkorea.or.kr)는 브라우저에서 바로 못 읽는다(CORS 없음).
 * 그래서 검색과 사진 받기만 사이트 서버가 대신 한다. 키는 서버에만 있고 화면에 나가지 않는다.
 *   GET ?keyword=설악산 → { photos: [...] }
 *   GET ?nearby=소노벨 청송&region=경북 청송군 → { sights: ["주왕산", "주산지", ...] } (숙소 주변 관광지, 가까운 순)
 *   GET ?img=https://tong.visitkorea.or.kr/... → 사진 파일
 */
const IMG_HOSTS = new Set(["tong.visitkorea.or.kr"]);

export const GET = route(async (req: Request) => {
  const url = new URL(req.url);
  const img = url.searchParams.get("img");
  if (img) {
    let target: URL;
    try {
      target = new URL(img);
    } catch {
      return Response.json({ error: "사진 주소가 올바르지 않아요." }, { status: 400 });
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") return Response.json({ error: "사진 주소가 올바르지 않아요." }, { status: 400 });
    if (!IMG_HOSTS.has(target.hostname)) return Response.json({ error: "관광공사 사진만 받을 수 있어요." }, { status: 400 });
    const res = await fetch(target, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok || !res.body) return Response.json({ error: `사진을 받지 못했어요 (${res.status})` }, { status: 502 });
    return new Response(res.body, {
      headers: { "content-type": res.headers.get("content-type") ?? "image/jpeg", "cache-control": "public, max-age=86400" },
    });
  }
  const nearby = (url.searchParams.get("nearby") ?? "").trim().slice(0, 40);
  if (nearby) {
    if (!process.env.TOURAPI_KEY) return Response.json({ error: "관광사진 키가 서버에 없어요." }, { status: 503 });
    return Response.json({ sights: await nearbySights(nearby, (url.searchParams.get("region") ?? "").slice(0, 40)) });
  }
  const keyword = (url.searchParams.get("keyword") ?? "").trim().slice(0, 40);
  if (!keyword) return Response.json({ error: "검색어가 없어요." }, { status: 400 });
  if (!process.env.TOURAPI_KEY) return Response.json({ error: "관광사진 키가 서버에 없어요." }, { status: 503 });
  const season = url.searchParams.get("season") ?? "";
  const ok = season === "spring" || season === "summer" || season === "autumn" || season === "winter" ? season : "";
  return Response.json({ photos: await tourSearch(keyword, ok) });
});
