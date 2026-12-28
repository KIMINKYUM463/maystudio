"use client";

import type { TextAdjust } from "@/lib/types";

/**
 * 자막·썸네일 글자 조절 (메이 12/28 「캐러셀이 넣은 설정 그대로」): 캐러셀과 같은 6가지 바.
 * 안 건드린 값은 "기본"(템플릿 원래 모양). ↺ 나 두 번 누르기로 기본으로 돌아간다.
 */
const ROWS = [
  ["textScale", "크기", 0.5, 1.8, 0.05, 1, (v: number) => `${Math.round(v * 100)}%`],
  ["textWidth", "장평", 0.6, 1.4, 0.02, 1, (v: number) => `${Math.round(v * 100)}%`],
  ["tracking", "자간", -0.15, 0.3, 0.01, 0, (v: number) => `${Math.round(v * 100)}`],
  ["leading", "줄간격", 0.8, 2, 0.02, 1.2, (v: number) => v.toFixed(2)],
  ["glow", "글로우", 0, 3, 0.05, 1, (v: number) => `${Math.round(v * 100)}%`],
  ["stroke", "테두리", 0, 16, 0.5, 4, (v: number) => `${v}px`],
  ["slant", "기울기", -20, 20, 1, 0, (v: number) => `${v}°`],
] as const;

const WEIGHT_NAMES: Record<number, string> = { 100: "아주 얇게", 200: "아주 얇게", 300: "얇게", 400: "보통", 500: "중간", 600: "약간 굵게", 700: "굵게", 800: "더 굵게", 900: "가장 굵게" };

export function TextAdjustControls({
  value,
  onChange,
  hide = [],
  weights = [],
  baseWeight,
}: {
  value: TextAdjust | undefined;
  onChange: (next: TextAdjust) => void;
  /** 이미 다른 곳에 있는 바는 숨긴다 (자막 크기는 위 「자막 크기」 바와 겹침 — 메이 12/28) */
  hide?: (keyof TextAdjust)[];
  /** 두께 바: 고른 글꼴의 두께들 (2개 이상일 때만 바가 나온다) · baseWeight = 기본 두께 */
  weights?: number[];
  baseWeight?: number;
}) {
  const cur = value ?? {};
  const set = (key: keyof TextAdjust, v: number | undefined) => {
    const next = { ...cur, [key]: v };
    if (v === undefined) delete next[key];
    onChange(next);
  };
  const w = cur.weight;
  const wIndex = Math.max(0, weights.indexOf(w ?? baseWeight ?? weights[0]));
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {weights.length > 1 ? (
        <label className="flex items-center gap-2 text-xs font-semibold text-muted">
          <span className="w-10 shrink-0">두께</span>
          <input
            type="range"
            min={0}
            max={weights.length - 1}
            step={1}
            value={wIndex}
            aria-label="두께"
            onChange={(e) => {
              const next = weights[Number(e.target.value)];
              set("weight", next === baseWeight ? undefined : next);
            }}
            onDoubleClick={() => set("weight", undefined)}
            className="min-w-0 flex-1"
          />
          <span className="tabular w-10 shrink-0 text-right">{w === undefined ? "기본" : WEIGHT_NAMES[w] ?? w}</span>
          <button type="button" title="기본으로" disabled={w === undefined} onClick={() => set("weight", undefined)} className="rounded px-1 hover:text-fg disabled:invisible">
            ↺
          </button>
        </label>
      ) : null}
      {ROWS.filter(([key]) => !hide.includes(key)).map(([key, label, min, max, step, neutral, fmt]) => {
        const v = cur[key];
        return (
          <label key={key} className="flex items-center gap-2 text-xs font-semibold text-muted">
            <span className="w-10 shrink-0">{label}</span>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={v ?? neutral}
              aria-label={label}
              onChange={(e) => set(key, Number(e.target.value))}
              onDoubleClick={() => set(key, undefined)}
              className="min-w-0 flex-1"
            />
            <span className="tabular w-10 shrink-0 text-right">{v === undefined ? "기본" : fmt(v)}</span>
            <button type="button" title="기본으로" disabled={v === undefined} onClick={() => set(key, undefined)} className="rounded px-1 hover:text-fg disabled:invisible">
              ↺
            </button>
          </label>
        );
      })}
    </div>
  );
}
