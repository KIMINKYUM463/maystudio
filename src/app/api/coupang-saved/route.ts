import "@/lib/server/map-site-key";
import { route } from "@/lib/server/http";
import { getSavedCoupangPage } from "@/lib/server/coupang-saved";

/** 도우미 없는 곳(휴대폰)에서 쓰는 쿠팡 숙소 저장본 — 없으면 { found: false } */
export const GET = route(async (request: Request) => {
  const link = new URL(request.url).searchParams.get("url") ?? "";
  const page = await getSavedCoupangPage(link);
  return Response.json(page ? { found: true, ...page } : { found: false });
});
