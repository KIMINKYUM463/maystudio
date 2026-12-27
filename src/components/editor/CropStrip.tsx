"use client";

import { useEffect, useRef, useState } from "react";

const VERTICAL = 9 / 16;

/** AI 위치 묻기는 한 번에 하나씩 (사진 20장이 한꺼번에 묻지 않게) */
let focusQueue: Promise<unknown> = Promise.resolve();
export function queueFocus<T>(job: () => Promise<T>): Promise<T> {
  const next = focusQueue.then(job, job);
  focusQueue = next.catch(() => {});
  return next;
}

/**
 * 장면 사진 칸의 가로 사진 (메이 12/27 수강생 「강제로 잘라서 담고 싶은 부분이 잘려요」):
 * 영상·Flow·새 이미지에 실제로 쓰이는 9:16 부분만 밝게 보이고, 좌우로 밀면 그 자리가 자를 위치(focusX)가 된다.
 * 손대지 않으면 AI가 정한 위치. 세로 사진은 그냥 보여 준다.
 */
export function CropStrip({
  src,
  alt,
  focusX,
  onFocus,
  onNeedFocus,
}: {
  src: string;
  alt: string;
  focusX: number | undefined;
  onFocus: (x: number) => void;
  onNeedFocus: () => void;
}) {
  const [ratio, setRatio] = useState(0);
  const [dragX, setDragX] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number; moved: boolean; now: number } | null>(null);
  const suppressClick = useRef(false);
  const asked = useRef(false);
  const wide = ratio > VERTICAL + 0.02;
  const k = wide ? ratio / VERTICAL : 1; // 사진 폭 ÷ 세로 칸 폭
  const clampX = (x: number) => Math.min(1 - 0.5 / k, Math.max(0.5 / k, x));
  const c = clampX(dragX ?? focusX ?? 0.5);

  useEffect(() => {
    if (wide && typeof focusX !== "number" && !asked.current) {
      asked.current = true;
      onNeedFocus();
    }
  }, [wide, focusX, onNeedFocus]);

  // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
  const probe = <img src={src} alt={alt} className="size-full object-cover" onLoad={(e) => setRatio(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))} />;
  if (!wide) return probe;

  return (
    <div
      className="absolute inset-0 overflow-hidden bg-black"
      onClickCapture={(e) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          e.stopPropagation();
        }
      }}
    >
      {/* 잘려 나가는 양옆은 흐리게 */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" aria-hidden className="size-full object-cover opacity-30" />
      <div
        ref={strip}
        className="absolute inset-y-0 left-1/2 aspect-[9/16] -translate-x-1/2 cursor-ew-resize overflow-hidden border-x-2 border-white/90"
        style={{ touchAction: "pan-y" }}
        // 카드 자체가 끌어서 순서 바꾸기라, 이 칸 안에서 끌면 순서 바꾸기 대신 위치 조정만 한다
        draggable
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        title="좌우로 밀어서 영상에 쓸 부분을 정해요"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button, label, input, a")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, start: c, moved: false, now: c };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const el = strip.current;
          if (!d || !el) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) > 3) d.moved = true;
          if (d.moved) {
            d.now = clampX(d.start - dx / (el.clientWidth * k));
            setDragX(d.now);
          }
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          // 마지막 값은 ref에서 (빠르게 끌면 화면이 다시 그려지기 전에 손을 뗀다)
          if (d?.moved) {
            suppressClick.current = true;
            onFocus(Math.round(d.now * 1000) / 1000);
          }
          setDragX(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragX(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="absolute top-0 h-full max-w-none select-none"
          style={{ width: `${k * 100}%`, left: `${-(c * k - 0.5) * 100}%` }}
        />
        <span className="pointer-events-none absolute bottom-9 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-white">
          ↔ 밀어서 위치 조정
        </span>
      </div>
    </div>
  );
}
