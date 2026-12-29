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

/**
 * 채널 문서 7절 「이 채널만의 쓰는 법 5가지」의 굵은 제목만 뽑는다 (메이 12/29 「말투 유지는 채널분석에서 나온 중요한 건데」).
 * 긴 채널 문서 5개를 한꺼번에 주면 5안이 비슷해져서, 안마다 꼭 살릴 특징을 따로 짚어 준다.
 */
export function channelWays(doc: string): string[] {
  const a = doc.indexOf("## 7.");
  if (a < 0) return [];
  const b = doc.indexOf("\n## ", a + 5);
  const part = doc.slice(a, b < 0 ? undefined : b);
  return [...part.matchAll(/^\d+\.\s*\*\*(.+?)\*\*\s*[—:\-]*\s*(.*)$/gm)]
    .map((m) => `${m[1].trim()} — ${m[2].replace(/\([^)]*\d{3}[^)]*\)/g, "").trim().slice(0, 110)}`)
    .slice(0, 5);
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
${/남성/.test(speaker) ? "남성 화자: 채널 대본이 여성 말투여도 남자가 말하는 것처럼 바꾼다(「언니」「여자들」「엄마인 저」 같은 말 금지, 가족은 아내·아이로). 말하는 사람이 남편이니 「남편」이라는 낱말은 한 번도 쓰지 않는다 — 채널 대본에 「남편이 ~해 줬다」가 있으면 「제가 아내에게 ~해 줬다」로 바꾼다." : "여성 화자: 「~입니다」「~습니다」「~됩니다」 같은 딱딱한 말투는 한 문장도 쓰지 않는다. 채널 대본이 그렇게 끝나도 「~예요」「~이에요」「~더라고요」「~거든요」 같은 말하듯 부드러운 끝말로 바꾼다(메이 12/28)."}

# 채널 5개 — 채널 하나당 한 안, 그 채널 대본쓰는법의 문장 순서·후킹방법·잇는 말·끝말·CTA 모양대로
${channels.map((acc, n) => `\n## 채널 ${n + 1}: ${acc}\n${guide.channels[acc]}`).join("\n")}

# 안마다 꼭 살릴 채널 특징 (채널 분석 7절 「이 채널만의 쓰는 법」) — 안마다 2가지 이상을 문장에 실제로 쓴다
${channels.map((acc, n) => `${n + 1}안 (${acc}):\n${channelWays(guide.channels[acc] ?? "").map((w, i) => `  ${i + 1}) ${w}`).join("\n")}`).join("\n")}
5안이 같은 흐름(고민 → 써 봤더니 → 결과 → 비싼 것 없이도)으로 비슷해지면 안 된다. 첫 문장·문장 순서·끝말이 채널마다 달라야 한다.${
    shop.priceToday
      ? ""
      : "\n오늘 가격이 확인 안 됐으니 가격 특징은 금액 없이 쓴다: 「몇 만 원」「외식 한 끼 값」「커피 몇 잔 값」「치킨 값」 같은 금액·값 비유 금지, 「비싼 [장비] 없이도」처럼 비싼 것과 견주기만."
  }

# 쓸 것
채널 1~5 순서대로 한 안씩 5안. 4~5문장 · 첫 문장 18자 안팎 · 가운데 문장은 「~는데/~니까/~더니/~길래」로 길게 · 끝말 섞기 · CTA는 마지막 문장에, 댓글 키워드는 작은따옴표로 감싼다(예: 댓글에 '바퀴' 남겨 주세요) · 목표 175자(158~193, 긴 틀만 예외) · 숫자는 아라비아 숫자 · 대본에 [ ] 빈칸 금지.
보여 주기 전에 스스로 점검: 이 사람이 이 제품을 소개하는 게 자연스러운가 · 원인→결과가 이어지나 · 레퍼 대본과 세 글자 조각 기준 절반 넘게 겹치면 고쳐 쓴다.

JSON 하나만:
{ "scripts": [ { "channel": "채널 계정", "formula": "T번호 틀 이름", "ways": "이 안에 쓴 채널 특징 번호(예: 1,3)", "text": "대본 전문(문장 사이 공백 하나)" } ] }`;
  const ss = scriptSettings(settings);
  const raw = extractJson(await callProvider(ss, system, user)) as { scripts?: Array<Record<string, unknown>> };
  let list = (raw.scripts ?? []).slice(0, 5);
  if (list.length < 3) throw new Error("대본을 다 받지 못했어요. 한 번 더 눌러 주세요.");
  // 메이 12/29 「대본이 왜 테스트보다 이상하게 나오지?」→「제미나이로 나오게 해줘」: 웹은 제미나이가 쓴다(시험판은 Claude Code).
  // 제미나이 첫 답은 말이 안 이어지는 문장·5안 같은 순서 되풀이가 잦아서, 한 번 더 읽고 고쳐 쓰게 한다. 실패하면 첫 답 그대로.
  if (!(ss as { viaClaudeCode?: boolean }).viaClaudeCode) {
    const fixed = await reviewScripts(ss, shop, list, speaker, (acc) => channelWays(guide.channels[acc] ?? "")).catch((error: unknown) => {
      console.error("[shop] script review failed — first drafts kept", error);
      return null;
    });
    if (fixed && fixed.length === list.length) list = fixed;
  }
  // 메이 12/29 「2글자 넘으면 다시 쓰게 막아줘」: 댓글 키워드('…')가 3글자 이상인 안은 그 안만 다시 쓴다(한 번). 실패하면 그대로.
  const longAt = list.map((s, k) => (longKeyword(String(s.text ?? "")) ? k : -1)).filter((k) => k >= 0);
  if (longAt.length) {
    const fixed = await fixKeywords(ss, longAt.map((k) => String(list[k].text ?? ""))).catch((error: unknown) => {
      console.error("[shop] keyword fix failed", error);
      return null;
    });
    longAt.forEach((k, j) => {
      const t = fixed?.[j];
      if (t && !longKeyword(t)) list[k] = { ...list[k], text: t };
    });
  }
  const male = /남성/.test(speaker);
  return list.map((s, k) => {
    const channel = typeof s.channel === "string" && guide.channels[s.channel] ? s.channel : channels[k] ?? "";
    let text = String(s.text ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
    // 메이 12/29 「남성 했는데 남편이 해줬다 대본 나옴」: 말로 막아도 여성 채널 버릇이 남아서, 남성이면 남편 → 아내로 바꿔 둔다.
    if (male) text = maleFix(text);
    return {
      channel,
      formula: String(s.formula ?? "").slice(0, 60),
      text,
      estSec: Math.round((spokenChars(text) / charsPerSec(guide.channels[channel] ?? "")) * 10) / 10,
    };
  });
}

/** 마지막 작은따옴표 키워드가 2글자를 넘나 (이모지 하나는 통과). 키워드가 없으면 false. */
export function longKeyword(text: string): boolean {
  const all = [...text.matchAll(/['‘’]([^'‘’]{1,20})['‘’]/g)];
  const kw = all.at(-1)?.[1]?.trim();
  if (!kw) return false;
  return [...kw.replace(/\s/g, "")].length > 2;
}

/** 키워드만 2글자 안으로 바꿔 다시 쓰게 한다 — 나머지 문장은 그대로. */
export async function fixKeywords(settings: ReturnType<typeof scriptSettings>, texts: string[]): Promise<string[]> {
  const user = `아래 쇼핑 릴스 대본마다 마지막 문장의 댓글 키워드(작은따옴표 안 낱말)가 2글자를 넘는다. 키워드만 이 제품에 어울리는 2글자 이하 낱말로 바꾸고(예: '큐브', '커피', '바퀴'), 나머지 글자는 한 글자도 바꾸지 않는다. 키워드는 작은따옴표로 감싼 채 둔다.
${texts.map((t, i) => `${i + 1}. ${t}`).join("\n")}

JSON 하나만: { "scripts": ["고친 대본 1", "고친 대본 2"] }`;
  const raw = extractJson(await callProvider(settings, "너는 대본의 댓글 키워드만 고치는 편집자야.", user)) as { scripts?: unknown[] };
  return (raw.scripts ?? []).map((t) => String(t ?? "").replace(/\s+/g, " ").trim());
}

/** 남성 화자 대본에 남은 여성 화자 낱말을 바꾼다 (말하는 사람이 남편). */
export function maleFix(text: string): string {
  // 받침 있는 「남편」 → 받침 없는 「아내」: 뒤 조사도 같이 바꾼다
  return text
    .replace(/남편분/g, "남편")
    .replace(/남편이에요/g, "아내예요")
    .replace(/남편이랑/g, "아내랑")
    .replace(/남편이(?![가-힣])/g, "아내가")
    .replace(/남편이(?=[^가-힣]|$)/g, "아내가")
    .replace(/남편을/g, "아내를")
    .replace(/남편과/g, "아내와")
    .replace(/남편으로/g, "아내로")
    .replace(/남편은/g, "아내는")
    .replace(/남편/g, "아내");
}

/** 제미나이 대본 5안 고쳐 쓰기 (메이 12/29). 채널·틀은 그대로, 문장만 자연스럽게. */
async function reviewScripts(settings: ReturnType<typeof scriptSettings>, shop: Shop, drafts: Array<Record<string, unknown>>, speaker: string, waysOf: (acc: string) => string[]) {
  const system = "너는 한국 인스타 쇼핑 릴스 대본을 고치는 편집자야. 각 안의 채널 말투(해설자·나·친구·가족 이야기)는 살린 채, 사람이 실제로 하는 자연스러운 한국어로 고친다.";
  const user = `아래 대본 5안을 하나씩 소리 내어 읽는다고 생각하고 고쳐 써.

# 레퍼 나레이션 (소구점 순서 참고용, 문장은 베끼지 말 것)
${shop.ref.transcript}

# 고칠 것
1. 첫 문장만 듣고도 "무슨 물건 얘기인지·왜 궁금한지"가 바로 알아들리게. 물건을 비유로 부를 때(예: "팩트")는 비유라는 게 드러나게 쓰고, 비유를 물건 이름처럼 쓰지 않는다("팩트 하나 친구한테 줬더니" ✗).
2. 앞 문장과 뒷 문장이 원인→결과로 이어지게. 갑자기 다른 얘기로 튀거나 앞뒤가 안 맞는 문장(예: "가방 무거운 걱정 덜었어요" 다음에 "헛수고했거든요")은 고친다.
3. 실제로 할 법한 행동·말만. 어색한 낱말·직역 같은 말("당겨주기만 하면", "싹 마실 수 있더라고요", "주목!")은 사람이 실제로 하는 말로 바꾼다.
4. 5안이 같은 소구점을 같은 순서·같은 표현으로 되풀이하지 않게. 레퍼의 비유 표현(예: "화장품 팩트처럼")은 5안 중 2안까지만, 나머지는 다른 말로.
5. 소구점·숫자·사실은 원래 대본에 있던 것만. 새 사실을 지어내지 않는다.${shop.priceToday ? "" : " 오늘 가격이 확인 안 됐으니 「몇 만 원」「○○ 한 끼 값」「커피 몇 잔 값」 같은 금액·값 비유는 지운다."}
6. 각 안의 채널·틀(formula)·문장 수·길이(±15자)·끝말 모양·마지막 문장의 댓글 요청과 작은따옴표 키워드(2글자 이하)는 그대로 둔다. ${
    /남성/.test(speaker)
      ? "남성 화자: 각 안은 그 채널 말투 그대로 둔다 — 해설자 말투(「~입니다」「~해 버립니다」「~겠네요」)는 해설자 그대로, 여성 말투(~예요·~더라고요)로 바꾸지 않는다. 「언니」「여자들」「엄마인 저」 같은 말 금지, 가족은 아내·아이로. 「남편」이라는 낱말은 쓰지 않는다(말하는 사람이 남편)."
      : "여성 화자 말투(~예요·~더라고요·~거든요) 유지, \"~습니다\" 금지."
  }
7. 각 안은 그 채널만의 특징(아래 안마다 적힌 것)을 살린 문장을 지우거나 다른 안처럼 평범하게 바꾸지 않는다. 5안이 서로 비슷해지게 고치지 않는다.
8. 이미 자연스러운 문장은 건드리지 않는다.

# 대본 5안
${drafts.map((d, i) => `${i + 1}. [${String(d.channel ?? "")} · ${String(d.formula ?? "")}] ${String(d.text ?? "")}\n   (이 채널 특징: ${waysOf(String(d.channel ?? "")).map((w) => w.split(" — ")[0]).join(" / ")})`).join("\n")}

JSON 하나만, 순서 그대로:
{ "scripts": [ { "channel": "채널 계정", "formula": "틀 이름", "text": "고친 대본 전문" } ] }`;
  const raw = extractJson(await callProvider(settings, system, user)) as { scripts?: Array<Record<string, unknown>> };
  const out = (raw.scripts ?? []).slice(0, drafts.length);
  return out.every((s) => typeof s.text === "string" && s.text.trim().length > 40)
    ? out.map((s, k) => ({ ...drafts[k], text: s.text }))
    : null;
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

