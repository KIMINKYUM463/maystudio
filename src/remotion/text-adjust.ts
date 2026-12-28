import type React from "react";
import type { TextAdjust } from "../lib/types";

/**
 * 자막·썸네일 글자 조절 (메이 12/28 「캐러셀이 넣은 설정 그대로」): 크기·장평·자간·줄간격·글로우·테두리.
 * 비어 있는 값은 템플릿 원래 모양 그대로. 썸네일은 CSS 변수로 넘겨서 템플릿마다 기본값을 지킨다.
 */
export function glowShadow(glow: number): string {
  // 캐러셀 textShadowFor 와 같은 계산(검정 고정): 같은 그림자를 겹겹이 쌓아 진하게
  if (glow <= 0) return "none";
  const spread = 0.8 + glow * 0.5;
  const repeats = Math.max(1, Math.round(glow * 3));
  const layers: string[] = [];
  for (let k = 0; k < repeats; k++) for (const r of [4, 10, 20]) layers.push(`0 0 ${Math.round(r * spread)}px rgba(0,0,0,0.9)`);
  layers.push(`0 4px ${Math.round(16 * spread)}px rgba(0,0,0,0.8)`);
  return layers.join(", ");
}

/** 썸네일 감싸개에 거는 CSS 변수 — 템플릿 글자는 var(--c?, 원래값) 으로 읽는다. */
export function coverVars(a: TextAdjust | undefined): React.CSSProperties {
  if (!a) return {};
  const v: Record<string, string> = {};
  if (a.textScale != null) v["--cs"] = String(a.textScale);
  if (a.textWidth != null) v["--cw"] = String(a.textWidth);
  if (a.tracking != null) v["--ct"] = `${a.tracking}em`;
  if (a.leading != null) v["--cl"] = String(a.leading);
  if (a.glow != null) v["--cg"] = glowShadow(a.glow);
  if (a.slant != null) v["--ck2"] = `${-a.slant}deg`;
  if (a.stroke != null) v["--ck"] = a.stroke > 0 ? `${a.stroke * 2}px #000` : "0px transparent";
  return v as React.CSSProperties;
}

/** 썸네일 글자 한 덩어리의 스타일: 원래 값을 기본으로, 조절 값이 있으면 그걸로. */
export function coverTextStyle(base: { size: number; lineHeight: number | string; letterSpacing?: string; textShadow?: string; stroke?: string }): React.CSSProperties {
  return {
    fontSize: `calc(${base.size}px * var(--cs, 1))`,
    lineHeight: `var(--cl, ${base.lineHeight})`,
    letterSpacing: `var(--ct, ${base.letterSpacing ?? "normal"})`,
    textShadow: `var(--cg, ${base.textShadow ?? "none"})`,
    WebkitTextStroke: `var(--ck, ${base.stroke ?? "0px transparent"})`,
  };
}
