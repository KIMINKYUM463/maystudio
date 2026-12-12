import { MAP_STAYS, type MapStay } from "../stay-map";

/**
 * The stay ranking from 메이의 숙소여행지도, fresh: the map is rebuilt every morning (~8시) and again after lunch, so a list
 * copied into the code went stale (메이 2026-12-10 "최신화가 안되어있어요"). The server asks the map with its own key
 * (MAYMAP_STUDIO_KEY) and keeps the answer for 30 minutes; without the key or when the map is down, the bundled copy is used.
 */
const MAP_URL = process.env.MAYMAP_URL ?? "https://may-map.pages.dev";
const TTL_MS = 30 * 60 * 1000;
let cache: { at: number; stays: MapStay[] } | null = null;

export async function getMapStays(): Promise<MapStay[]> {
  // 웹사이트판: this runs in the student's browser, which has no map key. Ask the site's server for today's list instead
  // (메이 12/12 「숙소 링크를 바로 넣으면 레퍼런스를 못 찾아와」 — the browser only had the copy bundled in the code).
  if (process.env.NEXT_PUBLIC_MAYSTUDIO_WEB === "1" && typeof window !== "undefined") return getMapStaysFromSite();
  const key = process.env.MAYMAP_STUDIO_KEY;
  if (!key) return MAP_STAYS;
  // A kept list without any 쿠팡 link is not trusted (메이 12/11 수월산방·태안 물결카라반 「링크가 없다」): ask again.
  if (cache && Date.now() - cache.at < TTL_MS && cache.stays.some((s) => s.coupangUrl)) return cache.stays;
  try {
    const res = await fetch(`${MAP_URL}/api/studio-map`, { headers: { "x-studio-key": key }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`map ${res.status}`);
    const data = (await res.json()) as { stays?: MapStay[] };
    if (!Array.isArray(data.stays) || data.stays.length === 0) throw new Error("empty map");
    // The ranking has no links; the map rows carry each stay's 쿠팡 상품 번호 (c). 반응 랭킹에서 고르면 바로 가져오게 (메이 12/11).
    const hotels = ((await getMapHotels().catch((e) => (console.error("[stay-map] map rows unavailable", e), null))) ?? []) as { n?: string; c?: string }[];
    const cp = new Map(hotels.filter((h) => h.n && h.c).map((h) => [h.n!, h.c!]));
    const stays = data.stays.map((s) => (cp.get(s.name) ? { ...s, coupangUrl: `https://trip.coupang.com/tp/products/${cp.get(s.name)}` } : s));
    // Without the map rows the links are missing: don't keep that list for 30 minutes (메이 12/11 갤럭시엑스 「쿠팡 링크가
    // 없다」) — reuse the last list that had links, and try again on the next request.
    if (cp.size === 0) return cache?.stays.some((s) => s.coupangUrl) ? cache.stays : stays;
    cache = { at: Date.now(), stays };
    return stays;
  } catch (error) {
    console.error("[stay-map] live map unavailable, using the bundled copy", error);
    return cache?.stays ?? MAP_STAYS;
  }
}

async function getMapStaysFromSite(): Promise<MapStay[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.stays;
  try {
    const res = await fetch("/api/stay-map", { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`stay-map ${res.status}`);
    const data = (await res.json()) as { stays?: MapStay[] };
    if (!Array.isArray(data.stays) || data.stays.length === 0) throw new Error("empty map");
    cache = { at: Date.now(), stays: data.stays };
    return data.stays;
  } catch (error) {
    console.error("[stay-map] site list unavailable, using the bundled copy", error);
    return cache?.stays ?? MAP_STAYS;
  }
}

const productIdOf = (url?: string) => url?.match(/\/products\/(\d+)/)?.[1];
const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/^\s*\[[^\]]*\]/, "") // 「[강원 양양] …」 listing prefix
    .replace(/[\s()[\]·&.,\-_'"]/g, "");

/** Listings name the same stay differently ("니지모리 스튜디오" vs "동두천 니지모리스튜디오 료칸"). */
export function sameStayName(a: string, b: string): boolean {
  const [x, y] = [normName(a), normName(b)];
  return x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
}

/**
 * The map stay a 쿠팡 listing is about: by 쿠팡 상품 번호 first (the map keeps each stay's number, so a name written differently on
 * 쿠팡 — 「[강원 양양] 인스케이프 양양 바이 파르나스」 — still finds it), then by name (메이 12/12 「링크를 바로 넣으면 레퍼런스를 못 찾아와」).
 */
export async function findStayForListing(url: string | undefined, name: string | undefined): Promise<MapStay | undefined> {
  const stays = await getMapStays();
  const id = productIdOf(url);
  const byId = id ? stays.find((s) => productIdOf(s.coupangUrl) === id) : undefined;
  if (byId) return byId;
  const n = (name ?? "").trim();
  return n ? stays.find((s) => sameStayName(s.name, n)) : undefined;
}

export async function findMapStayLive(name: string): Promise<MapStay | undefined> {
  return (await getMapStays()).find((s) => s.name === name);
}

let mapCache: { at: number; hotels: unknown[]; hot: unknown } | null = null;

/** Today's raw map rows (the account-free student version) for the 숙소 지도 tab; null without the key or when the map is down. */
export async function getMapHotels(): Promise<unknown[] | null> {
  return (await getMapPage())?.hotels ?? null;
}

/** Today's "오늘 터진 릴스" from the map (rebuilt each morning and after lunch). */
export async function getMapHot(): Promise<unknown> {
  return (await getMapPage())?.hot ?? null;
}

async function getMapPage(): Promise<{ hotels: unknown[]; hot: unknown } | null> {
  const key = process.env.MAYMAP_STUDIO_KEY;
  if (!key) return null;
  if (mapCache && Date.now() - mapCache.at < TTL_MS) return mapCache;
  try {
    const res = await fetch(`${MAP_URL}/api/studio-map?format=map`, { headers: { "x-studio-key": key }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`map ${res.status}`);
    const data = (await res.json()) as { hotels?: unknown[]; hot?: unknown };
    if (!Array.isArray(data.hotels) || data.hotels.length === 0) throw new Error("empty map");
    mapCache = { at: Date.now(), hotels: data.hotels, hot: data.hot ?? null };
    return mapCache;
  } catch (error) {
    console.error("[travel-map] live map unavailable, using the bundled page", error);
    return mapCache ?? null;
  }
}
