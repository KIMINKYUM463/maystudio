"use client";

import dynamic from "next/dynamic";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { VideoProps } from "@/lib/video/props";

const PreviewPlayer = dynamic(() => import("./PreviewPlayer"), {
  ssr: false,
  loading: () => <div className="aspect-[9/16] w-full animate-pulse bg-white/10" />,
});

/** Full-screen overlay portalled into the open editor <dialog> (or the page) rather than a second dialog; Escape/backdrop close it. */
function ZoomOverlay({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    // Capture so Escape closes this view first, not the whole editor dialog.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // Portal to the open editor <dialog> (top layer) or body, so no sticky/positioned parent can paint over it.
  const host = typeof document === "undefined" ? null : (document.querySelector("dialog[open]") ?? document.body);
  if (!host) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className="relative" style={{ width: "min(92vw, calc((100dvh - 5rem) * 9 / 16 + 28px))" }} onClick={(e) => e.stopPropagation()}>
        {children}
        <button
          type="button"
          onClick={onClose}
          aria-label={`${label} 닫기`}
          className="absolute -top-3 -right-3 flex size-10 items-center justify-center rounded-full bg-white text-lg font-bold text-fg shadow-lg hover:bg-surface-2 sm:-right-14 sm:top-0"
        >
          ✕
        </button>
      </div>
    </div>,
    host,
  );
}

/** 전체보기: the same reel as large as the screen allows. */
export function BigPreview({ props, onClose }: { props: VideoProps; onClose: () => void }) {
  return (
    <ZoomOverlay label="영상 전체보기" onClose={onClose}>
      {/* Same phone bezel as the side preview, just bigger. */}
      <div className="relative rounded-[3.25rem] bg-[#111827] p-[14px] shadow-[0_40px_80px_-30px_rgba(0,0,0,0.8)] ring-1 ring-white/15">
        <span aria-hidden className="absolute top-1/4 -left-[3px] h-14 w-[3px] rounded-l bg-[#1f2937]" />
        <span aria-hidden className="absolute top-[38%] -left-[3px] h-14 w-[3px] rounded-l bg-[#1f2937]" />
        <span aria-hidden className="absolute top-[30%] -right-[3px] h-20 w-[3px] rounded-r bg-[#1f2937]" />
        <div className="relative overflow-hidden rounded-[2.6rem] bg-black">
          <span aria-hidden className="pointer-events-none absolute top-3 left-1/2 z-10 h-7 w-28 -translate-x-1/2 rounded-full bg-black" />
          <PreviewPlayer props={props} />
        </div>
      </div>
    </ZoomOverlay>
  );
}

/** 사진 카드의 확대: one photo's AI clip (or the photo) as large as the screen allows, with controls and sound. */
export function ClipZoom({ label, videoSrc, imageSrc, onClose }: { label: string; videoSrc?: string; imageSrc: string; onClose: () => void }) {
  return (
    <ZoomOverlay label={`${label} 크게 보기`} onClose={onClose}>
      <div className="overflow-hidden rounded-2xl bg-black">
        {videoSrc ? (
          <video src={videoSrc} poster={imageSrc} autoPlay loop controls playsInline className="max-h-[calc(100dvh-5rem)] w-full" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
          <img src={imageSrc} alt={label} className="max-h-[calc(100dvh-5rem)] w-full object-contain" />
        )}
      </div>
    </ZoomOverlay>
  );
}

export function ExpandIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  );
}
