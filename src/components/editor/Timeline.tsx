"use client";

import { useEffect, useMemo, useState } from "react";
import { cx } from "@/components/ui";
import { chunksWithSplits, splitsOf, timeChunks } from "@/lib/script/subtitles";
import { BOLD_SUBTITLES } from "@/remotion/SceneView";
import { MAY_SUBTITLE } from "@/remotion/theme";
import { FPS, transitionFramesFor, videoDurationInFrames, type VideoProps } from "@/lib/video/props";

const BASE_PX_PER_SEC = 64;
const TRACK_LABEL_W = 56;

/**
 * Real waveform (메이 12/15 「타임라인에는 진짜 파형으로」): the old bars were made up, so a silent narration still looked fine.
 * Each file is decoded once in the browser; peaks are kept per 10ms and cached by URL.
 */
const PEAK_STEP_SEC = 0.01;
const peakCache = new Map<string, Promise<Float32Array | null>>();
function loadPeaks(src: string): Promise<Float32Array | null> {
  let job = peakCache.get(src);
  if (!job) {
    job = (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) return null;
        const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await res.arrayBuffer());
        const step = Math.max(1, Math.round(audio.sampleRate * PEAK_STEP_SEC));
        const peaks = new Float32Array(Math.ceil(audio.length / step));
        for (let ch = 0; ch < audio.numberOfChannels; ch++) {
          const data = audio.getChannelData(ch);
          for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i]);
            const k = (i / step) | 0;
            if (v > peaks[k]) peaks[k] = v;
          }
        }
        return peaks;
      } catch {
        return null;
      }
    })();
    peakCache.set(src, job);
  }
  return job;
}

function usePeaks(srcs: string[]): Record<string, Float32Array | null> {
  const [peaks, setPeaks] = useState<Record<string, Float32Array | null>>({});
  const key = srcs.join("|");
  useEffect(() => {
    let alive = true;
    for (const src of key ? key.split("|") : []) {
      void loadPeaks(src).then((p) => alive && setPeaks((m) => (src in m ? m : { ...m, [src]: p })));
    }
    return () => {
      alive = false;
    };
  }, [key]);
  return peaks;
}

/** Bars for one scene: each bar covers barPx of the track; past the end of the voice it stays flat. */
function waveBars(peaks: Float32Array, count: number, secPerBar: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const a = Math.floor((i * secPerBar) / PEAK_STEP_SEC);
    const b = Math.max(a + 1, Math.floor(((i + 1) * secPerBar) / PEAK_STEP_SEC));
    let m = 0;
    for (let k = a; k < b && k < peaks.length; k++) m = Math.max(m, peaks[k]);
    return Math.min(1, m / 0.7);
  });
}

type Block = { key: string; from: number; frames: number };

/**
 * Editor timeline: 자막 / 영상 / 소리 tracks laid out on real frame times (scene starts account for
 * transition overlap), a ruler, a playhead that follows the player, and click-to-seek.
 */
export function Timeline({
  props,
  currentFrame,
  onSeek,
  activeScene,
  onSplits,
  playing,
  onTogglePlay,
}: {
  props: VideoProps;
  currentFrame: number;
  onSeek: (frame: number) => void;
  activeScene: string | null;
  /** 메이 12/13 「타임라인에 정지 버튼이 없어서 소리가 계속 나」: play/stop right on the timeline (the player can be scrolled away). */
  playing?: boolean;
  onTogglePlay?: () => void;
  /** 자막 나누기·합치기: words per chunk for a scene; undefined = automatic again. */
  onSplits?: (sceneId: string, splits: number[] | undefined) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [picked, setPicked] = useState<{ sceneId: string; index: number } | null>(null);
  const maxChars = props.style.subtitleStyle === "bold" ? BOLD_SUBTITLES.maxChars : props.style.subtitleStyle === "may" ? MAY_SUBTITLE.maxChars : undefined;
  const pxPerFrame = (BASE_PX_PER_SEC * zoom) / FPS;
  const peaks = usePeaks(props.scenes.flatMap((sc) => (sc.audioSrc ? [sc.audioSrc] : [])));
  const total = videoDurationInFrames(props);
  const overlap = transitionFramesFor(props.style.template);

  const layout = useMemo(() => {
    const scenes = [];
    for (let i = 0, from = 0; i < props.scenes.length; i++) {
      const scene = props.scenes[i];
      // Same split and timing as the video (단어 시간·나누기·합치기 포함).
      const chunks: (Block & { text: string })[] = timeChunks(
        scene.narration || scene.caption.replace(/\n/g, " "),
        scene.durationInFrames,
        maxChars,
        scene.narration ? scene.wordStarts : undefined,
        FPS,
        scene.subtitleSplits,
      ).map((c, k) => ({ key: `${scene.id}-c${k}`, from: from + c.from, frames: c.durationInFrames, text: c.text }));
      // 쇼핑숏폼 컷은 자막 줄에 맞춰 시작한다(영상과 같게) — 똑같이 나누면 칸 자리가 영상과 달랐다 (메이 12/28 「타임라인에 영상 표시가 잘 안 됐네」)
      const starts =
        scene.cutChunks && scene.cutChunks.length === scene.shots.length
          ? scene.cutChunks.map((c, k) => (k === 0 ? 0 : (chunks[Math.min(c, chunks.length - 1)]?.from ?? from) - from))
          : scene.shots.map((_, k) => (k * scene.durationInFrames) / Math.max(1, scene.shots.length));
      const shots: (Block & { src: string; video?: string })[] = scene.shots.map((shot, k) => ({
        key: `${scene.id}-${k}`,
        from: from + starts[k],
        frames: (k < starts.length - 1 ? starts[k + 1] : scene.durationInFrames) - starts[k],
        src: shot.imageSrc,
        // 표지 사진이 없거나 다른 장면이면 그 컷이 쓰는 영상의 첫 화면을 보여 준다
        ...(shot.rate && shot.videoSrc ? { video: `${shot.videoSrc}#t=${(shot.startSec ?? 0).toFixed(2)}` } : {}),
      }));
      scenes.push({ scene, from, frames: scene.durationInFrames, shots, chunks });
      from += scene.durationInFrames - (i < props.scenes.length - 1 ? overlap : 0);
    }
    return scenes;
  }, [props, overlap, maxChars]);

  const width = total * pxPerFrame;
  const seconds = Math.ceil(total / FPS);
  const step = zoom < 0.8 ? 2 : 1;

  function seekFromEvent(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const frame = Math.round((e.clientX - rect.left) / pxPerFrame);
    onSeek(Math.max(0, Math.min(total - 1, frame)));
  }

  const row = "relative h-11";
  return (
    <section aria-label="타임라인" className="rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <p className="text-sm font-bold">
          타임라인
          <span className="tabular ml-2 text-xs font-semibold text-muted">
            {props.scenes.length}개 장면 · {(total / FPS).toFixed(1)}초
          </span>
          {/* 메이 12/20: 수강생이 나누기·합치기 칸을 못 찾음 → 안내 글만 */}
          {onSplits ? <span className="ml-2 text-xs font-medium text-accent">✂️ 자막 칸을 누르면 나누기·합치기</span> : null}
        </p>
        <div className="flex items-center gap-1.5">
          {onTogglePlay ? (
            <button
              type="button"
              aria-label={playing ? "정지" : "재생"}
              onClick={onTogglePlay}
              className={cx(
                "mr-1 flex h-8 items-center gap-1 rounded-full px-3 text-xs font-bold",
                playing ? "bg-danger text-white" : "bg-accent text-white",
              )}
            >
              {playing ? "■ 정지" : "▶ 재생"}
            </button>
          ) : null}
          <button type="button" aria-label="축소" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="flex size-7 items-center justify-center rounded-full border border-line text-muted hover:text-fg">
            −
          </button>
          <span className="tabular w-12 text-center text-xs font-semibold text-muted">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="확대" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} className="flex size-7 items-center justify-center rounded-full border border-line text-muted hover:text-fg">
            +
          </button>
        </div>
      </div>
      <div className="flex">
        <div className="shrink-0 border-r border-line pt-6 text-[11px] font-bold text-muted" style={{ width: TRACK_LABEL_W }}>
          {["자막", "영상", "소리"].map((t) => (
            <div key={t} className="flex h-11 items-center justify-center">
              {t}
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className="relative cursor-pointer select-none" style={{ width: Math.max(width + 24, 100) }} onClick={seekFromEvent}>
            {/* Ruler */}
            <div className="relative h-6 border-b border-line">
              {Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => i * step).map((s) => (
                <span key={s} className="tabular absolute top-1 text-[10px] text-faint" style={{ left: s * FPS * pxPerFrame }}>
                  <span className="absolute -top-1 left-0 h-2 w-px bg-line" />
                  <span className="ml-1">0:{String(s).padStart(2, "0")}</span>
                </span>
              ))}
            </div>
            {/* 자막 */}
            <div className={row}>
              {layout.flatMap((s) =>
                s.chunks.map((c) => (
                  <div
                    key={c.key}
                    title={onSplits ? `${c.text} — 눌러서 나누기·합치기` : c.text}
                    onClick={() => onSplits && s.scene.narration && setPicked({ sceneId: s.scene.id, index: s.chunks.indexOf(c) })}
                    className={cx(
                      picked && picked.sceneId === s.scene.id && s.chunks.indexOf(c) === picked.index && "ring-2 ring-fg/70",
                      "absolute top-1.5 flex h-8 items-center overflow-hidden rounded-md border px-1.5 text-[11px] font-semibold whitespace-nowrap",
                      currentFrame >= c.from && currentFrame < c.from + c.frames
                        ? "border-accent bg-accent text-white"
                        : activeScene === s.scene.id
                          ? "border-accent/40 bg-accent/10 text-accent"
                          : "border-line bg-surface-2 text-fg",
                    )}
                    style={{ left: c.from * pxPerFrame, width: Math.max(2, c.frames * pxPerFrame - 2) }}
                  >
                    {c.text}
                  </div>
                )),
              )}
            </div>
            {/* 영상 */}
            <div className={row}>
              {layout.flatMap((s) =>
                s.shots.map((shot) => (
                  <div
                    key={shot.key}
                    className={cx(
                      "absolute top-1 h-9 overflow-hidden rounded-md border-2 bg-surface-3 bg-cover bg-center",
                      activeScene === s.scene.id ? "border-accent" : "border-white",
                    )}
                    style={{ left: shot.from * pxPerFrame, width: Math.max(2, shot.frames * pxPerFrame - 2), backgroundImage: shot.video ? undefined : `url(${shot.src})` }}
                  >
                    {shot.video ? <video src={shot.video} muted playsInline preload="metadata" className="pointer-events-none h-full w-full object-cover" /> : null}
                  </div>
                )),
              )}
            </div>
            {/* 소리 */}
            <div className={row}>
              {layout.map((s) =>
                s.scene.audioSrc ? (
                  <div
                    key={s.scene.id}
                    className="absolute top-1.5 flex h-8 items-center gap-[2px] overflow-hidden rounded-md border border-accent/30 bg-accent/[0.06] px-1"
                    style={{ left: s.from * pxPerFrame, width: Math.max(2, s.frames * pxPerFrame - 2) }}
                  >
                    {(() => {
                      const p = peaks[s.scene.audioSrc];
                      if (p === undefined) return <span className="text-[10px] text-faint">소리 읽는 중…</span>;
                      if (p === null) return <span className="text-[10px] font-semibold text-danger">소리 파일을 못 읽었어요</span>;
                      const bars = waveBars(p, Math.max(4, Math.floor((s.frames * pxPerFrame) / 4)), 4 / (pxPerFrame * FPS));
                      if (Math.max(...bars) < 0.02) return <span className="text-[10px] font-semibold text-danger">소리가 비어 있어요</span>;
                      return bars.map((h, i) => (
                        <span key={i} className="w-[2px] shrink-0 rounded-full bg-accent/70" style={{ height: `${Math.max(4, h * 100)}%` }} />
                      ));
                    })()}
                  </div>
                ) : null,
              )}
            </div>
            {/* Playhead */}
            <div className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-accent" style={{ left: currentFrame * pxPerFrame }}>
              <span className="absolute -top-0.5 -left-1 size-2.5 rounded-full bg-accent" />
            </div>
          </div>
        </div>
      </div>
      {picked && onSplits ? <SplitPanel props={props} picked={picked} maxChars={maxChars} onSplits={onSplits} onClose={() => setPicked(null)} /> : null}
    </section>
  );
}

/** 자막 나누기·합치기 for the subtitle the user clicked: merge with a neighbour, or cut it between two words. */
function SplitPanel({
  props,
  picked,
  maxChars,
  onSplits,
  onClose,
}: {
  props: VideoProps;
  picked: { sceneId: string; index: number };
  maxChars?: number;
  onSplits: (sceneId: string, splits: number[] | undefined) => void;
  onClose: () => void;
}) {
  const scene = props.scenes.find((s) => s.id === picked.sceneId);
  if (!scene) return null;
  const chunks = chunksWithSplits(scene.narration, maxChars, scene.subtitleSplits);
  const i = Math.min(picked.index, chunks.length - 1);
  const splits = splitsOf(chunks);
  const words = chunks[i]?.split(" ") ?? [];
  const merge = (with_: number) => {
    const a = Math.min(i, with_);
    const next = [...splits];
    next.splice(a, 2, splits[a] + splits[a + 1]);
    onSplits(scene.id, next);
  };
  const cut = (after: number) => {
    const next = [...splits];
    next.splice(i, 1, after, splits[i] - after);
    onSplits(scene.id, next);
  };
  const chip = "rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-fg transition hover:border-accent disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-2 px-4 py-3">
      <span className="text-xs font-bold text-muted">자막 {i + 1}/{chunks.length}</span>
      <button type="button" className={chip} disabled={i === 0} onClick={() => merge(i - 1)}>
        ← 앞 자막과 합치기
      </button>
      <button type="button" className={chip} disabled={i >= chunks.length - 1} onClick={() => merge(i + 1)}>
        뒤 자막과 합치기 →
      </button>
      {words.length > 1 ? (
        <span className="flex flex-wrap items-center gap-1 text-xs text-muted">
          나누기:
          {words.map((w, k) => (
            <span key={k} className="flex items-center gap-1">
              <span className="rounded bg-surface px-1.5 py-0.5 font-semibold text-fg">{w}</span>
              {k < words.length - 1 ? (
                <button type="button" aria-label={`${w} 뒤에서 나누기`} title="여기서 나누기" onClick={() => cut(k + 1)} className="rounded-full border border-dashed border-accent/50 px-1.5 text-accent hover:bg-accent/10">
                  ✂
                </button>
              ) : null}
            </span>
          ))}
        </span>
      ) : null}
      {scene.subtitleSplits ? (
        <button type="button" className={chip} onClick={() => onSplits(scene.id, undefined)}>
          이 장면 자동으로 되돌리기
        </button>
      ) : null}
      <button type="button" onClick={onClose} className="ml-auto text-xs font-semibold text-muted hover:text-fg">
        닫기
      </button>
    </div>
  );
}
