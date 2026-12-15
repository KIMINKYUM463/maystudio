"use client";

import type { Style } from "@/lib/types";

/**
 * 자막 크기·위치 바 (메이 12/16 「자막 크기랑 자막 위치 조정하게 해줘」).
 * 크기 70~130% (기본 100%), 위치 = 화면 위에서 10~90% (비어 있으면 스타일 기본 위치).
 */
export function SubtitleControls({ style, setStyle, defaultY }: { style: Style; setStyle: (patch: Partial<Style>) => void; defaultY: number }) {
  const size = Math.round((style.subtitleScale ?? 1) * 100);
  const y = Math.round((style.subtitleY ?? defaultY) * 100);
  return (
    <div className="mt-3 grid gap-2 text-xs font-semibold text-muted">
      <label className="flex items-center gap-3">
        <span className="w-24 shrink-0">자막 크기 {size}%</span>
        <span className="text-faint">작게</span>
        <input
          type="range"
          min={70}
          max={130}
          step={5}
          className="flex-1"
          aria-label="자막 크기"
          value={size}
          onChange={(e) => {
            const v = Number(e.target.value) / 100;
            setStyle({ subtitleScale: v === 1 ? null : v });
          }}
        />
        <span className="text-faint">크게</span>
        <button
          type="button"
          className={style.subtitleScale != null ? "rounded-md px-2 py-1 hover:text-fg" : "invisible rounded-md px-2 py-1"}
          onClick={() => setStyle({ subtitleScale: null })}
        >
          기본값
        </button>
      </label>
      <label className="flex items-center gap-3">
        <span className="w-24 shrink-0">자막 위치</span>
        <span className="text-faint">위로</span>
        <input
          type="range"
          min={10}
          max={90}
          step={1}
          className="flex-1"
          aria-label="자막 위치"
          value={y}
          onChange={(e) => setStyle({ subtitleY: Number(e.target.value) / 100 })}
        />
        <span className="text-faint">아래로</span>
        <button
          type="button"
          className={style.subtitleY != null ? "rounded-md px-2 py-1 hover:text-fg" : "invisible rounded-md px-2 py-1"}
          onClick={() => setStyle({ subtitleY: null })}
        >
          기본값
        </button>
      </label>
    </div>
  );
}
