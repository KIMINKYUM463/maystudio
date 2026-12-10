import type { Project, Scene, Settings } from "../types";
import { callProvider, hasLlm } from "./llm";

/**
 * 썸네일(커버) 문구 2줄 — the cover used to show the first spoken sentence as-is (메이 12/10 「왜 자막이 그대로
 * 들어가있어?」). Our thumbnails are two short lines: the first with the number or the core selling point, the
 * second finishing the thought. No place names; prices only when the script itself says one.
 */
const SYSTEM = `너는 숙소 릴스 썸네일 문구 작가다. 썸네일(커버)에 들어갈 문구 2줄만 쓴다.
- 1줄째: 숫자나 이 숙소 핵심 소구점(노천탕·통창·복층·바비큐 등). 4~8자.
- 2줄째: 1줄째를 받아 궁금하게 만들거나 혜택으로 마무리. 4~9자.
- 대본 문장을 그대로 옮기지 않는다. 지명(도·시·군·관광지)·숙소 이름은 쓰지 않는다.
- 가격은 대본에 가격이 나올 때만. 「~느낌」「감성」「힐링」「완벽」처럼 흐린 말 금지. 물음표·마침표 없이.
- 예: 「눈 오는 날 / 노천탕 온천」, 「8명이 한 방에 / 방 두 개 NO」, 「침대에서 별 보는 / 우주선 카라반」
출력: 두 줄만. 설명 없이.`;

export async function writeCoverText(project: Project, scenes: Scene[], settings: Settings): Promise<string | null> {
  if (!hasLlm(settings)) return null;
  const script = scenes.map((s) => s.narration || s.caption).join(" ");
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await callProvider(settings, SYSTEM, `[대본]\n${script}\n\n[숙소 특징]\n${project.product.features.join(", ")}`, false);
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
  if (lines.length < 2 || lines.some((l) => l.replace(/\s/g, "").length > 9) || lines.some((l) => /힐링|감성|느낌|완벽/.test(l))) return null;
  return lines.join("\n");
}
