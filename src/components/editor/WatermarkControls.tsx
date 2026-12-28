"use client";

import { cx, inputClass } from "@/components/ui";
import { FONT_CHOICES } from "@/remotion/font-choices";
import type { Style } from "@/lib/types";

/** 워터마크 크기·가로 가득·위치·불투명도·글자체 (메이 12/28) — 쇼핑·여행 스타일 단계가 같이 쓴다. */
export function WatermarkControls({ style, setStyle }: { style: Style; setStyle: (patch: Partial<Style>) => void }) {
  return (
    <>
    <label className="mt-3 flex items-center gap-3 text-xs font-semibold text-muted">
      <span className="w-24 shrink-0">글자 크기 {style.watermarkSize ?? 56}</span>
      <input
        type="range"
        min={30}
        max={220}
        step={2}
        className="flex-1"
        aria-label="워터마크 글자 크기"
        disabled={!!style.watermarkFit}
        value={style.watermarkSize ?? 56}
        onChange={(e) => setStyle({ watermarkSize: Number(e.target.value) })}
      />
    </label>
    {/* 메이 12/28 「가로 가득차게 만들 수도 있게」 */}
    <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-muted">
      <input type="checkbox" checked={!!style.watermarkFit} onChange={(e) => setStyle({ watermarkFit: e.target.checked })} />
      가로 가득 채우기 (켜면 글자 크기는 자동)
    </label>
    {/* 메이 12/28 「워터마크도 위치 옮길 수 있어야지 글자체랑, 불투명도 조절」 */}
    <label className="mt-2 flex items-center gap-3 text-xs font-semibold text-muted">
      <span className="w-24 shrink-0">위치</span>
      <span className="text-faint">위로</span>
      <input
        type="range"
        min={5}
        max={95}
        step={1}
        className="flex-1"
        aria-label="워터마크 위치"
        value={Math.round((style.watermarkY ?? 0.7) * 100)}
        onChange={(e) => setStyle({ watermarkY: Number(e.target.value) / 100 })}
      />
      <span className="text-faint">아래로</span>
      <button type="button" className={style.watermarkY != null ? "rounded-md px-2 py-1 hover:text-fg" : "invisible rounded-md px-2 py-1"} onClick={() => setStyle({ watermarkY: null })}>
        기본값
      </button>
    </label>
    <label className="mt-2 flex items-center gap-3 text-xs font-semibold text-muted">
      <span className="w-24 shrink-0">불투명도 {Math.round((style.watermarkOpacity ?? 0.3) * 100)}%</span>
      <span className="text-faint">흐리게</span>
      <input
        type="range"
        min={5}
        max={100}
        step={5}
        className="flex-1"
        aria-label="워터마크 불투명도"
        value={Math.round((style.watermarkOpacity ?? 0.3) * 100)}
        onChange={(e) => setStyle({ watermarkOpacity: Number(e.target.value) / 100 })}
      />
      <span className="text-faint">진하게</span>
      <button type="button" className={style.watermarkOpacity != null ? "rounded-md px-2 py-1 hover:text-fg" : "invisible rounded-md px-2 py-1"} onClick={() => setStyle({ watermarkOpacity: null })}>
        기본값
      </button>
    </label>
    <label className="mt-2 flex items-center gap-3 text-xs font-semibold text-muted">
      <span className="w-24 shrink-0">글자체</span>
      <select
        className={cx(inputClass, "w-auto")}
        aria-label="워터마크 글자체"
        value={style.watermarkFont ?? ""}
        onChange={(e) => setStyle({ watermarkFont: e.target.value || null })}
      >
        <option value="">기본 (프리텐다드)</option>
        {FONT_CHOICES.filter((f) => f.id !== "pretendard").map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
    </label>
    </>
  );
}
