// 12/28 다시 읽기
import type { Project, Settings } from "@/lib/types";
import type { Shop } from "@/lib/shop/types";
import { callProvider, extractJson, scriptSettings } from "../llm";

/**
 * 키트 ④ 대본 5안 — 레퍼 아이템 분류 → 채널 5개(분류 칸 편수가 많은 채널 + 같은 종류 아이템을 다룬 채널) →
 * 채널 하나당 한 안, 그 채널 「대본쓰는법」대로. 틀은 대본 공식 T1~T23. 모델은 최상급(대본 쓰는 모델과 같음).
 */
type Guide = {
  formula: string;
  scriptRules: string;
  thumbRules: string;
  captionRules: string;
  counts: Record<string, Record<string, number>>;
  channels: Record<string, string>;
};

let guideCache: Guide | null = null;
export async function loadGuide(): Promise<Guide> {
  // 큰 자료(약 800KB)라 쓸 때만 불러온다 — 웹판에서도 대본 단계에서만 받는다.
  guideCache ??= (await import("@/lib/shop/guide/guide.json")).default as Guide;
  return guideCache;
}

/** 제품 이름에서 같은 종류를 찾을 낱말 (두 글자 이상 한글·영문). */
function productWords(name: string): string[] {
  return [...new Set(name.split(/[\s·,/()]+/).map((w) => w.trim()).filter((w) => w.length >= 2))].slice(0, 6);
}

export function pickChannels(guide: Guide, category: string, productName: string, count = 5, exclude: string[] = []): string[] {
  const byCat = Object.entries(guide.counts)
    .filter(([acc]) => guide.channels[acc])
    .map(([acc, c]) => ({ acc, n: c[category] ?? 0, total: c.total ?? 0 }))
    .sort((a, b) => b.n - a.n || b.total - a.total);
  const words = productWords(productName);
  const sameItem = Object.entries(guide.channels)
    .map(([acc, doc]) => ({ acc, hits: words.reduce((s, w) => s + (doc.split(w).length - 1), 0) }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  const picked: string[] = [];
  const add = (acc: string) => {
    if (!picked.includes(acc) && !exclude.includes(acc) && picked.length < count) picked.push(acc);
  };
  // 분류 칸 상위 3 + 같은 종류 아이템을 다룬 채널 2 → 모자라면 분류 순서대로 채운다.
  byCat.filter((x) => !exclude.includes(x.acc)).slice(0, 3).forEach((x) => add(x.acc));
  sameItem.filter((x) => !exclude.includes(x.acc)).slice(0, 4).forEach((x) => picked.length < count && add(x.acc));
  byCat.forEach((x) => add(x.acc));
  return picked;
}

/** 여성 화자일 때 빼는 채널 (메이 12/28 「여성 선택할 때는 shopping_flavorr 넣지 마」) */
export const FEMALE_EXCLUDE = ["shopping_flavorr"];

/** 남성 화자면 꼭 넣는 채널 (메이 12/28 「남성일 땐 shopping_flavorr, home_space_tips 꼭 들어가게」) */
export const MALE_MUST = ["shopping_flavorr", "home_space_tips"];

/**
 * 화자별로 꼭 넣는 채널을 넣는다. 이미 뽑혔으면 그 자리 그대로, 없으면 2안부터 차례로 끼우고 맨 끝 안을 뺀다.
 * 여성: 채이홈(chae2home)은 1안이나 2안에 (메이 12/28). 남성: MALE_MUST 두 채널.
 */
export function pinFemaleChannel(channels: string[], speaker: string, guide: Guide): string[] {
  const male = /남성/.test(speaker); // 화면과 같게: 남성이 아니면 여성
  const must = (male ? MALE_MUST : ["chae2home"]).filter((c) => guide.channels[c]);
  let out = [...channels];
  must.forEach((pin, k) => {
    const at = out.indexOf(pin);
    if (at >= 0 && (male || at <= 1)) return;
    const rest = out.filter((c) => c !== pin);
    const slot = Math.min(1 + k, rest.length);
    out = [...rest.slice(0, slot), pin, ...rest.slice(slot)].slice(0, channels.length);
  });
  return out;
}

/** 채널 문서 10절 「말 속도: 1초에 7.6자」 → 예상 길이 계산용. */
export function charsPerSec(doc: string): number {
  const m = doc.match(/말 속도:\s*1초에\s*([\d.]+)자/);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > 3 && v < 12 ? v : 6.8;
}

export function spokenChars(text: string): number {
  return text.replace(/[\s.,!?~"'“”‘’·…()[\]-]/g, "").length;
}

export function infoBlock(project: Project, shop: Shop): string {
  const i = shop.ref.info;
  return [
    `제품: ${i.product || project.product.name}`,
    `분류: ${i.category}`,
    `장점: ${i.merits.join(" / ")}`,
    `핵심 소구점(5안 모두에): ${i.hero}`,
    `차별점(최소 3안에): ${i.diff}`,
    `확인된 사실: ${i.facts.join(" / ")}`,
    `레퍼 가격: ${i.price || "없음"}`,
    `오늘 가격(이 값만 쓸 수 있음): ${shop.priceToday || "확인 안 됨 — 가격 숫자 쓰지 말 것"}`,
    shop.productFacts ? `제품 페이지에서 확인한 것:\n${shop.productFacts}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function writeShopScripts(project: Project, settings: Settings, speaker: string) {
  const shop = project.shop!;
  const guide = await loadGuide();
  const channels = pinFemaleChannel(
    pickChannels(guide, shop.ref.info.category, shop.ref.info.product || project.product.name, 5, /남성/.test(shop.speaker) ? [] : FEMALE_EXCLUDE),
    shop.speaker,
    guide,
  );
  const system = `너는 한국 인스타 쇼핑 릴스 대본 작가야. 아래 「대본 공식」과 「대본 5안 규칙」을 그대로 따른다.

# 대본 5안 규칙 (메이 쇼핑 지침 ④)
${guide.scriptRules}

# 대본 공식
${guide.formula}`;
  const user = `# 레퍼(잘 된 영상) — 소구점·구조만 참고, 문장은 새로
나레이션: ${shop.ref.transcript}
화면 글자: ${shop.ref.screenText}
컷 흐름: ${shop.ref.shots.map((s) => `[${s.role}] ${s.line}`).join(" → ")}
말투: ${shop.ref.info.tone}

# 정보 카드
${infoBlock(project, shop)}

# 화자 — 5안 모두 이 성별의 사람이 말한다 (말투는 아래 채널 대본을 따른다)
${/남성/.test(speaker) ? "남성" : "여성"}
${/남성/.test(speaker) ? "남성 화자: 채널 대본이 여성 말투여도 남자가 말하는 것처럼 바꾼다(「언니」「여자들」「엄마인 저」 같은 말 금지, 가족은 아내·아이로)." : "여성 화자: 「~입니다」「~습니다」「~됩니다」 같은 딱딱한 말투는 한 문장도 쓰지 않는다. 채널 대본이 그렇게 끝나도 「~예요」「~이에요」「~더라고요」「~거든요」 같은 말하듯 부드러운 끝말로 바꾼다(메이 12/28)."}

# 채널 5개 — 채널 하나당 한 안, 그 채널 대본쓰는법의 문장 순서·후킹방법·잇는 말·끝말·CTA 모양대로
${channels.map((acc, n) => `\n## 채널 ${n + 1}: ${acc}\n${guide.channels[acc]}`).join("\n")}

# 쓸 것
채널 1~5 순서대로 한 안씩 5안. 4~5문장 · 첫 문장 18자 안팎 · 가운데 문장은 「~는데/~니까/~더니/~길래」로 길게 · 끝말 섞기 · CTA는 마지막 문장에, 댓글 키워드는 작은따옴표로 감싼다(예: 댓글에 '바퀴' 남겨 주세요) · 목표 175자(158~193, 긴 틀만 예외) · 숫자는 아라비아 숫자 · 대본에 [ ] 빈칸 금지.
보여 주기 전에 스스로 점검: 이 사람이 이 제품을 소개하는 게 자연스러운가 · 원인→결과가 이어지나 · 레퍼 대본과 세 글자 조각 기준 절반 넘게 겹치면 고쳐 쓴다.

JSON 하나만:
{ "scripts": [ { "channel": "채널 계정", "formula": "T번호 틀 이름", "text": "대본 전문(문장 사이 공백 하나)" } ] }`;
  const raw = extractJson(await callProvider(scriptSettings(settings), system, user)) as { scripts?: Array<Record<string, unknown>> };
  const list = (raw.scripts ?? []).slice(0, 5);
  if (list.length < 3) throw new Error("대본을 다 받지 못했어요. 한 번 더 눌러 주세요.");
  return list.map((s, k) => {
    const channel = typeof s.channel === "string" && guide.channels[s.channel] ? s.channel : channels[k] ?? "";
    const text = String(s.text ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
    return {
      channel,
      formula: String(s.formula ?? "").slice(0, 60),
      text,
      estSec: Math.round((spokenChars(text) / charsPerSec(guide.channels[channel] ?? "")) * 10) / 10,
    };
  });
}

/** 키트 ④ 끝 · ⑪: 고른 대본의 후킹·핵심 소구점으로 섬네일 문구 10종(두 줄, 줄마다 8자 안팎). "1줄|2줄" 모양. */
export async function writeShopThumbTexts(project: Project, settings: Settings): Promise<string[]> {
  const shop = project.shop!;
  const guide = await loadGuide();
  const script = shop.scriptPick !== null ? shop.scripts[shop.scriptPick]?.text : "";
  const user = `쇼핑 릴스 섬네일(영상 첫 화면 큰 글자) 문구 10개를 써.
대본: ${script}
핵심 소구점: ${shop.ref.info.hero}
차별점: ${shop.ref.info.diff}
레퍼 화면 글자(참고만, 베끼지 말 것): ${shop.ref.screenText}

규칙:
${guide.thumbRules}
- 두 줄. 줄마다 공백 빼고 8자 안팎(최대 10자). 첫 줄은 궁금증·후킹, 둘째 줄은 소구점.
- 부호는 !·? 만. 가격·수치는 대본에 있는 것만.

JSON 하나만: { "thumbs": ["1줄|2줄", …10개] }`;
  const raw = extractJson(await callProvider(scriptSettings(settings), "너는 한국 쇼핑 릴스 섬네일 카피라이터야.", user)) as { thumbs?: unknown[] };
  const out = (raw.thumbs ?? [])
    .map((t) => String(t ?? "").replace(/\n/g, "|").trim())
    .filter((t) => t.includes("|") && t.split("|").every((l) => l.replace(/\s/g, "").length <= 11))
    .slice(0, 10);
  if (out.length < 3) throw new Error("섬네일 문구를 다 받지 못했어요. 한 번 더 눌러 주세요.");
  return out;
}

