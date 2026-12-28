import type { Project, Settings } from "@/lib/types";
import { callProvider, extractJson, scriptSettings } from "../llm";
import { commentLines } from "../caption-text";
import { buildPinnedComment, randomBullet, splitSentences } from "@/lib/script/copy";
import { infoBlock } from "./script";

/**
 * 키트 ⑫ 인스타 캡션 (메이 12/28 「릴스 캡션은 작성이 안되어있네」): 고른 대본으로 쇼핑 캡션.
 * 훅 한 줄 → 소구점 3~4줄 → 댓글 키워드 · 팔로우 안내. 해시태그 5개는 따로. 이모지는 넣어도 안 넣어도 자유 (메이 12/28).
 * 이모지는 정해 두지 않는다 — 제품·내용에 맞는 것 아무거나 (메이 12/28 「💙 꼭 안 들어가도 되잖아」).
 */
export async function writeShopCaption(project: Project, settings: Settings): Promise<{ caption: string; hashtags: string[]; keyword: string; pinned: string; ytTitle: string }> {
  const shop = project.shop!;
  const script = project.scenes.map((s) => s.narration).join(" ").trim() || (shop.scriptPick !== null ? shop.scripts[shop.scriptPick]?.text : "") || "";
  const keyword = script.match(/['‘’"“”]([^'‘’"“”]{1,6})['‘’"“”]/)?.[1]?.trim() ?? "";
  // 메이 12/28 「인스타는 여행이랑 형식은 같게」: 훅 / 두 문장 요약 / ✔ 3줄 / 마무리 두 줄 / 📌·⚠️·❤️ 고정 줄
  const user = `쇼핑 릴스 인스타그램 캡션 재료를 써.
대본: ${script}
${infoBlock(project, shop)}

규칙:
- hook: 첫 줄. 이모지는 자유(어울리면 넣고 아니면 안 넣어도 됨). 대본 첫 문장을 그대로 쓰지 말고 같은 소구점을 한 줄로(25자 안팎).
- summary: 두 문장. 이 제품이 어떤 건지 + 그래서 좋은 점. 친구에게 말하듯 「~예요」.
- checks: 3개. 제품의 좋은 점을 한 줄씩 짧게(앞에 기호는 넣지 마).
- closing: 두 줄. 이런 사람에게 권하는 말 + 행동 유도(예: 「좁은 주방 때문에 고민이라면」 / 「지금 저장해 두고 꼭 써 보세요.」).
- 효능·수치·가격은 대본·정보 카드에 있는 것만. 제품 링크·스토어 번호·광고 문구는 넣지 않는다.
- hashtags: 5개(# 없이), 제품 종류·쓰는 상황 위주.
- ytTitle: 유튜브 쇼츠 검색에 걸리는 제목 한 줄(25~40자). 썸네일 문구·hook을 그대로 쓰지 말고, 사람들이 검색할 낱말(제품 종류·쓰는 곳, 예: 소파 팔걸이 리모컨 수납)을 앞쪽에 넣어 무엇인지 + 좋은 점을 말한다. 이모지·해시태그·따옴표 없음. 상품명·브랜드는 쓰지 않는다.
- keyword: 댓글 키워드 2글자 안팎. ${keyword ? `이걸로: ${keyword}` : "대본에서 정해"}

JSON 하나만: { "hook": "…", "summary": "…", "checks": ["…","…","…"], "closing": ["…","…"], "keyword": "댓글 키워드", "hashtags": ["…"], "ytTitle": "…" }`;
  const raw = extractJson(await callProvider(scriptSettings(settings), "너는 한국 인스타 쇼핑 릴스 캡션 카피라이터야.", user)) as Record<string, unknown>;
  const str = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  const list = (v: unknown) => (Array.isArray(v) ? v : []).map(str).filter(Boolean);
  const hook = str(raw.hook);
  const summary = str(raw.summary);
  const checks = list(raw.checks).slice(0, 3);
  const closing = list(raw.closing).slice(0, 2);
  if (!hook || checks.length < 2) throw new Error("캡션을 다 받지 못했어요. 한 번 더 눌러 주세요.");
  const kw = (keyword || str(raw.keyword)).slice(0, 6);
  const bullet = randomBullet();
  const caption = [
    hook,
    splitSentences(summary),
    "",
    ...checks.map((c) => `${bullet} ${c.replace(/^(?:✔️?|✅|✓|☑️?|•)\s*/u, "")}`),
    "",
    ...closing,
    "",
    ...commentLines(project.copy.linkNumber, "제품"),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const hashtags = list(raw.hashtags).map((t) => t.replace(/^#+/, "").replace(/\s/g, "")).slice(0, 5);
  // 고정 댓글은 여행과 같은 문구 (메이 12/28 「인스타 고정 댓글은 여행과 같은 스타일로」)
  const pinned = buildPinnedComment(kw, "emotional", "제품");
  // 유튜브 제목 (메이 12/28 「썸네일 문구 그대로는 아니지」) — 이모지는 platformCaptions에서처럼 뺀다
  const ytTitle = str(raw.ytTitle).replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}#"“”']/gu, "").replace(/\s{2,}/g, " ").trim().slice(0, 100);
  return { caption, hashtags, keyword: kw, pinned, ytTitle };
}
