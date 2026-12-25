import { isRoomFact } from "./script/room-fact";
import { quoteFromReview } from "./review-quote";
import { load } from "cheerio";
import type { Platform, Product } from "./types";

export type ImportedImage = { url: string; label: string };

export type ImportResult = {
  product: Partial<Product>;
  images: ImportedImage[];
  /** Photos guests attached to the listing's best review (Coupang embeds them in the page). */
  reviewImages?: ImportedImage[];
  /** Coupang 상세 설명 images (long seller banners with real photos inside); cropped only when listing photos are few. */
  detailImages?: ImportedImage[];
  /** Every room's photos/facts from the 메이 Flow 도우미 (it opens each room's photo window). */
  roomOptions?: RoomOption[];
  /** The chosen room's own photos; then only this room's shots are kept. */
  roomImages?: ImportedImage[];
  /** Rooms copied on a phone (「메이」 즐겨찾기): Coupang's phone page shows one photo per room, so every room's photo is kept. */
  phoneRooms?: boolean;
};

const PLATFORM_HOSTS: Array<[RegExp, Platform]> = [
  [/(^|\.)coupang\.com$/, "coupang"],
  [/myrealtrip\.com$/, "myrealtrip"],
  [/agoda\.(com|co\.kr)$/, "agoda"],
  [/trip\.com$/, "tripcom"],
  [/yanolja\.com$|goodchoice\.kr$|yeogi\.com$/, "yeogi"],
  [/klook\.com$/, "klook"],
  [/booking\.com$/, "booking"],
];

export function detectPlatform(url: string): Platform {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return PLATFORM_HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? "other";
  } catch {
    return "other";
  }
}

type JsonLd = Record<string, unknown>;

const LODGING_TYPES = /Hotel|LodgingBusiness|Resort|BedAndBreakfast|Hostel|Motel|VacationRental|Product|TouristTrip|Accommodation/i;

function flattenJsonLd(node: unknown): JsonLd[] {
  if (Array.isArray(node)) return node.flatMap(flattenJsonLd);
  if (node && typeof node === "object") {
    const obj = node as JsonLd;
    return [obj, ...(obj["@graph"] ? flattenJsonLd(obj["@graph"]) : [])];
  }
  return [];
}

function str(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function imagesFrom(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(imagesFrom);
  if (typeof value === "object") return imagesFrom((value as JsonLd).url ?? (value as JsonLd).contentUrl);
  return [];
}

export function formatWon(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function priceFrom(offers: unknown, priceRange: unknown): string {
  const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
  for (const offer of list as JsonLd[]) {
    const raw = offer.lowPrice ?? offer.price;
    const value = Number(str(raw).replace(/[^\d.]/g, ""));
    if (value > 0) {
      const currency = str(offer.priceCurrency).toUpperCase();
      return currency && currency !== "KRW" ? `${currency} ${value.toLocaleString()}~` : `${formatWon(value)}~`;
    }
  }
  return str(priceRange);
}

function regionFrom(address: unknown): string {
  if (!address || typeof address !== "object") return str(address);
  const a = address as JsonLd;
  return [str(a.addressRegion), str(a.addressLocality)].filter(Boolean).join(" ");
}

function absolutize(url: string, base: string): string | null {
  try {
    const abs = new URL(url, base);
    return abs.protocol === "http:" || abs.protocol === "https:" ? abs.toString() : null;
  } catch {
    return null;
  }
}

/** Extracts product info from site-specific data, then OG tags and schema.org JSON-LD. */
export function parseProductHtml(html: string, pageUrl: string): ImportResult {
  const $ = load(html);
  // 여기어때: everything is in Next.js page data (the 메이 Flow 도우미 reads the page in the user's browser; the server is blocked)
  const next = $("#__NEXT_DATA__").text();
  if (next && /yeogi\.com|goodchoice\.kr/.test(pageUrl)) {
    try {
      const pageProps = JSON.parse(next)?.props?.pageProps ?? {};
      const info = pageProps.accommodationInfo ?? Object.values(pageProps).find((v) => (v as YeogiInfo | null)?.meta?.name);
      if (info?.meta?.name) return parseYeogi(info as YeogiInfo, pageUrl);
      console.error("[yeogi] no accommodationInfo in page data", Object.keys(pageProps).slice(0, 12));
    } catch (error) {
      console.error("[yeogi] parse failed", error);
    }
  }
  const coupang = $("#travel-detail-product-data").text();
  if (coupang) {
    try {
      return withPriciestRoom(withCoupangRooms(parseCoupangTravel(JSON.parse(coupang), pageUrl), coupangRooms($)), $, pageUrl);
    } catch {
      // Fall through to the generic parser if Coupang changes its data shape.
    }
  }
  const meta = (key: string) =>
    $(`meta[property="${key}"]`).attr("content")?.trim() || $(`meta[name="${key}"]`).attr("content")?.trim() || "";

  const nodes = $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((el) => {
      try {
        return flattenJsonLd(JSON.parse($(el).text()));
      } catch {
        return [];
      }
    });
  const lodging = nodes.find((n) => LODGING_TYPES.test(String(n["@type"] ?? "")));

  const rawTitle = str(lodging?.name) || meta("og:title") || $("title").text().trim();
  const name = rawTitle.split(/\s[|\-–]\s/)[0].trim().slice(0, 80);
  const rating = lodging?.aggregateRating
    ? str((lodging.aggregateRating as JsonLd).ratingValue)
    : "";
  const images = [
    ...imagesFrom(lodging?.image),
    meta("og:image"),
    meta("og:image:secure_url"),
    meta("twitter:image"),
  ]
    .map((u) => (u ? absolutize(u, pageUrl) : null))
    .filter((u): u is string => Boolean(u));

  return {
    product: {
      name,
      region: regionFrom(lodging?.address),
      priceText: lodging ? priceFrom(lodging.offers, lodging.priceRange) : "",
      rating: rating ? String(Math.round(Number(rating) * 10) / 10) : "",
      sourceUrl: pageUrl,
      platform: detectPlatform(pageUrl),
    },
    images: [...new Set(images)].slice(0, 8).map((url) => ({ url, label: "" })),
  };
}

const PROVINCES: Array<[RegExp, string]> = [
  [/^서울/, "서울"],
  [/^부산/, "부산"],
  [/^대구/, "대구"],
  [/^인천/, "인천"],
  [/^광주/, "광주"],
  [/^대전/, "대전"],
  [/^울산/, "울산"],
  [/^세종/, "세종"],
  [/^경기/, "경기"],
  [/^강원/, "강원"],
  [/^충청?북|^충북/, "충북"],
  [/^충청?남|^충남/, "충남"],
  [/^전라?북|^전북/, "전북"],
  [/^전라?남|^전남/, "전남"],
  [/^경상?북|^경북/, "경북"],
  [/^경상?남|^경남/, "경남"],
  [/^제주/, "제주"],
];

/** "전라북도 부안군 변산면 …" → "전북 부안", "서울특별시 성북구 …" → "서울 성북". */
const EN_CITIES: Array<[RegExp, string]> = [
  [/\bseoul\b/i, "서울"], [/\bbusan\b/i, "부산"], [/\bincheon\b/i, "인천"], [/\bdaegu\b/i, "대구"], [/\bdaejeon\b/i, "대전"],
  [/\bgwangju\b/i, "광주"], [/\bulsan\b/i, "울산"], [/\bjeju\b/i, "제주"], [/\bgangwon\b/i, "강원"], [/\bgyeonggi\b/i, "경기"],
  [/\bgyeongju\b/i, "경북 경주"], [/\bsokcho\b/i, "강원 속초"], [/\bgangneung\b/i, "강원 강릉"], [/\byeosu\b/i, "전남 여수"],
];

export function shortAddress(address: string): string {
  // Some listings give an English address ("Seoul (7F, 8F) 44, Myeongdong 3-gil, Jung-gu"): never cut it into "Seoul (7F,".
  if (!/[가-힣]/.test(address)) return EN_CITIES.find(([re]) => re.test(address))?.[1] ?? "";
  const [first = "", second = ""] = address.trim().split(/\s+/);
  const province = PROVINCES.find(([pattern]) => pattern.test(first))?.[1] ?? first;
  const city = /^[가-힣]{2,}[시군구]$/.test(second) ? second.slice(0, -1) : second;
  return [province, city].filter(Boolean).join(" ");
}

const COUPANG_CATEGORIES: Record<string, "ticket" | "tour" | "package"> = {
  TICKET: "ticket",
  TOUR: "tour",
  ACTIVITY: "tour",
  PACKAGE: "package",
};

const COUPANG_STAY_TYPES: Record<string, string> = {
  HOTEL: "호텔",
  RESORT: "리조트",
  CONDO: "콘도",
  PENSION: "펜션",
  POOL_VILLA: "풀빌라",
  POOLVILLA: "풀빌라",
  MOTEL: "모텔",
  GUEST_HOUSE: "게스트하우스",
  GUESTHOUSE: "게스트하우스",
  HANOK: "한옥",
  RYOKAN: "료칸",
  GLAMPING: "글램핑",
  CAMPING: "캠핑",
  CARAVAN: "카라반",
};

const COUPANG_IMAGE_LABELS: Record<string, string> = { view: "전경", room: "객실" };

/** Coupang themes → the audience words our hooks and romance lines understand. */
const COUPANG_TARGETS: Array<[RegExp, string]> = [
  [/가족|키즈|아이/, "아이"],
  [/커플|연인/, "커플"],
  [/부모|효도/, "부모님"],
  [/친구|우정|파티/, "친구"],
];

/** Coupang CDN serves resized crops; dropping the resize segment returns the original photo. */
export function coupangOriginalImage(path: string): string {
  const absolute = path.startsWith("//") ? `https:${path}` : path;
  return absolute.replace(/\/image\/resized_image\/thumbnails\/remote\/[^/]+\/image\//, "/image/");
}

type CoupangImage = { originImagePath?: string };
type CoupangData = {
  product?: {
    productName?: string;
    productDetailType?: string;
    /** TICKET(입장권) · TOUR · ACTIVITY · PACKAGE; stays have none or STAY/ACCOMMODATION. */
    productType?: string;
    location?: { address?: string; landmarkDistance?: string };
    trafficNearbyPlace?: { nearbyPlaces?: Array<{ name?: string; distance?: string }> };
    productReview?: { ratingAverage?: number; ratingCount?: number };
    facilities?: Array<{ title?: string; facilities?: Array<{ description?: string }> }>;
    introductions?: Array<{ themes?: string[]; description?: string }>;
    imageGroups?: Array<{ type?: string; name?: string; images?: CoupangImage[] }>;
    representativeVendorItem?: { price?: Record<string, unknown>; vendorItemName?: string };
    content?: { content?: string };
    bestReview?: {
      reviewContent?: { title?: string; content?: string };
      attachmentInfo?: { attachments?: Array<{ originPath?: string; attachmentType?: string; blinded?: boolean }> };
    };
  };
};

/** All listing photos are fetched; the import route keeps the best MAX_ASSETS after the AI looks at them. */
const MAX_COUPANG_IMAGES = 40;

/** Facilities every hotel lists that sell nothing (and made a hook like "장애인 편의가 방안에 있어요"). */
const DULL_FEATURES = /주차장|엘리베이터|인터넷|wi-?fi|와이파이|세탁|편의점|장애인|수하물|짐\s*보관|흡연|금연|소화기|cctv|프런트|프론트|24시간|컨시어지|룸서비스|모닝콜|다리미|우산|휠체어/i;

/** "을지로입구역 100m · 명동 거리 240m": stations and sights within a short walk (Coupang's nearby list). */
function walkAccess(places: Array<{ name?: string; distance?: string }> = []): string {
  const near = places
    .map((p) => ({ name: str(p.name), m: /^(\d+(?:\.\d+)?)\s*(m|km)$/i.exec(str(p.distance)) }))
    .filter((p): p is { name: string; m: RegExpExecArray } => Boolean(p.name && p.m))
    .map((p) => ({ name: p.name, meters: Number(p.m[1]) * (p.m[2].toLowerCase() === "km" ? 1000 : 1) }))
    .filter((p) => p.meters <= 500 && /역$|거리$|시장|해변|해수욕장|공원|백화점|타워|궁$/.test(p.name.replace(/\s+/g, "")));
  const stations = near.filter((p) => /역$/.test(p.name)).sort((a, b) => a.meters - b.meters).slice(0, 1);
  const sights = near.filter((p) => !/역$/.test(p.name)).sort((a, b) => a.meters - b.meters).slice(0, 1);
  return [...stations, ...sights].map((p) => `${p.name} ${p.meters}m`).join(" · ").slice(0, 40);
}

export type CoupangRoom = { name: string; maxPeople: number; beds: string; price: number };

/**
 * Rooms and prices are not in the embedded JSON: Coupang loads them after the page opens, for the dates in the URL.
 * The 메이 Flow 도우미 opens the listing in the user's own browser and waits for this list, so its HTML has them
 * (a plain server fetch does not — then this returns []).
 */
export function coupangRooms($: ReturnType<typeof load>): CoupangRoom[] {
  return $(".lodging-room-result li.lodging-room")
    .toArray()
    .flatMap((li) => {
      const room = $(li);
      const name = room.find(".room-header__item-name").first().text().replace(/\s+/g, " ").trim();
      const facts = room.find(".room-main-facilities .facility-text").toArray().map((e) => $(e).text().trim());
      const prices = room
        .find(".price-value__amount")
        .toArray()
        .map((e) => Number($(e).text().replace(/[^\d]/g, "")))
        .filter((n) => n > 0);
      if (!name || !prices.length) return [];
      const maxPeople = Number(/최대\s*(\d+)\s*인/.exec(facts.join(" "))?.[1] ?? 0);
      const beds = facts.find((f) => /침대|베드/.test(f)) ?? "";
      return [{ name: name.slice(0, 40), maxPeople, beds, price: Math.min(...prices) }];
    });
}

export const ROOM_LABEL_PREFIX = "객실: ";

export type RoomOption = { name: string; price: number; detail: string; images: ImportedImage[] };

/**
 * #may-room-photos (added by the helper): every room's photos and facts (size, amenities). Which room the reel uses is
 * decided later (the one the reference reel shows, else the priciest); until then every room's shots are kept out of the
 * listing gallery so other rooms don't slip in.
 */
export function withPriciestRoom(result: ImportResult, $: ReturnType<typeof load>, pageUrl: string): ImportResult {
  const raw = $("#may-room-photos").text();
  if (!raw) return result;
  try {
    const data = JSON.parse(raw) as { rooms?: Array<{ name?: string; price?: number; photos?: string[]; detail?: string }>; phone?: boolean } & {
      name?: string; price?: number; photos?: string[]; detail?: string;
    };
    const list = data.rooms ?? [data];
    const roomOptions: RoomOption[] = list.flatMap((room) => {
      const label = `${ROOM_LABEL_PREFIX}${str(room.name).slice(0, 24)}`;
      const images = (room.photos ?? []).flatMap((p) => {
        const url = absolutize(coupangOriginalImage(p), pageUrl);
        return url ? [{ url, label }] : [];
      });
      return images.length ? [{ name: str(room.name), price: Number(room.price) || 0, detail: str(room.detail), images }] : [];
    });
    if (!roomOptions.length) return result;
    const keys = new Set(roomOptions.flatMap((r) => r.images.map((i) => i.url.split("?")[0].split("/").pop())));
    return {
      ...result,
      images: result.images.filter((i) => !keys.has(i.url.split("?")[0].split("/").pop())),
      roomOptions,
      ...(data.phone ? { phoneRooms: true } : {}),
    };
  } catch {
    return result;
  }
}

/** The room the reel shows: `pick` (from the AI, by the reference script) or else the priciest. Its facts go to notes. */
export function applyRoomChoice(result: ImportResult, pick?: number): ImportResult {
  const options = result.roomOptions ?? [];
  if (!options.length) return result;
  const priciest = options.reduce((best, r, i) => (r.price > options[best].price ? i : best), 0);
  const room = options[pick !== undefined && options[pick] ? pick : priciest];
  // 판매가 follows the room the reel shows, so the script never mixes one room's people with another's price.
  // Price only, no "N인이면 1인 ○원": dividing by the room's max people was our own math, not what reels say (메이 12/10).
  const priceText = room.price ? `1박 ${formatWon(room.price)}~` : result.product.priceText;
  // 메이 12/13 「휴대폰에서도 침대 사진이 들어와야」: the phone page has one photo per room — the chosen room's first, then the others'.
  const roomImages = result.phoneRooms ? [...room.images, ...options.filter((r) => r !== room).flatMap((r) => r.images)] : room.images;
  return {
    ...result,
    roomImages,
    product: {
      ...result.product,
      priceText,
      notes: [room.detail ? `대표 객실: ${room.detail}` : "", result.product.notes].filter(Boolean).join("\n").slice(0, 2000),
    },
  };
}

/** Cheapest room → 판매가 ("1박 16만 9천원~"), and the room facts the script may sell ("최대 4인 · 싱글침대 4개"). */
export { isRoomFact };
export function withCoupangRooms(result: ImportResult, rooms: CoupangRoom[]): ImportResult {
  if (!rooms.length) return result;
  const cheapest = rooms.reduce((a, b) => (b.price < a.price ? b : a));
  // 객실 구성(「최대 6인 객실 · 싱글침대 2개…」)은 특징 칸에 넣지 않는다 (메이 12/12: 그대로 대본·캡션 ✔에 들어감).
  // 아래 「객실:」 메모 줄에 있으니 AI는 그걸 읽는다. 특징 칸은 시설(수영장·조식 등)만.
  const features = (result.product.features ?? []).filter((f) => !isRoomFact(f)).slice(0, 8);
  const roomLine = `객실: ${rooms.map((r) => `${r.name}(${[r.maxPeople ? `최대 ${r.maxPeople}인` : "", r.beds, `${formatWon(r.price)}`].filter(Boolean).join(", ")})`).join(" / ")}`;
  return {
    ...result,
    product: {
      ...result.product,
      priceText: `1박 ${formatWon(cheapest.price)}~`,
      features,
      notes: [roomLine, result.product.notes].filter(Boolean).join("\n").slice(0, 2000),
    },
  };
}

/** Reads the JSON Coupang Travel embeds in `<script id="travel-detail-product-data">`. */
export function parseCoupangTravel(data: CoupangData, pageUrl: string): ImportResult {
  const p = data.product;
  if (!p?.productName) throw new Error("Not a Coupang Travel product");

  const facilityGroups = p.facilities ?? [];
  const popular = facilityGroups.find((g) => g.title?.includes("인기")) ?? facilityGroups.find((g) => g.title?.includes("편의시설"));
  const features = (popular?.facilities ?? [])
    .map((f) => str(f.description))
    .filter((f) => f && !DULL_FEATURES.test(f))
    .slice(0, 6);

  const themes = p.introductions?.flatMap((i) => i.themes ?? []) ?? [];
  const target = COUPANG_TARGETS.find(([pattern]) => themes.some((t) => pattern.test(t)))?.[1] ?? "";

  const labels = new Map<string, string>();
  for (const group of p.imageGroups ?? []) {
    if (group.type === "all") continue;
    const label = COUPANG_IMAGE_LABELS[group.type ?? ""] ?? str(group.name).slice(0, 30);
    for (const image of group.images ?? []) {
      if (image.originImagePath && !labels.has(image.originImagePath)) labels.set(image.originImagePath, label);
    }
  }
  const all = p.imageGroups?.find((g) => g.type === "all")?.images ?? p.imageGroups?.flatMap((g) => g.images ?? []) ?? [];
  const seen = new Set<string>();
  const images = all.flatMap((image) => {
    const path = image.originImagePath;
    if (!path) return [];
    const url = absolutize(coupangOriginalImage(path), pageUrl);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ url, label: labels.get(path) ?? "" }];
  });

  const price = p.representativeVendorItem?.price ?? {};
  const priceValue = [price.unitPrice, price.salePrice, price.previewFinalUnitPrice].find(
    (v): v is number => typeof v === "number" && v > 0,
  );
  // 메이 12/26 주렁주렁: 쿠팡 입장권(TICKET)이 「숙소 · 1박 30,000원~」으로 들어왔다 → 상품 종류대로, 가격은 「2인 입장권 3만원~」처럼
  const category = (COUPANG_CATEGORIES[str(p.productType).toUpperCase()] as "ticket" | "tour" | "package" | undefined) ?? "stay";
  const optionName = str(p.representativeVendorItem?.vendorItemName).replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20);
  const review = p.bestReview?.reviewContent;
  const notes = [
    review?.content && `베스트 리뷰: ${[review.title, review.content].filter(Boolean).join(" - ")}`,
    themes.length ? `숙소 테마: ${themes.join(", ")}` : "",
    str(p.introductions?.[0]?.description).replace(/\s+/g, " ").slice(0, 400),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 2000);
  const rating = p.productReview?.ratingCount ? p.productReview.ratingAverage : undefined;
  const reviewQuote = quoteFromReview(review?.title, review?.content);

  return {
    product: {
      ...(reviewQuote ? { reviewQuote } : {}),
      // "소노벨 변산 (구 대명리조트 변산/…)" → "소노벨 변산"
      name: p.productName.replace(/\s*[([].*?[)\]]\s*/g, " ").trim().slice(0, 80),
      category,
      stayType: COUPANG_STAY_TYPES[str(p.productDetailType).toUpperCase()] ?? "",
      region: shortAddress(str(p.location?.address)),
      access: walkAccess(p.trafficNearbyPlace?.nearbyPlaces),
      priceText: priceValue ? (category === "stay" ? `1박 ${formatWon(priceValue)}~` : `${optionName ? `${optionName} ` : ""}${formatWon(priceValue)}~`) : "",
      rating: rating ? rating.toFixed(1) : "",
      features,
      target,
      notes,
      sourceUrl: pageUrl,
      platform: "coupang",
    },
    images: images.slice(0, MAX_COUPANG_IMAGES),
    detailImages: [...str(p.content?.content).matchAll(/<img[^>]+src="([^"]+)"/g)]
      .flatMap((m) => {
        const url = absolutize(m[1], pageUrl);
        return url && /coupangcdn\.com/.test(url) ? [{ url, label: "상세 사진" }] : [];
      })
      .slice(0, 6),
    reviewImages: (p.bestReview?.attachmentInfo?.attachments ?? [])
      .filter((a) => a.attachmentType === "IMAGE" && !a.blinded && a.originPath)
      .slice(0, 6)
      .flatMap((a) => {
        const url = absolutize(a.originPath!, pageUrl);
        return url ? [{ url, label: "후기 사진" }] : [];
      }),
  };
}

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

/** Only public http(s) URLs may be fetched by the importer. */
export function assertPublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("올바른 URL이 아닙니다.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("http(s) 주소만 가능합니다.");
  if (PRIVATE_HOST.test(url.hostname)) throw new Error("내부 네트워크 주소는 가져올 수 없습니다.");
  return url;
}

type YeogiImage = { image?: string; title?: string };
type YeogiRoom = {
  name?: string;
  newImages?: YeogiImage[];
  images?: YeogiImage[];
  stay?: { price?: { salePrice?: number; discountPrice?: number }; additional?: { maxPersonalCount?: number; basePersonalCount?: number } };
  additional?: { maxPersonalCount?: number; basePersonalCount?: number };
};
type YeogiInfo = {
  meta: { name: string; grade?: string; address?: string; review?: { rate?: number; count?: number }; newImages?: YeogiImage[]; images?: YeogiImage[] };
  breadcrumbAddress?: { siDo?: string; siGunGu?: string };
  lowestPrice?: { lowestPrice?: number };
  integratedFacilityInfo?: { popularItems?: Array<{ name?: string; priceType?: string }> };
  traffic?: { contents?: string[] };
  details?: Array<{ title?: string; contents?: string[] }>;
  manager?: { comment?: string };
  rooms?: YeogiRoom[];
};

const YEOGI_TYPES: Array<[RegExp, string]> = [
  [/풀빌라/, "풀빌라"], [/펜션/, "펜션"], [/리조트|콘도/, "리조트"], [/호텔/, "호텔"], [/글램핑|캠핑|카라반/, "글램핑"],
  [/한옥/, "한옥"], [/료칸/, "료칸"], [/게스트/, "게스트하우스"], [/모텔/, "모텔"],
];
const stripHtml = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** 여기어때 숙소 page (Next.js data): facts, price, photos, and every room type as a room option (2026-12-10). */
export function parseYeogi(info: YeogiInfo, pageUrl: string): ImportResult {
  const m = info.meta;
  const imgUrl = (i?: YeogiImage) => (i?.image ? absolutize(i.image.startsWith("//") ? `https:${i.image}` : i.image, pageUrl) : null);
  const images = (m.newImages?.length ? m.newImages : m.images ?? []).flatMap((i) => {
    const url = imgUrl(i);
    return url ? [{ url, label: str(i.title).replace(/대표 사진/, "").slice(0, 30) }] : [];
  });
  // Room types: "[SONO Water-ful 2인] 패밀리(취사/스탠다드/더블)" and "패밀리(클린/파크뷰/트윈)" are one room type ("패밀리")
  // split by package, kitchen, view and beds → one option per type with every variant's photos (여기어때 gives 1~4 each).
  const groups = new Map<string, { name: string; price: number; people: string; images: ImportedImage[] }>();
  for (const r of info.rooms ?? []) {
    const full = str(r.name).replace(/^\[[^\]]*\]\s*/, "").trim();
    const type = full.replace(/\s*\(.*$/, "").trim() || full;
    if (!type) continue;
    const g = groups.get(type) ?? { name: type, price: 0, people: "", images: [] };
    for (const i of r.newImages?.length ? r.newImages : r.images ?? []) {
      const url = imgUrl(i);
      if (url && !g.images.some((x) => x.url === url)) g.images.push({ url, label: `${ROOM_LABEL_PREFIX}${type.slice(0, 24)}` });
    }
    const price = Number(r.stay?.price?.salePrice ?? r.stay?.price?.discountPrice ?? 0);
    if (price > 0 && (!g.price || price < g.price)) g.price = price;
    const add = r.stay?.additional ?? r.additional;
    if (!g.people && add?.maxPersonalCount) g.people = `기준 ${add.basePersonalCount ?? "-"}인 / 최대 ${add.maxPersonalCount}인`;
    groups.set(type, g);
  }
  const roomOptions: RoomOption[] = [...groups.values()]
    .filter((g) => g.images.length)
    .map((g) => ({ name: g.name, price: g.price, detail: [g.name, g.people].filter(Boolean).join(" · "), images: g.images.slice(0, 10) }))
    .slice(0, 8);
  const cheapest = (info.rooms ?? [])
    .map((r) => ({ price: Number(r.stay?.price?.salePrice ?? 0), max: Number((r.stay?.additional ?? r.additional)?.maxPersonalCount ?? 0) }))
    .filter((r) => r.price > 0)
    .sort((a, b) => a.price - b.price)[0];
  const low = info.lowestPrice?.lowestPrice ?? cheapest?.price;
  // "조식(유료)": the script must not sell paid things as included
  const features = (info.integratedFacilityInfo?.popularItems ?? [])
    .map((f) => `${str(f.name)}${(f as { priceType?: string }).priceType === "PAID" ? "(유료)" : ""}`)
    .filter((f) => f && !DULL_FEATURES.test(f))
    .slice(0, 6);
  const details = (info.details ?? [])
    .filter((d) => /부대시설|이용 안내|조식|취사/.test(str(d.title)))
    .map((d) => `${d.title}: ${(d.contents ?? []).map(stripHtml).join(" ")}`);
  const notes = [stripHtml(str(info.manager?.comment)), ...details].filter(Boolean).join("\n").slice(0, 2000);
  const rate = m.review?.rate;
  const region = [info.breadcrumbAddress?.siDo, info.breadcrumbAddress?.siGunGu].filter(Boolean).join(" ") || shortAddress(str(m.address));
  return {
    product: {
      name: str(m.name).slice(0, 80),
      category: "stay",
      stayType: YEOGI_TYPES.find(([re]) => re.test(`${m.grade ?? ""} ${m.name}`))?.[1] ?? "",
      region: region.slice(0, 40),
      access: str(info.traffic?.contents?.[0]).slice(0, 40),
      priceText: low ? `1박 ${formatWon(low)}~` : "",
      // 10-point score → the 5-point scale the script rules use (평점 4.8 이상만 말함)
      rating: rate ? (rate / 2).toFixed(1) : "",
      features,
      notes,
      sourceUrl: pageUrl,
      platform: "yeogi",
    },
    images: images.slice(0, MAX_COUPANG_IMAGES),
    roomOptions,
  };
}
