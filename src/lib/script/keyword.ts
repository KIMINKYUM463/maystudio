/**
 * 댓글 키워드: each reel gets its own word (2 letters or fewer) from its core selling point, so comments tell
 * which reel they came from (메이 2026-12-10: 「다 숙소로 통일하면 이상하잖아」). First sentence first, then the whole script.
 */
const KEYWORDS: Array<[RegExp, string]> = [
  [/노천탕|온천|탕\b|히노키/, "온천"],
  [/료칸/, "료칸"],
  [/한옥/, "한옥"],
  [/스파|찜질|사우나/, "스파"],
  [/수영장|인피니티|풀빌라|온수풀|물놀이/, "수영"],
  [/바다|오션|해변|파도|바닷가/, "바다"],
  [/카라반|캠핑|글램핑|텐트/, "캠핑"],
  [/낚시/, "낚시"],
  [/별\s|별을|별이|별 보|은하수|우주/, "별"],
  [/눈 덮|설경|눈 내리|눈 오는/, "설경"],
  [/숲|산속|계곡/, "숲"],
  [/바비큐|그릴|고기/, "고기"],
  [/키즈|아이들|아이랑|놀이/, "키즈"],
  [/조식|뷔페/, "조식"],
];

/** Words that mean "nobody picked one": the old app default. */
export const AUTO_KEYWORDS = new Set(["", "숙소"]);

export function pickKeyword(script: string): string {
  const first = script.split(/(?<=[.!?요])\s/)[0] ?? "";
  for (const text of [first, script]) {
    for (const [re, word] of KEYWORDS) if (re.test(text)) return word;
  }
  // No clear selling point word: no keyword, the caption asks for any comment (메이 12/10 「없으면, 아무 댓글 달아주세요」).
  return "";
}
