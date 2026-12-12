import type { Project, Scene, Settings } from "../types";
import { callProvider, hasLlm } from "./llm";

/**
 * 썸네일(커버) 문구 2줄 — the cover used to show the first spoken sentence as-is (메이 12/10 「왜 자막이 그대로
 * 들어가있어?」). Our thumbnails are two short lines: the first with the number or the core selling point, the
 * second finishing the thought. No place names; prices only when the script itself says one.
 */
const SYSTEM = `너는 숙소 릴스 썸네일 문구 작가다. 프로필 격자에서 손가락을 멈추게 하는 썸네일 문구 2줄만 쓴다.
설명문이 아니라 「뭐야 여기?」가 나오게 쓴다. 쓰는 방식(이 숙소 사실에 맞는 하나):
- 권위·기록: 「행안부가 고른 / 겨울 추천 온천」「국내 유일 / 100% 게르마늄 온천」「라면 회사가 만든 / 아시아 최대 온천」
- 반전·대조: 「침대 앞이 / 바로 낚시터?!」「글램핑인데 / 일본 료칸?!」「크리스마스엔 / 일본 말고 여기」
- 거리·조건+핵심: 「서울 1시간 / 일본 마을 료칸」「한 팀만 쓰는 / 동그란 숲속 독채」「비 와도 OK / 김 펄펄 온천풀」
- 장면: 「방문 열면 / 찜질방 + 노천탕」「노천탕에서 / 일출 보는 호텔」
규칙:
- 레퍼런스 대본이 있으면 레퍼런스가 맨 앞에 내세운 소구점으로 쓴다. 없으면 대본 첫 문장의 소구점.
- 1줄 4~9자, 2줄 4~10자. 「?!」는 반전일 때만. 마침표 없이.
- 대본 문장을 그대로 옮기지 않는다. 시설을 나열하지 않는다(「노천탕에 사우나 조식까지」 같은 나열 금지).
- 지명(도·시·군·동·관광지)·숙소 이름 금지. 「서울 1시간」처럼 거리는 된다.
- 숙소 정보에 「(유료)」인 것은 쓰지 않는다. 가격·「반값·특가·할인」은 우리 대본에 나올 때만(레퍼런스에만 있으면 쓰지 않는다).
- 「~느낌」「감성」「힐링」「완벽」 같은 흐린 말 금지.
출력: 두 줄만. 설명 없이.`;

export async function writeCoverText(project: Project, scenes: Scene[], settings: Settings): Promise<string | null> {
  if (!hasLlm(settings)) return null;
  const script = scenes.map((s) => s.narration || s.caption).join(" ");
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = (project.product.refScript ?? "").trim().slice(0, 600);
    const raw = await callProvider(
      settings,
      SYSTEM,
      `${ref ? `[레퍼런스 대본(조회 1등 릴스)]\n${ref}\n\n` : ""}[우리 대본]\n${script}\n\n[숙소 정보]\n${project.product.features.join(", ")}`,
      false,
    );
    const text = clean(raw);
    if (text) return text;
  }
  return null;
}

function clean(raw: string): string | null {
  const lines = raw
    .replace(/```[a-z]*|```/g, "")
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(\d+[.)]|[-*•]|1줄째:|2줄째:)\s*/, "").replace(/["“”'「」?.!]/g, "").trim())
    .filter(Boolean)
    .slice(0, 2);
  if (lines.length < 2 || lines.some((l) => l.replace(/\s/g, "").length > 11) || lines.some((l) => /힐링|감성|느낌|완벽/.test(l))) return null;
  return lines.join("\n");
}
