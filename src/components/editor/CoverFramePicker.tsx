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
  const rate = shot.full ? Math.min(1, Math.max(0.85, usable / seg.len)) : Math.min(2, Math.max(0.5, usable / seg.len));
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
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(source, 0, 0);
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
      <div className="relative aspect-[9/16] w-28 shrink-0 overflow-hidden rounded-lg bg-black">
        {seg.shot.videoSrc ? (
          <video
            key={seg.shot.videoSrc}
            ref={videoRef}
            src={seg.shot.videoSrc}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => seekVideo(e.currentTarget)}
            className="size-full object-cover"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img ref={imgRef} src={seg.shot.imageSrc} alt="" className="size-full object-cover" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-3">
        <p className="text-xs text-muted">바를 움직여 썸네일로 쓸 화면을 고르세요. 손을 놓으면 바로 그 화면이 썸네일이 돼요.</p>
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
