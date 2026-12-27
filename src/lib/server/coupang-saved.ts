/**
 * 맥에 받아 둔 쿠팡 숙소 자료 (메이 2026-12-27 「휴대폰에서 숙소정보 수집 과정이 너무 복잡해」).
 * 쿠팡은 클라우드 서버(이 사이트·숙소지도)를 막는다(403). 메이 맥이 숙소지도 숙소들의 쿠팡 숙소 자료를 매일 조금씩 받아
 * 숙소지도에 올려 두면(travel-shorts/tools/may_coupang_pages.py), 여기서 숙소지도 키로 꺼내 쿠팡 페이지처럼 만들어 넘긴다.
 * 도우미 없는 곳(휴대폰)에서도 쿠팡 링크만 넣으면 사진·소개·옵션이 들어온다. 객실(방마다) 사진·오늘 가격은 없다.
 * 서버에서만 부른다 — 키가 들어 있다.
 */
const MAP_URL = process.env.MAYMAP_URL ?? "https://may-map.pages.dev";

export type SavedCoupangPage = { html: string; url: string; at: string };

/** 쿠팡 링크 → 상품 번호 (/tp/products/123, /m/tp/products/123) */
export function coupangProductId(link: string): string | null {
  return link.match(/coupang\.com\/(?:m\/)?tp\/products\/(\d{6,20})/)?.[1] ?? null;
}

export async function getSavedCoupangPage(link: string): Promise<SavedCoupangPage | null> {
  const id = coupangProductId(link);
  const key = process.env.MAYMAP_STUDIO_KEY;
  if (!id || !key) return null;
  try {
    const res = await fetch(`${MAP_URL}/api/studio-cp?id=${id}`, { headers: { "x-studio-key": key }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const saved = (await res.json()) as { found?: boolean; data?: string; at?: string };
    if (!saved.found || !saved.data) return null;
    // 가져오기는 쿠팡 페이지 속 숙소 자료 칸(#travel-detail-product-data)만 읽는다 → 그 칸만 든 페이지로 만든다
    const data = saved.data.replace(/<\/script/gi, "<\\/script");
    return {
      html: `<html><body><script id="travel-detail-product-data" type="application/json">${data}</script></body></html>`,
      url: `https://trip.coupang.com/tp/products/${id}`,
      at: saved.at ?? "",
    };
  } catch (error) {
    console.error("[coupang-saved] map unavailable", error);
    return null;
  }
}
