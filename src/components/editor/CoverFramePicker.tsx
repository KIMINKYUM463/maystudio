"use client";

import { useRef, useState } from "react";
import { toast } from "@/components/toast";
import { buttonClass, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import type { Asset, Project } from "@/lib/types";

/**
 * 메이 12/16 「썸네일 정할 때 사진 말고 영상에 바를 넣어서 '이 장면 쓰기'」: 장면 영상을 바로 훑어 보다가
 * 마음에 드는 한 화면을 커버 배경으로 저장한다. 영상이 없는 장면은 사진 그대로 고른다.
 */
export function CoverFramePicker({
  project,
  choices,
  run,
  onPickPhoto,
}: {
  project: Project;
  choices: Asset[];
  run: <T extends { project: Project }>(action: () => Promise<T>) => Promise<T>;
  onPickPhoto: (asset: Asset, index: number) => void;
}) {
  const frameOn = Boolean(project.style.coverFrameFile);
  const [selectedId, setSelectedId] = useState<string | null>(project.style.coverAssetId ?? choices[0]?.id ?? null);
  const selected = choices.find((a) => a.id === selectedId) ?? choices[0];
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [saving, setSaving] = useState(false);
  const start = selected?.clipStartSec ?? 0;
  const end = selected?.clipEndSec && selected.clipEndSec > start ? Math.min(selected.clipEndSec, duration || selected.clipEndSec) : duration;

  function seek(t: number) {
    setTime(t);
    if (videoRef.current) videoRef.current.currentTime = t;
  }

  async function saveFrame() {
    const video = videoRef.current;
    if (!video || !selected || !video.videoWidth) return;
    setSaving(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")!.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
      if (!blob) throw new Error("화면을 저장하지 못했어요. 다시 눌러 주세요.");
      const form = new FormData();
      form.append("file", blob, "cover.jpg");
      form.append("assetId", selected.id);
      await run(() => api<{ project: Project }>(`/api/projects/${project.id}/cover`, { method: "PUT", body: form }));
      toast.success("이 화면을 커버로 썼어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function backToPhoto() {
    try {
      await run(() => api<{ project: Project }>(`/api/projects/${project.id}/cover`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <div>
      <div className="mt-2 flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="커버 장면">
        {choices.map((asset, i) => {
          const active = selected?.id === asset.id;
          return (
            <button
              key={asset.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`커버 장면 ${i + 1}`}
              onClick={() => {
                setSelectedId(asset.id);
                setDuration(0);
                setTime(asset.clipStartSec ?? 0);
                // 영상이 없는 장면은 사진 그대로 커버가 된다
                if (!asset.videoFile) {
                  if (frameOn) void backToPhoto();
                  onPickPhoto(asset, i);
                }
              }}
              className={cx(
                "relative aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-lg border-2 transition",
                active ? "border-accent ring-2 ring-accent/30" : "border-transparent opacity-80 hover:opacity-100",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={projectFileUrl(project.id, asset.file)} alt="" loading="lazy" className="size-full object-cover" />
              <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[10px] font-bold text-white">{i + 1}</span>
              {asset.videoFile ? <span className="absolute bottom-1 right-1 rounded bg-black/55 px-1 text-[10px] font-bold text-white">▶</span> : null}
            </button>
          );
        })}
      </div>

      {selected?.videoFile ? (
        <div className="mt-3 flex gap-4 rounded-xl border border-line bg-surface-2 p-3">
          <video
            key={selected.videoFile}
            ref={videoRef}
            src={projectFileUrl(project.id, selected.videoFile)}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              setTime(start);
              e.currentTarget.currentTime = start;
            }}
            className="aspect-[9/16] w-28 shrink-0 rounded-lg bg-black object-cover"
          />
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-3">
            <p className="text-xs text-muted">바를 움직여 커버로 쓸 화면을 고르고 「이 장면 쓰기」를 눌러요.</p>
            <input
              type="range"
              aria-label="커버 화면 위치"
              min={start}
              max={Math.max(start + 0.1, end || start + 0.1)}
              step={0.03}
              value={time}
              onChange={(e) => seek(Number(e.target.value))}
              className="w-full accent-[var(--color-accent)]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={saving || !duration} onClick={() => void saveFrame()} className={buttonClass({ variant: "primary", size: "sm" })}>
                {saving ? "저장 중…" : "이 장면 쓰기"}
              </button>
              <span className="text-xs text-muted">{time.toFixed(1)}초</span>
              {frameOn ? (
                <button type="button" onClick={() => void backToPhoto()} className="text-xs text-muted underline">
                  영상 화면 말고 사진으로
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {frameOn ? <p className="mt-2 text-xs font-semibold text-accent">지금 커버는 영상에서 고른 화면이에요.</p> : null}
    </div>
  );
}
