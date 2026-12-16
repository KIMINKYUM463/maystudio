"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { api, errorMessage } from "@/lib/client/api";
import type { Project } from "@/lib/types";
import { FPS, type VideoProps, type VideoShot } from "@/lib/video/props";

/** 영상 렌더(components.tsx Shot)와 같은 앞자르기: Flow 0.5초 · Seedance 0.2초 · 「여기부터 쓰기」 */
const LEAD = (shot: VideoShot, end: number) => (shot.startSec ? Math.min(shot.startSec, end - 0.2) : shot.full ? 0.2 : shot.endSec && end < 1.5 ? 0 : 0.5);

type Segment = { from: number; len: number; shot: VideoShot };

/** 장면 순서대로 컷을 이어 붙인 전체 영상의 시간표 (자막 없이 화면만). */
function segmentsOf(scenes: VideoProps["scenes"]): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const scene of scenes) {
    const sec = scene.durationInFrames / FPS;
    const per = sec / Math.max(1, scene.shots.length);
    scene.shots.forEach((shot, i) => out.push({ from: at + i * per, len: per, shot }));
    at += sec;
  }
  return out;
}

/** 그 컷 안에서 몇 초째에 클립의 몇 초가 나오는지 (렌더와 같은 배속 계산, 대략). */
function clipTime(seg: Segment, local: number): number {
  const shot = seg.shot;
  const clipSec = shot.videoSec ?? 4;
  const end = shot.endSec ? Math.min(shot.endSec, clipSec) : clipSec;
  const lead = LEAD(shot, end);
  const usable = Math.max(0.2, end - lead);
  const rate = shot.full ? Math.min(1, Math.max(0.3, usable / seg.len)) : Math.min(2, Math.max(0.3, usable / seg.len));
  return Math.min(end - 0.05, lead + local * rate);
}

/**
 * 메이 12/16 「사진 말고 전체 영상에 바를 넣어서 그냥 선택」: 장면을 이어 붙인 전체 영상(자막 없이)을 바 하나로 훑고,
 * 바를 놓는 순간 그 화면이 바로 커버 배경이 된다.
 */
export function CoverFramePicker({
  project,
  scenes,
  run,
}: {
  project: Project;
  scenes: VideoProps["scenes"];
  run: <T extends { project: Project }>(action: () => Promise<T>) => Promise<T>;
}) {
  const segments = useMemo(() => segmentsOf(scenes), [scenes]);
  const total = segments.length ? segments.at(-1)!.from + segments.at(-1)!.len : 0;
  const [time, setTime] = useState(0);
  const [saving, setSaving] = useState(false);
  // 메이 12/16 「썸네일 장면에서 확대하고 화면을 움직여 위치도 바꾸고 싶어」: 확대(1~3배) + 끌어서 옮기기, 저장할 때 그 9:16 화면만 잘라 넣는다.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; pan: { x: number; y: number }; w: number; h: number } | null>(null);
  const shift = (zoom - 1) / (2 * zoom); // 화면 밖으로 밀 수 있는 최대 비율 (요소 기준)
  const frameStyle = { transform: `scale(${zoom}) translate(${pan.x * shift * 100}%, ${pan.y * shift * 100}%)` };
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const seg = segments.find((s) => time < s.from + s.len) ?? segments.at(-1);
  const local = seg ? Math.max(0, time - seg.from) : 0;
  const frameOn = Boolean(project.style.coverFrameFile);

  function seekVideo(el: HTMLVideoElement | null) {
    if (el && seg?.shot.videoSrc) el.currentTime = clipTime(seg, local);
  }

  async function save() {
    if (!seg) return;
    setSaving(true);
    try {
      const video = videoRef.current;
      const img = imgRef.current;
      const source = seg.shot.videoSrc ? video : img;
      const wait = (el: EventTarget, event: string) =>
        new Promise((ok) => {
          el.addEventListener(event, ok, { once: true });
          setTimeout(ok, 6000);
        });
      if (seg.shot.videoSrc && video) {
        // 다른 클립으로 넘어갔으면 다 불러온 뒤, 바를 놓은 위치로 옮기고 그 화면을 잡는다
        if (video.readyState < 2) await wait(video, "loadeddata");
        const want = clipTime(seg, local);
        if (Math.abs(video.currentTime - want) > 0.02) {
          video.currentTime = want;
          await wait(video, "seeked");
        } else if (video.seeking) await wait(video, "seeked");
      } else if (img && !img.complete) {
        await wait(img, "load");
      }
      const w = source instanceof HTMLVideoElement ? source.videoWidth : (source?.naturalWidth ?? 0);
      const h = source instanceof HTMLVideoElement ? source.videoHeight : (source?.naturalHeight ?? 0);
      if (!source || !w || !h) throw new Error("화면을 아직 불러오는 중이에요. 잠시 뒤 다시 놓아 주세요.");
      // 미리보기 칸(9:16, object-cover)에 보이는 그대로: 가운데 9:16 → 확대 → 옮긴 만큼 잘라 1080×1920으로
      const coverW = w / h > 9 / 16 ? (h * 9) / 16 : w;
      const coverH = w / h > 9 / 16 ? h : (w * 16) / 9;
      const cropW = coverW / zoom;
      const cropH = coverH / zoom;
      const cx = w / 2 - (pan.x * (zoom - 1) * coverW) / (2 * zoom);
      const cy = h / 2 - (pan.y * (zoom - 1) * coverH) / (2 * zoom);
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      canvas.getContext("2d")!.drawImage(source, cx - cropW / 2, cy - cropH / 2, cropW, cropH, 0, 0, 1080, 1920);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
      if (!blob) throw new Error("화면을 저장하지 못했어요. 다시 놓아 주세요.");
      const form = new FormData();
      form.append("file", blob, "cover.jpg");
      await run(() => api<{ project: Project }>(`/api/projects/${project.id}/cover`, { method: "PUT", body: form }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function backToFirst() {
    try {
      await run(() => api<{ project: Project }>(`/api/projects/${project.id}/cover`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  if (!seg) return <p className="mt-2 text-xs text-muted">장면이 없어요. 대본을 먼저 만들어 주세요.</p>;
  return (
    <div className="mt-2 flex gap-4 rounded-xl border border-line bg-surface-2 p-3">
      <div className="flex w-40 shrink-0 flex-col gap-1.5">
      <div
        className={`relative aspect-[9/16] w-40 touch-none overflow-hidden rounded-lg bg-black ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}
        onPointerDown={(e) => {
          if (zoom <= 1) return;
          const box = e.currentTarget.getBoundingClientRect();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, pan, w: box.width, h: box.height };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const range = (zoom - 1) / 2; // 칸 크기 대비 움직일 수 있는 거리
          const clamp = (v: number) => Math.max(-1, Math.min(1, v));
          setPan({ x: clamp(d.pan.x + (e.clientX - d.x) / (d.w * range)), y: clamp(d.pan.y + (e.clientY - d.y) / (d.h * range)) });
        }}
        onPointerUp={() => {
          if (!drag.current) return;
          drag.current = null;
          void save();
        }}
      >
        {seg.shot.videoSrc ? (
          <video
            key={seg.shot.videoSrc}
            ref={videoRef}
            src={seg.shot.videoSrc}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => seekVideo(e.currentTarget)}
            style={frameStyle}
            className="pointer-events-none size-full object-cover"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img ref={imgRef} src={seg.shot.imageSrc} alt="" draggable={false} style={frameStyle} className="pointer-events-none size-full object-cover" />
        )}
      </div>
        <label className="flex items-center gap-1.5 text-[11px] text-muted">
          확대
          <input
            type="range"
            aria-label="썸네일 확대"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            onChange={(e) => {
              const z = Number(e.target.value);
              setZoom(z);
              if (z <= 1) setPan({ x: 0, y: 0 });
            }}
            onPointerUp={() => void save()}
            onKeyUp={() => void save()}
            className="min-w-0 flex-1 accent-[var(--color-accent)]"
          />
          {zoom.toFixed(1)}배
        </label>
        {zoom > 1 ? <p className="text-[11px] text-faint">화면을 끌어서 위치를 옮겨요</p> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-3">
        <p className="text-xs text-muted">바를 움직여 썸네일로 쓸 화면을 고르세요. 손을 놓으면 바로 그 화면이 썸네일이 돼요. 왼쪽 「확대」로 키우고 화면을 끌어 위치를 옮길 수 있어요.</p>
        <input
          type="range"
          aria-label="썸네일 화면 위치"
          min={0}
          max={Math.max(0.1, total - 0.05)}
          step={0.03}
          value={time}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTime(t);
            const next = segments.find((s) => t < s.from + s.len) ?? segments.at(-1)!;
            // 같은 클립 안에서는 바로 그 화면으로 (다른 클립이면 불러온 뒤 onLoadedMetadata 가 맞춘다)
            if (next === seg && next.shot.videoSrc && videoRef.current) videoRef.current.currentTime = clipTime(next, t - next.from);
          }}
          onPointerUp={() => void save()}
          onKeyUp={() => void save()}
          className="w-full accent-[var(--color-accent)]"
        />
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
          <span>
            {time.toFixed(1)}초 / {total.toFixed(1)}초
          </span>
          {saving ? <span className="font-semibold text-accent">썸네일로 넣는 중…</span> : frameOn ? <span className="font-semibold text-accent">이 화면이 썸네일이에요</span> : null}
          {frameOn && !saving ? (
            <button type="button" onClick={() => void backToFirst()} className="underline">
              처음(첫 장면 사진)으로
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
