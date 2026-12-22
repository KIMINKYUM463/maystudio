import { isCoupangUrl, requestCoupangDeeplink } from "@/lib/server/coupang-partners";
import { BadRequestError, route } from "@/lib/server/http";

/**
 * 중간 창구 (메이 12/22): 웹사이트판은 수강생 브라우저 안에서 돌고, 쿠팡은 브라우저의 직접 요청을 막는다.
 * 수강생 화면이 자기 키와 숙소 주소를 보내면 여기서 쿠팡에 전달하고 수익링크만 그 요청에 돌려준다.
 * 키·주소·링크를 저장하거나 기록하지 않는다. 쿠팡 주소만 받는다.
 */
export const POST = route(async (request: Request) => {
  const body = (await request.json().catch(() => null)) as { url?: unknown; accessKey?: unknown; secretKey?: unknown } | null;
  const url = typeof body?.url === "string" ? body.url.trim() : "";
  const accessKey = typeof body?.accessKey === "string" ? body.accessKey.trim() : "";
  const secretKey = typeof body?.secretKey === "string" ? body.secretKey.trim() : "";
  if (!accessKey || !secretKey || accessKey.length > 200 || secretKey.length > 200) {
    throw new BadRequestError("설정에서 쿠팡 파트너스 Access Key와 Secret Key를 넣어 주세요.");
  }
  if (!url || url.length > 2000 || !isCoupangUrl(url)) throw new BadRequestError("쿠팡 주소만 수익링크로 바꿀 수 있어요.");
  const link = await requestCoupangDeeplink(url, accessKey, secretKey);
  return Response.json({ link }, { headers: { "cache-control": "no-store" } });
});
