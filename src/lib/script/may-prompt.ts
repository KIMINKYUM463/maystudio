import type { HookAngle, Project } from "../types";
import { MAY_HOOK_STYLES } from "./may-prompt-data";
import { SCRIPT_FRAME_INFO } from "./script-frames";

/** One line of a sample script: screen time, beat role, the line, and why it works. */
export type ScriptBeat = { time: string; role: string; line: string; why: string };

export { MAY_HOOK_STYLES, MAY_SYSTEM_PROMPT } from "./may-prompt-data";

/** Longest script allowed, counted without spaces and punctuation (~25s read aloud). */
export const MAY_MAX_CHARS = 125;

export const MAY_POLISH_PROMPT =
  "이 대본을 소리 내어 읽는다고 생각하고, 어색하거나 끊기는 곳을 친구에게 말하듯 고쳐줘. 「쉬실 거예요」처럼 듣는 사람을 높이는 「-시-」 말투가 있으면 「쉬기 딱 좋아요」처럼 친구 말투로 바꿔. 사실·숫자와 말투(경험담인지 추천인지)는 바꾸지 마. 고친 대본만 출력해. 문장 끝마다 마침표는 그대로 둬.";
/** 메이 12/26 「왜 말이 안 이어지고 다 요요요요요로 끝나」: 문장마다 「~요.」로 끊긴 대본을 한 호흡으로 잇는다. */
export const MAY_CONNECT_PROMPT =
  "이 대본은 문장마다 「~요.」로 끊겨서 딱딱하게 들린다. 첫 문장(훅)은 그대로 두고, 둘째 문장부터 끝까지를 「~는데 / ~하니까 / ~거든요 / ~고 / ~서 / ~더라고요」로 이어서 친구한테 말하듯 2~3문장으로 고쳐(예: 「카누 타고 정글 물길을 지나는데, 카피바라가 코앞까지 와서 눈도 맞추고요, 상어 지나가는 수조 위에서 쉬다 보면 반나절이 금방 가거든요.」). 「~요.」로 끝나는 짧은 문장을 연달아 쓰지 마. 가격은 체험과 한 문장에 억지로 묶지 말고(「3만 원대라 거북이 간식 주며 놀기 부담 없거든요」 금지) 끝 문장에서 「두 명 입장권이 3만 원대라 부담 없으니까」처럼 따로 말해. 장소를 부르는 이름(실내 동물원·숙소 등)은 원래 대본 그대로 두고 「코스」로 바꾸지 마. 사실·숫자·소구점과 그 순서는 바꾸지 말고 새 내용을 넣지 마. 고친 대본만 출력해.";

/** Sentences that each end in 「요」 (「좋아요. 있어요. 최고예요.」); 4 or more reads as a list, not one breath. */
export function choppySentences(script: string): number {
  return (script.match(/요[.?!]/g) ?? []).length + (/요\s*$/.test(script) ? 1 : 0);
}

/** 메이 12/26: 쿠팡(숙소 정보 칸)에 없는 「무료」를 대본에서 뺀다. */
export const MAY_NO_FREE_PROMPT =
  "이 대본에서 「무료·공짜·돈 안 내고·포함」처럼 돈이 안 든다는 말만 빼고, 그 체험은 자연스럽게 남겨(「거북이 간식도 무료」 → 「거북이한테 간식도 줄 수 있고」). 가격 숫자와 다른 사실·말투는 바꾸지 마. 고친 대본만 출력해.";
export const MAY_SHORTEN_PROMPT = `${MAY_MAX_CHARS}자 이내로 줄여줘(공백·부호 빼고). 사실·숫자는 바꾸지 마. 줄인 대본만 출력해.`;

const SEASON_NAMES: Record<number, string> = {
  1: "겨울",
  2: "늦겨울",
  3: "초봄",
  4: "봄",
  5: "늦봄",
  6: "초여름",
  7: "여름",
  8: "늦여름",
  9: "초가을",
  10: "가을",
  11: "늦가을",
  // 메이 12/22: 12월 말에 「초겨울」은 어색 → 겨울
  12: "겨울",
};

/** "늦가을(11월)": the day the script is written (3~5 spring, 6~8 summer, 9~11 autumn, 12~2 winter). */
export function seasonLine(now = new Date()): string {
  const month = now.getMonth() + 1;
  return `${SEASON_NAMES[month]}(${month}월)`;
}

/** Characters that count toward the 110~125 limit: no spaces, no punctuation. */
export function scriptChars(text: string): number {
  return text.replace(/[\s\p{P}\p{S}]/gu, "").length;
}

/** The user message from her spec: chosen style block, today's season, every stay field, visited flag. */
export function buildMayUserPrompt(
  project: Pick<Project, "hookAngle" | "product"> & Partial<Pick<Project, "assets" | "style">>,
  now = new Date(),
): string {
  const p = project.product;
  const ref = (p.refScript ?? "").trim();
  const photoNames = [...new Set((project.assets ?? []).map((a) => a.label).filter((l) => l && !/^(전경|부대시설|객실|기본|사진|후기 사진)$/.test(l)))];
  const refBlock = ref
    ? [
        "[레퍼런스 대본] 이 숙소로 다른 채널에서 조회수가 가장 높았던 릴스의 받아쓰기다(자동 받아쓰기라 오타가 있을 수 있다).",
        ref.slice(0, 1500),
        "레퍼런스 규칙:",
        (project.style?.scriptFrame ?? "auto") === "auto"
          ? "- 레퍼런스 첫 문장이 무엇으로 붙잡았는지(대조·가격·인원·남의 반응 등)를 그대로 따라 첫 문장을 쓴다."
          : "- 첫 문장은 위 [대본 유형]대로 쓰고, 핵심 소구점은 레퍼런스가 맨 앞에 둔 것을 쓴다.",
        "- 레퍼런스가 말한 소구점을 같은 순서로 쓴다. 숙소 정보 칸과 겹치는 소구점이 가장 중요하다.",
        "- 문장은 새로 쓴다. 레퍼런스와 15음절 이상 같은 문장 금지(시설 묘사 구절은 겹쳐도 된다).",
        "- 가격(○만 원·1박·인당)은 숙소 정보 칸(판매가·정가)에 있을 때만 쓴다. 판매가 칸이 비어 있으면 레퍼런스의 가격은 「가성비」처럼 숫자 없이 바꾼다.",
        // 메이 12/12 소노캄 경주: 「1700억을 들여」가 숫자 규칙에 걸려 빠지고 커버에만 남았다. 들인 돈·규모·최초는 권위 훅의 핵심.
        "- 가격이 아닌 숫자(「1700억을 들여」 같은 들인 돈, 「국내 최대·최초·○○평」 같은 규모)는 레퍼런스가 첫 문장에 썼으면 반드시 우리 첫 문장에도 넣는다(예: 「1700억 들인 스파 리조트예요」). 숫자는 레퍼런스와 똑같이(바꾸거나 부풀리지 않는다). 이 숫자는 확인된 사실로 본다 — 규칙 8 「숙소 정보에 없는 숫자는 쓰지 않는다」보다 이 줄이 우선이다.",
        "- 레퍼런스의 지명·상호명은 쓰지 않는다.",
        // 메이 12/22 서해금빛열차: 「코레일 다니는 친구가 … 소문났다고」에서 친구가 빠져 「소문났거든요」만 남았다.
        "- 레퍼런스가 「○○ 다니는 친구가·지인이·직원이 말하길」처럼 남의 말로 소문·추천을 전했으면 그 사람을 빼지 않고 같은 문장에 쓴다. 누가 말했는지 빠진 「소문났거든요」 같은 문장은 쓰지 않는다.",
        // 같은 편에서 족욕(족욕 카페 칸)이 「따끈한 방에서 족욕」으로 합쳐졌다.
        "- 시설은 레퍼런스·숙소 정보에 나온 그 장소에서만 쓴다(족욕 카페 칸의 족욕을 「방에서 족욕」으로, 공용 스파를 「객실 스파」로 합치지 않는다). 두 시설을 한 문장에 쓰면 「온돌 칸에서 쉬다가 족욕 칸에서 발 담그고」처럼 장소를 나눠 말한다.",
        // 메이 12/12 인스케이프 양양: 숙소 정보 칸이 비어 있으면 레퍼런스 소구점(최고층·스위트·인피니티풀)이 전부 빠지고
        // 「침실 두 개 바다 뷰」만 남았다. 레퍼런스 소구점이 이 숙소의 핵심이니 쓰고, 과장되기 쉬운 것만 막는다.
        "- 레퍼런스가 말한 시설·전망·규모(최고층·인피니티풀·스위트 객실·개별 스파 등)는 숙소 정보 칸에 없어도 이 숙소의 핵심 소구점이니 쓴다(규칙 8보다 우선). 이걸 빼고 사진 이름만으로 대본을 채우지 않는다.",
        "- 단 「반값·특가·할인·○% 할인」과 가격 숫자는 숙소 정보 칸(판매가·정가·특징)에 있을 때만 쓴다(때가 지나면 틀린 말이 된다).",
        // 메이 12/26 주렁주렁: 레퍼런스의 「거북이 간식 무료」가 그대로 들어갔다(쿠팡엔 없음). 돈 얘기는 쿠팡(숙소 정보 칸)에 있는 것만.
        "- 가격은 체험과 한 문장에 억지로 묶지 않는다(「3만 원대라 거북이 간식 주며 놀기 부담 없거든요」 금지). 레퍼런스처럼 「두 사람 입장권이 3만 원대라」로 따로 말한다.",
        "- 「무료·공짜·포함·돈 안 내고·서비스로」 같은 돈 얘기도 숙소 정보 칸(특징·리뷰 메모·판매가)에 그대로 있을 때만 쓴다. 레퍼런스가 무료라고 했어도 숙소 정보 칸에 없으면 「무료」는 빼고 그 체험만 말한다(「거북이 간식도 줄 수 있어요」). 시설·동물·체험 자체는 레퍼런스에 나오면 써도 된다.",
        "- 「방마다·객실마다·모든 객실·전 객실」은 숙소 정보 칸에 그대로 있을 때만. 없으면 「스위트 객실엔」「큰 객실엔」처럼 범위를 붙인다(레퍼런스가 과장한 경우가 많다).",
        "",
      ]
    : [];
  // 훅 스타일 15개 공식은 쓰지 않는다(메이 2026-12-10 「그 구조만」): 레퍼런스가 있으면 레퍼런스, 없으면 핵심 소구점으로 연다.
  const frameKey = project.style?.scriptFrame ?? "auto";
  const frame = SCRIPT_FRAME_INFO[frameKey];
  // 가격은 가격형·기록형을 골랐거나 레퍼런스가 가격을 말했을 때만 넘긴다. 레퍼런스가 안 한 가격 얘기를 대본이 지어내지 않게 (메이 12/10).
  const usePrice = frameKey === "A" || frameKey === "G" || (!ref && frameKey === "auto") || /\d\s*(만\s*)?원|가격|가성비|반값|저렴/.test(ref);
  // 가격형을 골랐는데 비싼 숙소라 시스템 규칙(「싸게 느껴질 때만」)에 막혀 가격이 아예 빠졌다 (메이 2026-12-11 인스케이프 양양).
  // Price frames always open with the lowest confirmed room price, rounded to 「○만 원대」.
  const priceFrame = frameKey === "A" || frameKey === "G";
  const lowest = priceFrame ? lowestPrice(p.priceText, p.notes) : 0;
  const tour = isTourProduct(p);
  const priceLine = lowest ? `${tour ? "" : "1박 "}${Math.floor(lowest / 10000)}만 원대` : "";
  const styleBlock: string[] = [
    `[대본 유형] ${frame.label}`,
    `쓰는 법: ${frame.rule}`,
    `예시(구조만 참고, 단어는 새로): ${frame.example}`,
    ...(priceLine
      ? [
          `[가격형 필수] 이 유형을 골랐으니 첫 문장에 반드시 「${priceLine}」를 넣는다. 싸지 않아도 넣는다(시스템의 「싸게 느껴질 때만」 규칙보다 이게 우선).`,
          "비싼 편이면 「이 값에 이걸」로 — 그 값에 받는 가장 센 혜택(레퍼런스가 맨 앞에 둔 소구점, 확인된 것만)을 같은 문장에 붙인다. 할인·반값·특가는 판매가 칸에 없으면 쓰지 않는다.",
        ]
      : []),
    "",
  ];
  return [
    ...(tour
      ? [
          // 메이 12/22 2차: 규칙을 넣었는데도 「온돌 마루가 깔린 기차 숙소예요」 → 맨 앞에 두고 「숙소」라는 말 자체를 막는다.
          "[가장 먼저 지킬 것] 이건 숙소가 아니라 기차·투어 여행 상품이다. 대본에 「숙소」라는 말을 한 번도 쓰지 않는다(「기차 숙소」 금지 → 「기차」, 「여행」, 「코스」). 아래 글에 「숙소」라고 적혀 있어도 이 상품을 말하는 것이다.",
          "",
        ]
      : []),
    ...refBlock,
    ...styleBlock,
    ...(photoNames.length ? [`[사진에 보이는 것] ${photoNames.join(", ")}`, ""] : []),
    ...(tour
      ? [
          // 메이 12/22 서해금빛열차: 쿠팡은 가이드 동행 당일 코스, 레퍼런스는 「1박 2일」, 판매가 칸은 「1박 71,000원~」이었다.
          "[여행 상품] 이건 숙소가 아니라 여행 상품(기차·투어 코스)이다. 「1박·숙소·객실」 대신 「여행·코스」로 말한다. 당일인지 1박인지는 레퍼런스와 리뷰 메모가 같을 때만 말하고, 다르면 일정을 말하지 않는다. 가이드는 같이 다니며 안내해 주는 사람으로 쓴다(「가이드님이 데리고 다녀 줘서」).",
          "",
        ]
      : []),
    "[숙소 정보]",
    `오늘 계절: ${seasonLine(now)}`,
    `지역: ${p.region}`,
    `숙소 유형: ${tour ? (p.category === "ticket" ? `입장권 상품(숙소 아님, 묵지 않고 놀다 오는 곳. 레퍼런스·상품명이 부른 대로 「실내 동물원」처럼 부르고 「코스·여행 상품·숙소」라고 부르지 않는다)${p.stayType ? ` · ${p.stayType}` : ""}` : "기차·투어 여행 상품(숙소 아님)") : p.stayType}`,
    `추천 대상: ${p.target}`,
    `거리: ${p.access}`,
    `여행 상황: ${p.occasion}`,
    `판매가: ${priceLine ? `${priceLine} (${tour ? "가장 싼 상품" : "가장 싼 객실"} 기준)` : usePrice ? (tour ? p.priceText.replace(/^1박\s*/, "") : p.priceText).replace(/\s*·\s*\d+인이면 1인 [^·]+/g, "") : ""}`,
    `정가: ${usePrice ? p.originalPriceText : ""}`,
    // 평점은 대본에 넘기지 않는다 (메이 2026-12-11 「평점 5점 만점일 만큼 포근하니까」 — 억지로 끼워 넣어 어색해짐). 캡션에서만 쓴다.
    `특징: ${p.features.join(", ")}`,
    `리뷰 메모: ${p.notes.slice(0, 1500).replace(/\s*\n\s*/g, " ")}`,
    `직접 다녀온 숙소: ${p.visited ? "예" : "아니오"}`,
    "",
    // 메이 12/12 「호수 뷰 객실에서 푹 쉬실 거예요」 — 직원이 손님에게 하는 말투. 친구한테 말하듯이.
    "[말투] 친구한테 말하듯 편한 존댓말만 쓴다. 듣는 사람을 높이는 「-시-」(쉬실 거예요·즐기실 수 있어요·가보실래요·하시면)는 쓰지 않는다 → 「푹 쉬기 딱 좋아요」「즐길 수 있어요」「가 보세요」. 「이용할 수 있어요·이용 가능」 같은 안내문 말 대신 「○○에서 ~하면 돼요」처럼 한 일로 말한다.",
    "",
    "대본 1편만 출력해. 설명·따옴표 없이 대본 문장만. 문장이 끝날 때마다 마침표(.)나 물음표를 꼭 찍어(장면을 문장 단위로 나눠요).",
  ].join("\n");
}

/** Model replies sometimes wrap the script in quotes, fences or a label; keep the spoken text only. */
export function cleanScript(raw: string): string {
  return raw
    .replace(/```[a-z]*|```/g, "")
    .replace(/^\s*(대본|수정된 대본|고친 대본|줄인 대본)\s*[:：]\s*/u, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/^["“'「]+|["”'」]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.?!])\s+/)
    .flatMap(splitUnpunctuated)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The AI sometimes leaves out every period, so the whole script became ONE scene (메이 12/12 「대본이 하나 통으로
 * 나오는 경우가 자꾸 있어」). A long piece without an end mark is cut after spoken endings: ~요 (not 필요·중요·수요),
 * ~죠, ~습니다.
 */
function splitUnpunctuated(piece: string): string[] {
  if (piece.length < 40) return [piece];
  return piece.split(/(?<=(?:[^필중수]요|죠|니다))\s+/);
}

/** Splits one sentence at a spoken joint (~는데, ~니까, ~거든요, ~고, comma) closest to its middle. */
function splitAtJoint(sentence: string): [string, string] | null {
  const joints = [...sentence.matchAll(/(?:는데|니까|거든요|어서|아서|고)(?:,)?\s|,\s/g)];
  if (joints.length === 0) return null;
  const middle = sentence.length / 2;
  const best = joints.reduce((a, b) => (Math.abs(a.index! + a[0].length - middle) < Math.abs(b.index! + b[0].length - middle) ? a : b));
  const at = best.index! + best[0].length;
  const left = sentence.slice(0, at).trim();
  const right = sentence.slice(at).trim();
  return left && right ? [left, right] : null;
}

/**
 * Lays the one-paragraph script over the scene list: the hook sentence on the first scene, the closing
 * sentence on the last, the rest spread in order. Short scripts split sentences at their joints; scenes
 * still left without a line are dropped so no template line survives next to the AI script.
 */
export function distributeScript(script: string, sceneIds: string[]): { lines: Record<string, string>; drop: string[] } {
  const sentences = splitSentences(script);
  if (sentences.length === 0 || sceneIds.length === 0) return { lines: {}, drop: [] };
  if (sceneIds.length === 1) return { lines: { [sceneIds[0]]: sentences.join(" ") }, drop: [] };
  const [hook, ...rest] = sentences;
  const slots = sceneIds.length - 1;
  const pieces = rest.length ? [...rest] : [];
  // Too many sentences: merge the shortest neighbouring pair, keeping the closing sentence on its own.
  if (slots === 1 && pieces.length > 1) pieces.splice(0, pieces.length, pieces.join(" "));
  while (pieces.length > slots) {
    let best = 0;
    for (let i = 1; i < pieces.length - 2; i += 1) {
      if (pieces[i].length + pieces[i + 1].length < pieces[best].length + pieces[best + 1].length) best = i;
    }
    pieces.splice(best, 2, `${pieces[best]} ${pieces[best + 1]}`);
  }
  // Too few: split the longest piece at a spoken joint while that is possible.
  while (pieces.length < slots) {
    const longest = pieces.reduce((iMax, p, i) => (p.length > pieces[iMax].length ? i : iMax), 0);
    const split = pieces.length ? splitAtJoint(pieces[longest]) : null;
    if (!split) break;
    pieces.splice(longest, 1, ...split);
  }
  const lines: Record<string, string> = { [sceneIds[0]]: hook };
  // The last piece always lands on the last scene (the closing); middle scenes take the rest in order.
  const middleIds = sceneIds.slice(1, -1);
  const middlePieces = pieces.slice(0, -1);
  middlePieces.forEach((piece, i) => (lines[middleIds[i]] = piece));
  if (pieces.length) lines[sceneIds[sceneIds.length - 1]] = pieces[pieces.length - 1];
  const drop = sceneIds.filter((id) => !(id in lines));
  return { lines, drop };
}

/** Hook-style dialog beats from her example script, on her fixed timeline for every style. */
export function mayBeats(angle: HookAngle): ScriptBeat[] {
  const s = MAY_HOOK_STYLES[angle];
  // Same splitter as the real script, so a two-sentence example (반전형) still shows four beats.
  const { lines } = distributeScript(s.example, ["hook", "benefit", "points", "closing"]);
  const beats: ScriptBeat[] = [
    { time: "0~2초", role: "훅", line: lines.hook ?? "", why: s.hook },
    { time: "2~11초", role: "혜택", line: lines.benefit ?? "", why: s.body },
    { time: "11~20초", role: "소구점", line: lines.points ?? "", why: "이 숙소만의 소구점을 그곳에서 하는 일로 이어서 말해요." },
    { time: "20~25초", role: "마무리", line: lines.closing ?? "", why: s.end },
  ];
  return beats.filter((beat) => beat.line);
}

/** The cheapest room price we know: the 판매가 field and every room price in the notes ("…, 227,700원)"). */
export function lowestPrice(priceText: string, notes: string): number {
  const nums = [...`${priceText} ${notes}`.matchAll(/(\d{1,3}(?:,\d{3})+|\d{5,7})\s*원/g)]
    .map((m) => Number(m[1].replace(/,/g, "")))
    .filter((n) => n >= 10000 && n <= 5_000_000);
  return nums.length ? Math.min(...nums) : 0;
}

/** Train rides, guided tours and other non-stay products (메이 12/22 서해금빛열차): no 「1박」, no room talk. */
export function isTourProduct(p: Pick<Project["product"], "name" | "category" | "notes">): boolean {
  // 메이 12/26 주렁주렁(쿠팡 입장권): 「1박 3만 원」처럼 숙소 말투가 됐다 → 입장권·투어도 숙소가 아닌 상품으로 본다
  if (p.category === "package" || p.category === "ticket" || p.category === "tour") return true;
  return /기차\s*여행|열차|투어|당일\s*치기|당일\s*여행|버스\s*여행|여행\s*상품|코스\s*여행/.test(`${p.name} ${p.notes.slice(0, 600)}`);
}

const TOUR_JOSA: [RegExp, string][] = [
  [/여행예요/g, "여행이에요"],
  [/여행였/g, "여행이었"],
  [/여행가(?=\s|[.,!?]|$)/g, "여행이"],
  [/여행는/g, "여행은"],
  [/여행를/g, "여행을"],
  [/여행로/g, "여행으로"],
  [/여행라(?=서|고|\s)/g, "여행이라"],
  [/여행지만/g, "여행이지만"],
];

/** Last guard for tour products: 「기차 숙소예요」 → 「기차예요」, other 「숙소」 → 「여행」 with the josa fixed. */
export function fixTourWords(script: string): string {
  let out = script.replace(/(기차|열차|투어|코스)\s*숙소/g, "$1");
  out = out.replace(/숙소/g, "여행");
  out = out.replace(/여행\s*여행/g, "여행");
  for (const [re, to] of TOUR_JOSA) out = out.replace(re, to);
  return out;
}
