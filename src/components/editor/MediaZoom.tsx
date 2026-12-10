"use client";

import { useEffect, useState } from "react";

export type ZoomItem = { label: string; image: string; video?: string; original?: string };

/** Full-screen view of a photo, its AI clip, and the untouched original when a season image replaced it. */
export function MediaZoom({ item, onClose }: { item: ZoomItem | null; onClose: () => void }) {
  const [view, setView] = useState<"image" | "video" | "original">("image");
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);
  if (!item) return null;
  const shown = view === "video" && item.video ? "video" : view === "original" && item.original ? "original" : "image";
  const tabs: Array<[typeof view, string, boolean]> = [
    ["image", item.original ? "바뀐 이미지" : "사진", true],
    ["original", "원본", Boolean(item.original)],
    ["video", "AI 영상", Boolean(item.video)],
  ];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.label} 크게 보기`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/90 p-4"
      onClick={onClose}
    >
      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <span className="mr-2 text-sm font-bold text-white">{item.label}</span>
        {tabs
          .filter(([, , ok]) => ok)
          .map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${shown === key ? "bg-white text-black" : "bg-white/15 text-white hover:bg-white/25"}`}
            >
              {label}
            </button>
          ))}
        <button type="button" onClick={onClose} aria-label="닫기" className="ml-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white hover:bg-white/25">
          닫기 ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center" onClick={(e) => e.stopPropagation()}>
        {shown === "video" ? (
          <video src={item.video} autoPlay loop muted playsInline controls className="max-h-full max-w-full rounded-lg" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
          <img src={shown === "original" ? item.original : item.image} alt={item.label} className="max-h-full max-w-full rounded-lg object-contain" />
        )}
      </div>
    </div>
  );
}
