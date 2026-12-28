import { z } from "zod";
import { assertPublicHttpUrl } from "../import-parser";
import { MAX_ASSETS, MAX_SCENE_SHOTS, type Asset, type Project, type Scene, type Settings } from "../types";
import { deleteProjectFile, saveImageAsset } from "./assets";
import { callProvider, extractJson, hasLlm } from "./llm";
import { askVision, visionReady } from "./photo-classify";
import { resolveSeason } from "../script/season-prompts";

/**
 * Free scenery between the stay's own photos: 1~2 shots that fit what the line says ("바다 보면서" →
 * "east sea sunrise korea"), from Openverse (Wikimedia, Flickr, …). Only licences that allow commercial
 * use and editing (CC0, CC BY, CC BY-SA), and every one is credited in the caption.
 */
const OPENVERSE = "https://api.openverse.org/v1/images/";
const SHOTS = 2;
/** Middle and closing beats; the hook stays the stay's own best photo. */
const TARGET_SCENES = ["proof", "extras", "closing"];

/** Romanized place names for the no-AI fallback query. */
const PLACES: Record<string, string> = {
  서울: "Seoul", 부산: "Busan", 제주: "Jeju", 강릉: "Gangneung", 속초: "Sokcho", 양양: "Yangyang", 고성: "Goseong",
  여수: "Yeosu", 경주: "Gyeongju", 가평: "Gapyeong", 남해: "Namhae", 통영: "Tongyeong", 거제: "Geoje", 전주: "Jeonju",
  포항: "Pohang", 태안: "Taean", 인천: "Incheon", 평창: "Pyeongchang", 춘천: "Chuncheon", 강원: "Gangwon",
  경기: "Gyeonggi", 횡성: "Hoengseong", 홍천: "Hongcheon", 단양: "Danyang", 담양: "Damyang", 울산: "Ulsan",
  삼척: "Samcheok", 동해: "Donghae", 서귀포: "Seogwipo", 안동: "Andong", 대구: "Daegu", 대전: "Daejeon",
};

/** Titles that mean a building or lodging: another stay could be mistaken for this one. */
const BUILT = /hotel|resort|inn|motel|hostel|house|home|building|room|lodge|cabin|villa|pool|spa|bath|onsen|sauna|restaurant|cafe|church|temple|castle|people|man|woman|girl|boy|portrait|selfie|frost|macro|abstract/i;

/**
 * The result most likely to be plain scenery of the asked subject: title mentions a query word and no
 * building/people/close-up word. Openverse relevance alone returned frost close-ups for "pine forest".
 */
export function bestScenery<T extends { title?: string | null; url: string }>(results: T[], query: string, used: Set<string>): T | undefined {
  return sceneryCandidates(results, query, used)[0];
}

export function sceneryCandidates<T extends { title?: string | null; url: string }>(results: T[], query: string, used: Set<string>): T[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const fresh = results.filter((r) => !used.has(r.url) && !BUILT.test(r.title ?? ""));
  return fresh.filter((r) => words.some((w) => (r.title ?? "").toLowerCase().includes(w)));
}

const CHECK_PROMPT = (query: string, season = "") =>
  `Is this mainly an outdoor nature or landscape photo that roughly fits "${query}"?${season ? `
It will play in a ${season} reel: say false if it clearly shows another season (e.g. green summer trees or cherry blossoms in a winter reel).` : ""}
Say false if ANY person is visible (even small, far away or from behind) — the reel must show no strangers.
Also false if: a building, pool, bath or other facility is the main subject;
it is a frost/ice/texture close-up or abstract pattern; or it shows text or logos.
JSON only: {"ok":true} or {"ok":false}`;

/** The vision AI confirms the photo really is plain scenery (titles lie: "Pine Forest" was frost on glass). */
export async function looksLikeScenery(bytes: Buffer, query: string, settings: Settings, season = ""): Promise<boolean> {
  if (!visionReady(settings)) return true;
  try {
    const text = await askVision(settings, [{ index: 0, mime: "image/jpeg", data: bytes.toString("base64") }], CHECK_PROMPT(query, season));
    return z.object({ ok: z.boolean() }).parse(extractJson(text)).ok;
  } catch {
    return false;
  }
}

const CHECKS_PER_SCENE = 10; // 메이 12/20: 사람·다른 계절을 엄격히 빼서 4장으론 모자랄 때가 있음

/**
 * 한국관광공사 포토코리아 (TourAPI PhotoGalleryService1, 2026-12-10 메이): Korean scenery near the stay. Every photo in this
 * gallery is 공공누리 제1유형 (출처 표시, 변경·상업 이용 가능), so it may be cropped, recoloured and animated.
 * Used instead of Openverse when the server has TOURAPI_KEY (data.go.kr 일반 인증키).
 */
const TOUR_GALLERY = "https://apis.data.go.kr/B551011/PhotoGalleryService1/gallerySearchList1";
type TourPhoto = { galWebImageUrl?: string; galTitle?: string; galPhotographer?: string; galSearchKeyword?: string; galPhotographyMonth?: string | number };
type Season = "spring" | "summer" | "autumn" | "winter";

/** 메이 12/20: 안내판·표지석·간판·행사 사진은 AI가 보기 전에 제목·검색어로 뺀다(청송 시험에서 「급수대」 안내판이 들어옴). */
const TOUR_NOT_SCENERY = /안내판|안내도|표지|간판|현판|비석|기념비|지도|포스터|행사|축제|공연|체험|기념식|개막|시상|인물|사람|관광객|식당|음식|호텔|리조트|펜션|숙소|객실|수영장|온천|스파|사우나|카페/;

/** 제목에 다른 계절이 적힌 사진(「주왕산의 단풍」인데 촬영 월이 1월로 적힌 것 등)도 뺀다. 절·성당 같은 건물 이름도. */
const TITLE_CLASH: Record<Season, RegExp> = {
  winter: /단풍|가을|벚꽃|봄|여름|신록|철쭉|유채|진달래|해수욕|연꽃|수국/,
  spring: /단풍|가을|설경|눈꽃|겨울|얼음|해수욕/,
  summer: /단풍|가을|설경|눈꽃|겨울|얼음|벚꽃/,
  autumn: /설경|눈꽃|겨울|얼음|벚꽃|봄|해수욕/,
};
const TOUR_BUILDING = /[가-힣]사$|[가-힣]궁(\s|$)|궁\s|산성|성곽|읍성|케이블카|전적|목장|소쇄원|사찰|암자|성당|교회|향교|서원|고택|한옥|궁$|궁궐|박물관|미술관|전시|타워|빌딩|역$|터미널/;

/** 촬영 연월(202401) → 계절. 모르면 "". */
export function monthSeason(month: string | number | undefined): Season | "" {
  const m = Number(String(month ?? "").slice(4, 6));
  if (!m) return "";
  return m <= 2 || m === 12 ? "winter" : m <= 5 ? "spring" : m <= 8 ? "summer" : "autumn";
}

/** 웹사이트판(서버 코드가 브라우저에서 돎): 관광공사 검색·사진은 사이트 서버 /api/tour-photo 가 대신 한다. */
const inBrowser = () => typeof window !== "undefined";

/**
 * 관광공사 사진 검색. season을 주면 그 계절에 찍은 사진을 앞으로 보낸다(촬영 연월). 안내판·행사·시설 사진은 미리 뺀다.
 */
export async function tourSearch(keyword: string, season: Season | "" = "", key = process.env.TOURAPI_KEY ?? ""): Promise<Found[]> {
  if (!keyword.trim()) return [];
  if (!key && inBrowser()) {
    const q = new URLSearchParams({ keyword: keyword.trim(), ...(season ? { season } : {}) });
    const res = await fetch(`/api/tour-photo?${q}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`관광사진 검색 실패 (${res.status})`);
    return ((await res.json()) as { photos?: Found[] }).photos ?? [];
  }
  if (!key) return [];
  const params = new URLSearchParams({ serviceKey: key, MobileOS: "ETC", MobileApp: "maystudio", _type: "json", numOfRows: "500", pageNo: "1", keyword: keyword.trim() });
  // 관광공사 서버가 가끔 연결을 그냥 끊는다(12/20 시험 2번) → 1초 쉬고 두 번까지 다시
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(`${TOUR_GALLERY}?${params}`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok || res.status < 500) break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!res) throw new Error("관광사진 검색 실패");
  if (!res.ok) throw new Error(`관광사진 검색 실패 (${res.status})`);
  const data = (await res.json()) as { response?: { body?: { items?: { item?: TourPhoto | TourPhoto[] } | "" } } };
  const items = data.response?.body?.items;
  const list = items && typeof items === "object" ? items.item : undefined;
  const rows = (Array.isArray(list) ? list : list ? [list] : [])
    .filter((p) => p.galWebImageUrl && !TOUR_NOT_SCENERY.test(`${p.galTitle ?? ""} ${p.galSearchKeyword ?? ""}`))
    .filter((p) => !TOUR_BUILDING.test((p.galTitle ?? "").trim()) && !(season && TITLE_CLASH[season].test(p.galTitle ?? "")))
    // 계절을 알면 다른 계절에 찍은 사진은 빼고(AI 확인 요금 아끼기), 같은 계절 먼저·촬영 월 모르는 사진 다음
    .filter((p) => !season || !monthSeason(p.galPhotographyMonth) || monthSeason(p.galPhotographyMonth) === season)
    .map((p, i) => ({ p, i, rank: !season ? 0 : monthSeason(p.galPhotographyMonth) === season ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ p }) => p);
  return rows
    .map((p) => ({
      title: p.galTitle ?? "",
      url: p.galWebImageUrl!,
      // The caption names the source only: a place title would give the stay's area away.
      creator: p.galPhotographer ? `한국관광공사 포토코리아 · ${p.galPhotographer.replace(/^한국관광공사\s*/, "")}` : "한국관광공사 포토코리아",
      license: "kogl1",
      license_version: "",
      foreign_landing_url: "https://korean.visitkorea.or.kr",
      width: 0,
      height: 0,
    }));
}

/** 지역에 그 계절 사진이 없을 때 마지막으로 찾는 전국 계절 풍경(지명이 안 나오니 숙소 위치도 안 드러남). */
const SEASON_WORD: Record<Season, string> = { winter: "설경", autumn: "단풍", spring: "벚꽃", summer: "여름 바다" };

const TOUR_QUERY_PROMPT = `You pick Korean tourism scenery photos for a travel reel. You get the stay's region and script lines, each with an "id".
For EACH id write one short KOREAN search keyword (1~2 words) for an outdoor scene near that region that fits the line's mood:
a mountain, beach, lake, valley, forest, night view, snow scene or famous natural sight of that area (e.g. "설악산", "경포해변", "남산 야경", "눈 덮인 숲").
Nature, sky and city night views only. Never hotels, pools, hot springs, baths, rooms, restaurants or people.
You also get the reel's "season". Pick a sight that looks right in that season and, when it helps, add one season word:
winter → "설경", "눈" (e.g. "주왕산 설경"); autumn → "단풍"; spring → "벚꽃", "봄"; summer → "계곡", "여름 바다". Never a season word that clashes with the reel.
"nearby" lists real sights close to the stay, nearest first: when it is not empty, start each keyword with one of those names
(a different one per line when you can), e.g. "주왕산 설경", "주산지". Only fall back to other names of the region if none fits.
Output JSON only, keyed by the given ids: {"queries":{"proof":"남산 야경","closing":"설경"}}`;

/** "서울 중구" → "서울", "강원 양양" → "양양": the most specific place word for a fallback gallery search. */
export function tourPlace(region: string): string {
  const words = region.split(/[\s,·]+/).filter(Boolean).map((w) => w.replace(/(특별시|광역시|특별자치도|특별자치시|시|군|구|도)$/, ""));
  return words.at(-1) || words[0] || "";
}

async function tourQueriesFor(
  project: Pick<Project, "product">,
  scenes: Scene[],
  settings: Settings,
  season: Season | "" = "",
  nearby: string[] = [],
): Promise<Record<string, string>> {
  const place = tourPlace(project.product.region);
  // AI가 없으면 가까운 관광지부터 장면마다 하나씩
  const fallback = Object.fromEntries(scenes.map((s, i) => [s.id, nearby[i] ?? place]));
  if (!hasLlm(settings)) return place || nearby.length ? fallback : {};
  const user = JSON.stringify({ region: project.product.region, season: season || "any", nearby, lines: scenes.map((s) => ({ id: s.id, line: s.narration || s.caption })) });
  try {
    const parsed = z
      .object({ queries: z.record(z.string(), z.string().max(40)) })
      .parse(extractJson(await callProvider(settings, TOUR_QUERY_PROMPT, user)));
    return Object.fromEntries(scenes.map((s) => [s.id, parsed.queries[s.id] || place]));
  } catch {
    return place || nearby.length ? fallback : {};
  }
}

/**
 * 메이 12/20 「주변 관광지로 찾기」: 관광공사 관광정보(KorService2)에서 숙소 이름으로 숙소 좌표를 찾고, 반경 15km 안 관광지
 * (가까운 순)를 받아 그 이름으로 포토코리아(제1유형)에서 찾는다. 숙소 사진 자체는 제3유형(변경 금지)이라 쓰지 않는다.
 */
const KOR = "https://apis.data.go.kr/B551011/KorService2";
type KorItem = { title?: string; mapx?: string; mapy?: string; addr1?: string };

async function korList(op: string, params: Record<string, string>, key: string): Promise<KorItem[]> {
  const q = new URLSearchParams({ serviceKey: key, MobileOS: "ETC", MobileApp: "maystudio", _type: "json", ...params });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${KOR}/${op}?${q}`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const items = ((await res.json()) as { response?: { body?: { items?: { item?: KorItem | KorItem[] } | "" } } }).response?.body?.items;
        const list = items && typeof items === "object" ? items.item : undefined;
        return Array.isArray(list) ? list : list ? [list] : [];
      }
      if (res.status < 500) return [];
    } catch {
      /* 관광공사 서버가 연결을 끊을 때가 있다 → 다시 */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return [];
}

/** 관광지 목록 중 자연 풍경이 아닌 곳(전수관·기념공원·놀이공원·광장 등). */
const SIGHT_NOT_NATURE = /탑$|망루|경찰|촬영지|세이프|선탄|발견지|충혼|전수관|기념|양조|미디어|월드|어뮤즈|콜로세움|파크|광장|단지|슬로시티|캘리포니아|비치$|센터|마을|시장|거리|공방|농장|목장|체험|학교|관$|원$|정$/;

/** "[청송] 소노벨 청송 (구 대명리조트)" → "소노벨 청송" */
export function stayKeyword(name: string): string {
  return name.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
}

/** 숙소 주변 관광지 이름(가까운 순, 건물·시설 이름 뺌). 숙소를 못 찾으면 []. */
export async function nearbySights(stayName: string, region = "", key = process.env.TOURAPI_KEY ?? ""): Promise<string[]> {
  const name = stayKeyword(stayName);
  if (!name) return [];
  if (!key && inBrowser()) {
    try {
      const res = await fetch(`/api/tour-photo?${new URLSearchParams({ nearby: name, region })}`, { signal: AbortSignal.timeout(30_000) });
      return res.ok ? (((await res.json()) as { sights?: string[] }).sights ?? []) : [];
    } catch {
      return [];
    }
  }
  if (!key) return [];
  // 숙소(32)로 먼저, 없으면 종류 상관없이(협곡열차·체험장 같은 상품), 그래도 없으면 띄어쓰기 빼고(「백두대간 협곡열차」→「백두대간협곡열차」)
  let stays = await korList("searchKeyword2", { keyword: name, contentTypeId: "32", numOfRows: "10", pageNo: "1" }, key);
  if (!stays.length) stays = await korList("searchKeyword2", { keyword: name, numOfRows: "10", pageNo: "1" }, key);
  if (!stays.length && /\s/.test(name)) stays = await korList("searchKeyword2", { keyword: name.replace(/\s+/g, ""), numOfRows: "10", pageNo: "1" }, key);
  const place = tourPlace(region);
  const stay = stays.find((s) => s.mapx && s.mapy && (!place || (s.addr1 ?? "").includes(place))) ?? stays.find((s) => s.mapx && s.mapy);
  if (!stay) return [];
  const sights = await korList(
    "locationBasedList2",
    { mapX: stay.mapx!, mapY: stay.mapy!, radius: "15000", contentTypeId: "12", arrange: "E", numOfRows: "40", pageNo: "1" },
    key,
  );
  const names = sights
    .map((s) => (s.title ?? "").replace(/\([^)]*\)/g, "").trim())
    .filter((t) => t && !TOUR_NOT_SCENERY.test(t) && !TOUR_BUILDING.test(t) && !SIGHT_NOT_NATURE.test(t));
  return [...new Set(names)].slice(0, 12);
}

/**
 * 지역 이름("청송")으로 찾은 사진 중 숙소 주변 관광지 이름이 제목에 있는 사진을 앞으로(가까운 관광지 먼저).
 * 작은 관광지는 사진첩에 그 계절 사진이 거의 없어서, 관광지마다 따로 검색하지 않고 지역 검색 결과를 이렇게 줄 세운다.
 */
export function nearFirst<T extends { title?: string | null }>(found: T[], nearby: string[]): T[] {
  if (!nearby.length) return found;
  const words = nearby.map((n) => n.replace(/\s+/g, ""));
  const rank = (t: string) => {
    const flat = t.replace(/\s+/g, "");
    const i = words.findIndex((w) => flat.includes(w) || (w.length >= 3 && w.includes(flat) && flat.length >= 2));
    return i < 0 ? words.length : i;
  };
  return found.map((r, k) => ({ r, k, n: rank(r.title ?? "") })).sort((a, b) => a.n - b.n || a.k - b.k).map(({ r }) => r);
}

/** 같은 제목(「남한산성」 사진 수십 장)이 확인 기회를 다 쓰지 않게 제목마다 3장까지. */
export function onePerTitle<T extends { title?: string | null }>(found: T[], max = 3): T[] {
  const seen = new Map<string, number>();
  return found.filter((r) => {
    const t = (r.title ?? "").replace(/\s+/g, "");
    if (!t) return true;
    const n = (seen.get(t) ?? 0) + 1;
    seen.set(t, n);
    return n <= max;
  });
}

/** 전국 계절 풍경(「설경」)은 매번 같은 사진이 나오지 않게 섞는다. */
function shuffled<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Always-findable scenery when nothing better is known. */
const GENERIC = ["forest landscape", "mountain sunrise", "night sky stars", "sea sunset"];

export function placeQuery(region: string): string | null {
  const words = region.split(/[\s,·]+/).reverse();
  const place = words.map((w) => PLACES[w.replace(/(시|군|구|도)$/, "")] ?? PLACES[w]).find(Boolean);
  return place ? `${place} landscape` : null;
}

const resultSchema = z.object({
  results: z.array(
    z.object({
      title: z.string().nullable().default(""),
      url: z.string(),
      creator: z.string().nullable().default(""),
      license: z.string(),
      license_version: z.string().nullable().default(""),
      foreign_landing_url: z.string().nullable().default(""),
      width: z.number().nullable().default(0),
      height: z.number().nullable().default(0),
    }),
  ),
});
type Found = z.infer<typeof resultSchema>["results"][number];

export function licenseLabel(license: string, version?: string | null): string {
  if (license === "kogl1") return "공공누리 제1유형";
  return license === "cc0" ? "CC0" : `CC ${license.toUpperCase()}${version ? ` ${version}` : ""}`;
}

export async function search(query: string): Promise<Found[]> {
  const params = new URLSearchParams({
    q: query,
    license: "cc0,by,by-sa",
    category: "photograph",
    page_size: "20",
    mature: "false",
  });
  const res = await fetch(`${OPENVERSE}?${params}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`풍경 소재 검색 실패 (${res.status})`);
  // Openverse mostly serves 1024px previews (1024x683); that fills the frame once the camera crops in.
  return resultSchema
    .parse(await res.json())
    .results.filter((r) => Math.max(r.width ?? 0, r.height ?? 0) >= 1000 && Math.min(r.width ?? 0, r.height ?? 0) >= 600);
}

const QUERY_PROMPT = `You pick free stock scenery for a Korean travel reel. You get some script lines, each with an "id".
For EACH id write one short English image search query (2~3 plain words) for nature or scenery that matches the mood of that line:
e.g. "pine forest", "starry night sky", "snowy mountains", "misty lake", "sunrise sea", "autumn leaves", "falling snow".
Nature and sky only. Never pools, hot springs, baths, saunas, rooms, buildings or any facility: viewers would take them for the
stay's own (misleading advertising). Also no place names (they find nothing), people or brands.
Output JSON only, keyed by the given ids: {"queries":{"proof":"pine forest","closing":"snowy mountains"}}`;

export async function queriesFor(project: Pick<Project, "product">, scenes: Scene[], settings: Settings): Promise<Record<string, string>> {
  const fallback = placeQuery(project.product.region);
  if (!hasLlm(settings)) return fallback ? Object.fromEntries(scenes.map((s) => [s.id, fallback])) : {};
  const user = JSON.stringify({
    region: project.product.region,
    stayType: project.product.stayType,
    lines: scenes.map((s) => ({ id: s.id, line: s.narration || s.caption })),
  });
  try {
    const parsed = z
      .object({ queries: z.record(z.string(), z.string().max(80)) })
      .parse(extractJson(await callProvider(settings, QUERY_PROMPT, user)));
    // Keep only answers for the scenes asked about (models sometimes key by topic instead).
    const byId = Object.fromEntries(scenes.filter((sc) => parsed.queries[sc.id]).map((sc) => [sc.id, parsed.queries[sc.id]]));
    return Object.keys(byId).length ? byId : Object.fromEntries(scenes.map((sc, i) => [sc.id, Object.values(parsed.queries)[i] ?? GENERIC[i % GENERIC.length]]));
  } catch {
    return fallback ? Object.fromEntries(scenes.map((s) => [s.id, fallback])) : {};
  }
}

/** Drops scenery from an earlier script (files and scene references) so regenerating doesn't pile them up. */
export async function removeOldScenery(projectId: string, assets: Asset[], scenes: Scene[]): Promise<{ assets: Asset[]; scenes: Scene[] }> {
  const old = new Set(assets.filter((a) => a.scenery).map((a) => a.id));
  if (!old.size) return { assets, scenes };
  await Promise.all(assets.filter((a) => old.has(a.id)).flatMap((a) => [deleteProjectFile(projectId, a.file), deleteProjectFile(projectId, a.originalFile)]));
  return {
    assets: assets.filter((a) => !old.has(a.id)),
    scenes: scenes.map((s) => ({
      ...s,
      assetId: s.assetId && old.has(s.assetId) ? (s.extraAssetIds.find((id) => !old.has(id)) ?? null) : s.assetId,
      extraAssetIds: s.extraAssetIds.filter((id) => !old.has(id)),
    })),
  };
}

/** Puts `assetId` in the middle of a scene's quick cuts (never first: the line opens on the stay). */
export function insertCut(scene: Scene, assetId: string): Scene {
  const extra = [...scene.extraAssetIds];
  if (1 + extra.length >= MAX_SCENE_SHOTS) extra.splice(Math.floor(extra.length / 2), 1);
  extra.splice(Math.ceil(extra.length / 2), 0, assetId);
  return { ...scene, extraAssetIds: extra };
}

export async function addScenery(
  projectId: string,
  project: Pick<Project, "product" | "assets"> & Partial<Pick<Project, "style">>,
  scenes: Scene[],
  settings: Settings,
): Promise<{ assets: Asset[]; scenes: Scene[] }> {
  let assets = project.assets;
  const slots = Math.min(SHOTS, MAX_ASSETS - assets.length);
  const targets = scenes.filter((s) => TARGET_SCENES.includes(s.id)).slice(0, slots);
  if (!targets.length) return { assets, scenes };
  // 메이 12/20: 웹사이트판도 관광공사 사진(사이트 서버가 키를 들고 대신 검색). Openverse는 키 없는 내 컴퓨터 판에서만.
  const useTour = Boolean(process.env.TOURAPI_KEY) || inBrowser();
  const reelSeason: Season | "" = project.style ? resolveSeason(project.style.season) : "";
  const nearby = useTour ? await nearbySights(project.product.name, project.product.region) : [];
  const queries = useTour ? await tourQueriesFor(project, targets, settings, reelSeason, nearby) : await queriesFor(project, targets, settings);
  const used = new Set<string>();
  for (const scene of targets) {
    const query = queries[scene.id];
    if (!query) continue;
    try {
      // Long AI queries ("forest hot spring night korea") often match nothing; retry shorter, then the region.
      const words = query.split(/\s+/);
      const tries = useTour
        ? // 상품 이름 그대로(「백두대간 협곡열차」: 관광정보는 붙여 쓰고 사진첩은 띄어 써서 AI 검색어로는 0장)도 한 번
          [query, words[0] ?? "", stayKeyword(project.product.name), tourPlace(project.product.region), SEASON_WORD[reelSeason || "autumn"]].filter(Boolean)
        : [query, words.slice(-2).join(" "), words.at(-1) ?? "", GENERIC[used.size % GENERIC.length]].filter(Boolean);
      let pick: Found | undefined;
      let bytes: Buffer | undefined;
      let checked = 0;
      for (const q of [...new Set(tries)]) {
        const found = useTour
          ? (q === SEASON_WORD[reelSeason || "autumn"]
              ? shuffled(onePerTitle(await tourSearch(q, reelSeason), 1))
              : onePerTitle(nearFirst(await tourSearch(q, reelSeason), nearby))
            ).filter((r) => !used.has(r.url))
          : sceneryCandidates(await search(q), q, used);
        for (const candidate of found) {
          if (checked++ >= CHECKS_PER_SCENE) break;
          used.add(candidate.url);
          const res =
            useTour && inBrowser()
              ? await fetch(`/api/tour-photo?img=${encodeURIComponent(candidate.url)}`, { signal: AbortSignal.timeout(25_000) })
              : await fetch(assertPublicHttpUrl(candidate.url), { signal: AbortSignal.timeout(20_000) });
          if (!res.ok) continue;
          const data = Buffer.from(await res.arrayBuffer());
          const season = project.style ? { spring: "spring", summer: "summer", autumn: "autumn", winter: "winter" }[resolveSeason(project.style.season)] : "";
          if (await looksLikeScenery(data, q, settings, season)) {
            [pick, bytes] = [candidate, data];
            break;
          }
        }
        if (pick || checked >= CHECKS_PER_SCENE) break;
      }
      if (!pick || !bytes) continue;
      const asset = await saveImageAsset(projectId, bytes, "풍경");
      const credited: Asset = {
        ...asset,
        scenery: true,
        group: "other",
        // Checked to have no people above; skip the face mosaic (it misread water ripples as a face).
        faceChecked: true,
        credit: {
          title: (useTour ? "관광사진" : (pick.title ?? "")).slice(0, 200),
          author: (pick.creator || "작자 미상").slice(0, 120),
          license: licenseLabel(pick.license, pick.license_version),
          url: (pick.foreign_landing_url || pick.url).slice(0, 500),
        },
      };
      assets = [...assets, credited];
      scenes = scenes.map((s) => (s.id === scene.id ? insertCut(s, credited.id) : s));
    } catch (error) {
      console.error("[scenery]", query, error);
    }
  }
  return { assets, scenes };
}
