import { z } from "zod";
import { creditLine, randomBullet, splitSentences, withoutPlaceTags } from "../script/copy";
import type { Project, Scene, Settings } from "../types";
import { callProvider, extractJson, hasLlm } from "./llm";

/**
 * 릴스 캡션, 우리 방식 (메이 12/10, 여행계정테스트 caption_final 형식):
 * 이모지+훅 (이모지는 내용에 맞게 아무거나, 메이 12/28 「💙 훅 빼 · 이모티콘 아무거나」) / 두 문장 요약 / ✔ 3줄 / 마무리 두 줄 / 📌·⚠️·❤️ 고정 3줄 / (사진 출처) / 해시태그.
 */
const SYSTEM = `너는 숙소 릴스 인스타 캡션 작가다. 아래 JSON 하나만 출력한다.
{"hook":"…","summary":"…","checks":["…","…","…"],"closing":["…","…"],"paid":"…","hashtags":["…"],"ytTitle":"…"}
- hook: 첫 줄. 이모지는 자유(어울리면 넣고 아니면 안 넣어도 됨, 💙로 고정하지 않음). 대본 훅을 그대로 쓰지 말고 같은 소구점을 한 줄로(25자 안팎). 「직접 다녀온 숙소: 예」일 때만 「~다녀왔어요」 가능.
- summary: 두 문장. 이 숙소가 어떤 곳인지 + 그래서 좋은 점. 친구에게 말하듯 「~예요」. 「직접 다녀온 숙소: 아니오」면 「~더라고요」「다녀왔어요」 같은 경험담 말투를 쓰지 않는다.
- checks: 확인된 혜택 3개, 줄마다 짧게(15~25자). 시설 이름만 말고 「무엇이 있어서 무엇을 한다」로. 숫자 있으면 넣기.
- closing: 두 줄. 계절이나 대상에 맞춘 행동 유도(예: 「올겨울 부모님 모시고 갈 곳 찾고 있다면」 / 「지금 저장해 두고 날짜부터 잡아 보세요.」).
- paid: 숙소 정보에 (유료)인 것이 있고 checks·summary에서 언급했으면 「※ ○○는 별도 요금이에요.」, 아니면 "".
- hashtags: 정확히 7개, 공백 없는 한국어, 우리 방식 순서:
  ① 계절+대상+여행(#겨울가족여행) ② 핵심 시설(#노천탕) ③ 대상+숙소(#가족모임숙소) ④ 둘째 시설·체험(#온천여행) ⑤ 셋째 시설(#사우나) ⑥ 도 단위 권역+여행(#경북여행, #강원도여행) ⑦ 계절+숙소 유형(#겨울리조트).
  예: #겨울가족여행 #눈썰매장 #가족모임숙소 #인피니티풀 #키즈카페 #강원도여행 #겨울리조트. 시·군·관광지 이름과 숙소 이름은 넣지 않는다(도 단위만).
- 유료·무료 구분: 숙소 정보에서 「(유료)」가 붙은 것은 요금·가격을 쓰지 않는다(「조식도 먹을 수 있어요」처럼만, 포함·무료처럼도 쓰지 않는다). 「무료」「포함」으로 확인된 것은 혜택이니 checks에 꼭 넣고 「무료로」「숙박에 포함」을 분명히 쓴다.
- ytTitle: 유튜브 쇼츠 검색에 걸리는 제목 한 줄(25~40자). 썸네일 문구·hook을 그대로 쓰지 말고, 사람들이 검색할 낱말(숙소 유형·대상·핵심 시설, 예: 겨울 가족여행 노천탕 숙소)을 앞쪽에 넣어 무엇인지 + 좋은 점을 말한다. 이모지·해시태그·따옴표 없음. 지명·숙소 이름 금지.
- 숙소 정보에 없는 사실·숫자 금지. 지명·숙소 이름 금지. 「댓글」「DM」 문구는 쓰지 않는다(따로 붙인다).`;

const answer = z.object({
  hook: z.string().min(2).max(80),
  summary: z.string().min(4).max(400),
  checks: z.array(z.string().min(2).max(60)).min(2).max(4),
  closing: z.array(z.string().min(2).max(60)).min(1).max(3),
  paid: z.string().max(80).optional().default(""),
  hashtags: z.array(z.string().max(30)).max(12).default([]),
  ytTitle: z.string().max(100).optional().default(""),
});

/** Fixed lines under the checks (메이 12/10: 「이건 같이 넣어줘」). The profile-link line needs a link number. */
export function commentLines(linkNumber?: number, what = "숙소"): string[] {
  return [
    `📌 ${what} 정보가 궁금하신 분들은 아무 댓글이나 남겨주세요☺️`,
    "⚠️팔로우를 하셔야 DM 오류가 없더라구요 😂",
    ...(linkNumber ? [`❤️ 프로필링크 ${linkNumber}번에서도 확인할 수 있어요!`] : []),
  ];
}

export async function writeCaption(project: Project, scenes: Scene[], settings: Settings): Promise<{ caption: string; hashtags: string[]; ytTitle: string } | null> {
  if (!hasLlm(settings)) return null;
  const p = project.product;
  const user = [
    `[대본]\n${scenes.map((s) => s.narration || s.caption).join(" ")}`,
    `[숙소 정보]\n특징: ${p.features.join(", ")}\n판매가: ${p.priceText}\n메모: ${p.notes.slice(0, 800).replace(/\s*\n\s*/g, " ")}`,
    `직접 다녀온 숙소: ${p.visited ? "예" : "아니오"}`,
  ].join("\n\n");
  // Paid things must not read as included, and vague words are out; retry up to 3 times.
  const paid = p.features.filter((f) => /\(유료\)/.test(f)).map((f) => f.replace(/\(유료\)/, "").trim()).filter(Boolean);
  let a: z.infer<typeof answer> | null = null;
  for (let attempt = 0; attempt < 3 && !a; attempt++) {
    const candidate = answer.parse(extractJson(await callProvider(settings, SYSTEM, user, true)));
    const body = [candidate.hook, candidate.summary, ...candidate.checks, ...candidate.closing].join(" ");
    const sellsPaid = paid.some(
      (w) => new RegExp(`${w}[^.]{0,8}(까지|포함|무료|챙겨|제공)`).test(body) || new RegExp(`[\\d,]+\\s*원[^.]{0,12}${w}|${w}[^.]{0,12}[\\d,]+\\s*원`).test(body),
    );
    if (!sellsPaid && !/힐링|감성|느낌|완벽/.test(body)) a = candidate;
    else if (attempt === 2) a = candidate;
  }
  if (!a) return null;
  // The model keeps slipping in 「힐링」 etc.; drop those words rather than ship them.
  const tidy = (t: string) =>
    t
      .replace(/힐링\s*하/g, "쉬")
      .replace(/힐링/g, "휴식")
      .replace(/\s*감성\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  a = { ...a, hook: tidy(a.hook), summary: tidy(a.summary), checks: a.checks.map(tidy), closing: a.closing.map(tidy) };
  const tags = withoutPlaceTags(a.hashtags.map((t) => t.replace(/^#+/, "").replace(/\s/g, "")).filter(Boolean), p).slice(0, 10);
  const credit = creditLine({ assets: project.assets, scenes });
  const bullet = randomBullet();
  const lines = [
    a.hook,
    splitSentences(a.summary),
    "",
    ...a.checks.slice(0, 3).map((c) => `${bullet} ${c.replace(/^(?:✔️?|✅|✓|☑️?|•)\s*/u, "")}`),
    "",
    // 메이 12/10: 마무리 두 줄 다음에 📌·⚠️·❤️
    ...a.closing.slice(0, 2),
    "",
    ...commentLines(project.copy.linkNumber),
    // 메이 12/10 「캡션은 이렇게 들어가게 해」: no ※ paid note or disclosure line in the caption (the DM carries the
    // disclosure); photo credits stay because 공공누리 requires them. Hashtags go in their own box, not here.
    ...(credit ? ["", credit] : []),
  ];
  return { caption: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), hashtags: tags, ytTitle: tidy(a.ytTitle) };
}
