"use client";

import { useEffect, useRef, type ReactNode } from "react";

type View = { focusX: number; focusY: number; zoom: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 캐러셀 미리보기 위에서 사진을 직접 맞춘다 (메이 12/22 「마우스로 조정은 안돼? 휴대폰은 손으로 확대하고」):
 * 끌기 = 위아래·좌우 이동, 마우스 휠 = 확대·축소, 휴대폰 두 손가락 = 확대·축소, 두 번 누르기 = 처음대로.
 */
/** `over`: 칸보다 넘치는 폭 (칸 대비 비율). 끈 만큼 사진이 손가락을 그대로 따라오게 쓴다. */
export function PanZoomPad({
  view,
  over,
  onChange,
  children,
}: {
  view: View;
  over: { x: number; y: number };
  onChange: (next: View) => void;
  children: ReactNode;
}) {
  const pad = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    viewRef.current = view;
    onChangeRef.current = onChange;
  });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);

  // 휠은 화면 스크롤을 막아야 해서 passive 가 아닌 리스너로 단다
  useEffect(() => {
    const el = pad.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      onChangeRef.current({ ...v, zoom: clamp(v.zoom * Math.exp(-e.deltaY * 0.0015), 1, 3) });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  return (
    <div className="relative">
      {children}
      <div
        ref={pad}
        className="absolute inset-0 cursor-grab touch-none rounded-xl active:cursor-grabbing"
        title="끌어서 옮기기 · 휠/두 손가락으로 확대 · 두 번 눌러 처음대로"
        onDoubleClick={() => onChange({ focusX: 0.5, focusY: 0.5, zoom: 1 })}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size === 2) pinch.current = { dist: distance(), zoom: viewRef.current.zoom };
        }}
        onPointerMove={(e) => {
          const prev = pointers.current.get(e.pointerId);
          if (!prev) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const v = viewRef.current;
          if (pointers.current.size >= 2 && pinch.current) {
            onChange({ ...v, zoom: clamp((pinch.current.zoom * distance()) / Math.max(1, pinch.current.dist), 1, 3) });
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          // 사진이 손가락을 그대로 따라오게: 끈 거리 ÷ 넘치는 폭. 넘치는 폭이 없으면(가로 사진의 위아래) 확대해야 움직인다
          const dx = (e.clientX - prev.x) / rect.width;
          const dy = (e.clientY - prev.y) / rect.height;
          onChange({
            ...v,
            focusX: over.x > 0.001 ? clamp(v.focusX - dx / over.x, 0, 1) : v.focusX,
            focusY: over.y > 0.001 ? clamp(v.focusY - dy / over.y, 0, 1) : v.focusY,
          });
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
        }}
      />
    </div>
  );
}
