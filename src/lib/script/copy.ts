import { isRoomFact } from "./room-fact";
import { isWeakLabel } from "../photo-groups";
import type { Asset, Copy, Platform, Product, Scene, Style, TemplateId } from "../types";
import { dedupeFeatures } from "./generator";
import { josa } from "./josa";
import { proofLine, REVIEW_AUDIENCE } from "./review";
import { audienceOf } from "./romance";

export const MAX_HASHTAGS = 7; // 메이 방식: 7개
export const LINK_PLACEHOLDER = "{링크}";

/** Wording Coupang Partners requires on every post and link page that carries a partner link. */
export const COUPANG_DISCLOSURE = "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";
const GENERAL_DISCLOSURE = "[광고] 이 게시물은 제휴 링크를 포함하며, 예약 시 일정액의 수수료를 받을 수 있어요.";

export function disclosureFor(platform: Platform): string {
  return platform === "coupang" ? COUPANG_DISCLOSURE : GENERAL_DISCLOSURE;
}

/** The caption must carry a disclosure line somewhere (메이 12/10: no "[광고]" in front of the hook, it sits lower). */
export function hasDisclosure(caption: string): boolean {
  return caption.split("\n").some((l) => /\[광고\]|#광고|수수료를 (제공)?받/.test(l));
}

const TEMPLATE_TAGS: Record<TemplateId, string[]> = {
  review: ["숙소추천", "감성숙소"],
  emotional: ["감성숙소", "숙소추천"],
  deal: ["가성비숙소", "숙소특가"],
  luxury: ["호캉스", "럭셔리호텔"],
};

const CATEGORY_TAGS: Record<Product["category"], string> = {
  stay: "숙소",
  tour: "투어",
  ticket: "입장권",
  package: "여행",
};

export function normalizeTag(tag: string): string {
  return tag.replace(/^#+/, "").replace(/[\s#.,!?'"()[\]{}]/g, "");
}

const PROVINCES: Record<string, string[]> = {
  경북: ["경상북도"], 경남: ["경상남도"], 전북: ["전라북도", "전북특별자치도"], 전남: ["전라남도"],
  충북: ["충청북도"], 충남: ["충청남도"], 강원: ["강원도", "강원특별자치도"], 제주: ["제주도", "제주특별자치도"],
  경기: ["경기도"], 서울: ["서울특별시"], 부산: ["부산광역시"], 인천: ["인천광역시"], 대구: ["대구광역시"],
  광주: ["광주광역시"], 대전: ["대전광역시"], 울산: ["울산광역시"],
};

/** Place words of this stay (region parts with and without 시·군·구, long province names, the stay name). */
export function placeWords(product: Pick<Product, "region" | "name">): string[] {
  const words = new Set<string>();
  for (const raw of product.region.split(/[\s,·|/]+/)) {
    const w = normalizeTag(raw);
    if (w.length < 2) continue;
    words.add(w);
    const bare = w.replace(/(특별자치도|특별시|광역시|도|시|군|구|읍|면)$/, "");
    if (bare.length >= 2) words.add(bare);
    for (const [short, longs] of Object.entries(PROVINCES)) {
      if (w === short || longs.includes(w)) [short, ...longs].forEach((x) => words.add(x));
    }
  }
  const name = normalizeTag(product.name.split(/\s/)[0] ?? "");
  if (name.length >= 2) words.add(name);
  return [...words];
}

/**
 * 지명 비공개 (메이 규칙): drops hashtags with the city/county or the stay name. Province-level 권역 tags
 * (#강원도여행, #경북여행) stay, as in her own captions.
 */
export function withoutPlaceTags(tags: string[], product: Pick<Product, "region" | "name">): string[] {
  const provinces = new Set(Object.entries(PROVINCES).flatMap(([short, longs]) => [short, ...longs]));
  const words = placeWords(product).filter((w) => !provinces.has(w));
  return tags.filter((t) => !words.some((w) => t.includes(w)));
}

export function buildHashtags(product: Product, template: TemplateId): string[] {
  const region = normalizeTag(product.region.split(/[\s,·]/)[0] ?? "");
  const city = normalizeTag(product.region.trim().split(/[\s,·]+/).at(-1) ?? "");
  const target = normalizeTag(product.target.split(/[,·/]/)[0] ?? "");
  const candidates = [
    region && `${region}${CATEGORY_TAGS[product.category]}`,
    city && product.stayType && `${city}${normalizeTag(product.stayType)}`,
    region && `${region}여행`,
    ...TEMPLATE_TAGS[template],
    target && `${target}여행`,
    "여행스타그램",
  ];
  const tags = candidates.map((t) => normalizeTag(t || "")).filter(Boolean);
  return [...new Set(tags)].slice(0, MAX_HASHTAGS);
}

type CopySource = {
  product: Product;
  style: Pick<Style, "template" | "showName" | "watermark"> & Partial<Pick<Style, "showPlace">>;
  copy?: Pick<Copy, "linkNumber">;
  /** Photo names (AI-labelled) fill the ✔️ list when the listing has fewer than four features. */
  assets?: (Pick<Asset, "label" | "group"> & Partial<Pick<Asset, "id" | "credit" | "scenery">>)[];
  /** The reel's script: the caption retells its middle beats instead of template sentences. */
  scenes?: (Pick<Scene, "id" | "narration"> & Partial<Pick<Scene, "assetId" | "extraAssetIds">>)[];
};

/** CC licences (BY, BY-SA) require crediting every free photo the reel actually shows. */
export function creditLine({ assets = [], scenes = [] }: Pick<CopySource, "assets" | "scenes">): string {
  const shown = new Set(scenes.flatMap((s) => [s.assetId, ...(s.extraAssetIds ?? [])]));
  const credits = assets.filter((a) => a.credit && a.id && shown.has(a.id)).map((a) => `${a.credit!.author} (${a.credit!.license})`);
  if (!credits.length) return "";
  // 관광공사 사진(공공누리 제1유형)은 출처만, CC 사진은 Openverse 표시까지
  const cc = assets.some((a) => a.scenery !== false && a.credit && a.id && shown.has(a.id) && !a.credit.license.startsWith("공공누리"));
  // 미리 넣어 둔 숙소 장면 사진(족욕 등, 메이 12/22, scenery:false)이 있으면 「사진 출처」
  const onlyScenery = assets.every((a) => !(a.credit && a.id && shown.has(a.id)) || a.scenery !== false);
  return `📷 ${onlyScenery ? "풍경 사진" : "사진 출처"}: ${[...new Set(credits)].join(", ")}${cc ? " · Openverse" : ""}`;
}

/** Spoken beats end mid-sentence ("…숨어 있었어요,", "…있으니까"); the caption needs whole sentences. */
export function captionSentence(narration: string): string {
  const text = narration.replace(/\s*\n\s*/g, " ").trim().replace(/[,\s]+$/, "");
  if (!text) return "";
  if (/[.!?]$/.test(text)) return text;
  return /[요다]$/.test(text) ? `${text}.` : `${text}요.`;
}

const STORY_BEATS = ["proof", "points"];
const FEELING_BEATS = ["extras", "kicker"];

/** The caption opens with the hook: the cover line normally, the spoken first sentence for "review". */
export function hookLineFor(scenes: Pick<Scene, "kind" | "caption" | "narration">[], template: TemplateId): string {
  const hook = scenes.find((s) => s.kind === "hook") ?? scenes[0];
  if (!hook) return "";
  if (template !== "review") return hook.caption;
  // A long spoken hook makes a weak first caption line; the 2-line cover ("후기 9.7점 / 온수풀 독채") reads better.
  const spoken = hook.narration.trim();
  return spoken && spoken.replace(/\s/g, "").length <= 30 ? spoken : hook.caption.replace(/\s*\n\s*/g, " ") || spoken;
}

const REVIEW_CHECKS = 4;
const INSTAGRAM_HANDLE = /^@[A-Za-z0-9._]{1,30}$/;

/**
 * Caption layout of the benchmark reels, line for line: 감탄 첫 줄😳 → "알고 보니 여기는…"
 * → 경험🥰 → ✔️ 4개 → "…라면 한 번쯤은 꼭 가보셨으면 좋겠어요." → 만족✨ → 아무 댓글/팔로우/프로필링크 N번
 * → 해시태그 5개. "[광고]" stays in front so the hook is still the first thing people read.
 */
export function buildReviewCaption({ product, style, copy, assets = [], scenes = [] }: CopySource, hookLine: string, hashtags: string[]): string {
  // AI hooks may end on a comma ("…있어요,"); the caption's first line must end cleanly.
  const opener = hookLine.replace(/\s*\n\s*/g, " ").trim().replace(/[,\s]+$/, "");
  const features = dedupeFeatures(product.features.map((f) => f.trim()).filter((f) => f && !isRoomFact(f)));
  // Benchmark captions always carry four ✔️ lines; top up from water/signature photo names.
  const photoChecks = dedupeFeatures([
    ...features,
    ...assets.filter((a) => a.group === "water").map((a) => a.label.trim()),
    ...assets.filter((a) => a.group === "signature").map((a) => a.label.trim()),
  ]).filter((f) => !isWeakLabel(f) && !features.includes(f));
  const checks = [...features, ...photoChecks].slice(0, REVIEW_CHECKS);
  const [first, second] = features;
  const audience = REVIEW_AUDIENCE[audienceOf(product.target)];
  const beat = (ids: string[]) =>
    ids.map((id) => captionSentence(scenes.find((sc) => sc.id === id)?.narration ?? "")).filter(Boolean);
  const scriptStory = beat(STORY_BEATS);
  const scriptFeeling = beat(FEELING_BEATS);
  let story: string[];
  let feeling: string[];
  if (scriptStory.length && scriptFeeling.length) {
    // AI-written beats read naturally; the last feeling line carries the benchmark's 🥰.
    story = scriptStory;
    feeling = scriptFeeling.map((line, i, all) => (i === all.length - 1 ? `${line}🥰` : line));
  } else {
    const had = product.visited ? "있더라고요" : "있어요";
    const proof = proofLine(product);
    // "…펜션인데" → "…펜션인데요,"; the non-visited "…숨어 있었어요," already ends a sentence.
    const proofSentence = /인데$/.test(proof) ? `${proof}요,` : proof.replace(/,$/, ".");
    story = first ? [proofSentence, `${josa(first, "이")} ${had}.`] : [];
    feeling = second
      ? [`${second}까지 있어서`, `${audience.activity} ${product.visited ? "너무 좋았어요" : "딱 좋아요"}.🥰`]
      : [];
  }
  const verdict = product.visited ? "만족도 정말 높았던 숙소였습니다.✨" : "이번 시즌 저장해둘 곳으로 추천해요.✨";
  const handle = style.watermark.trim();
  const lines = [
    `${opener}${/[?!.]$/.test(opener) ? "" : "."}😳`,
    "",
    ...story,
    "",
    ...feeling,
    "",
    ...checks.map((f) => `✔️ ${f}`),
    "",
    audience.wish,
    "한 번쯤은 꼭 가보셨으면 좋겠어요.",
    "",
    ...(product.priceText ? ["이 가격에 이 모든 걸 누릴 수 있다니,"] : []),
    verdict,
    "",
    "📌 숙소 정보가 궁금하신 분들은 아무 댓글이나 남겨주세요☺️",
    "⚠️팔로우를 하셔야 DM 오류가 없더라구요 😂",
    ...(copy?.linkNumber ? [`❤️ 프로필링크 ${copy.linkNumber}번에서도 확인할 수 있어요!`] : []),
    ...(INSTAGRAM_HANDLE.test(handle) ? [`🩵 바로가기 : ${handle}`] : []),
    "",
    disclosureFor(product.platform),
    creditLine({ assets, scenes }),
    "",
    hashtags.map((t) => `#${t}`).join(" "),
  ];
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function buildCaption({ product, style, assets, scenes }: CopySource, hookLine: string, keyword: string, hashtags: string[]): string {
  // 지명 비공개: the region shows only when 「장소 보이기」 is on.
  const place = [style.showPlace && product.region, style.showName && product.name].filter(Boolean).join(" | ");
  const info = [
    place && `📍 ${place}`,
    product.priceText &&
      `💰 ${product.priceText}${product.originalPriceText ? ` (정가 ${product.originalPriceText})` : ""} · 날짜별로 달라요`,
    product.rating && `⭐ ${product.rating}`,
  ].filter(Boolean) as string[];
  const features = product.features.map((f) => f.trim()).filter((f) => f && !isRoomFact(f)).slice(0, 3);
  const lines = [hookLine.replace(/\n/g, " ").trim(), "", ...info];
  if (features.length) lines.push("", ...features.map((f) => `✔ ${f}`));
  lines.push(
    "",
    disclosureFor(product.platform),
    "",
    hashtags.map((t) => `#${t}`).join(" "),
    "",
    keyword ? `👉 숙소 정보는 댓글에 '${keyword}' 남겨주세요! DM으로 보내드려요` : "👉 숙소 정보는 아무 댓글이나 달아주세요! DM으로 보내드려요",
  );
  const credit = creditLine({ assets, scenes });
  if (credit) lines.push("", credit);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function buildPinnedComment(keyword: string, template: TemplateId = "emotional"): string {
  // 메이 2026-12-11 문구 그대로. 키워드가 있으면 첫 줄만 그 키워드로.
  const follow = "⚠️팔로우를 하셔야 DM 오류가 없더라구요 😂";
  return template === "review" || !keyword
    ? `📌 숙소 정보는 아무 댓글이나 남겨주시면 DM으로 보내드려요!\n${follow}`
    : `📌 숙소 정보는 댓글에 '${keyword}' 남겨주시면 DM으로 보내드려요!\n${follow}`;
}

/** DM 자동 응답 (메이 12/10 문구 그대로). Non-Coupang stays keep the same shape with a general disclosure. */
export function buildDmTemplate(product: Product): string {
  const disclosure =
    product.platform === "coupang"
      ? "구매 시 쿠팡파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다"
      : "예약 시 제휴 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다";
  return ["안녕하세요! ", "요청하신 정보 알려드려요 👇", "", disclosure, "", LINK_PLACEHOLDER].join("\n");
}

/** Replaces the link placeholder with the actual link. */
export function fillDmLink(dmTemplate: string, link: string): string {
  return dmTemplate.split(LINK_PLACEHOLDER).join(link);
}

export function buildCopy(source: CopySource, hookLine: string, keyword: string): Copy {
  const { template } = source.style;
  const all = buildHashtags(source.product, template);
  const hashtags = source.style.showPlace ? all : withoutPlaceTags(all, source.product);
  return {
    caption:
      template === "review"
        ? buildReviewCaption(source, hookLine, hashtags)
        : buildCaption(source, hookLine, keyword, hashtags),
    hashtags,
    commentKeyword: keyword,
    pinnedComment: buildPinnedComment(keyword, template),
    dmTemplate: buildDmTemplate(source.product),
    linkNumber: source.copy?.linkNumber,
  };
}
