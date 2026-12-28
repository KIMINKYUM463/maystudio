/**
 * 레퍼 원본 찾기 — 브라우저에서 무료로: 레퍼는 1초마다, 소스는 0.25초마다 아주 작은 색 그림(36×64)을 뽑아
 * src/lib/shop/match.ts 로 대조한다(키트 may_src_match.py 와 같은 계산).
 */
import { MATCH_H, MATCH_W, matchFrames, type TinyFrame } from "@/lib/shop/match";

export async function tinyFrames(file: Blob, step: number, maxSec = 90): Promise<{ frames: TinyFrame[]; times: number[] }> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const canvas = document.createElement("canvas");
  canvas.width = MATCH_W;
  canvas.height = MATCH_H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error("이 영상은 브라우저에서 읽지 못해요.");
    const duration = Math.min(maxSec, await input.computeDuration());
    const want: number[] = [];
    for (let t = step / 2; t < duration; t += step) want.push(t);
    const sink = new CanvasSink(track, { width: MATCH_W, height: MATCH_H, fit: "cover" });
    const frames: TinyFrame[] = [];
    const times: number[] = [];
    let i = 0;
    for await (const frame of sink.canvasesAtTimestamps(want)) {
      const t = want[i++];
      if (!frame) continue;
      ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, MATCH_W, MATCH_H);
      const px = ctx.getImageData(0, 0, MATCH_W, MATCH_H).data;
      const f = new Float32Array(MATCH_W * MATCH_H * 3);
      for (let p = 0; p < MATCH_W * MATCH_H; p++) {
        f[p * 3] = px[p * 4];
        f[p * 3 + 1] = px[p * 4 + 1];
        f[p * 3 + 2] = px[p * 4 + 2];
      }
      frames.push(f);
      times.push(Math.round(t * 100) / 100);
    }
    return { frames, times };
  } finally {
    input.dispose?.();
  }
}

/** 레퍼 그림은 한 번만 뽑아 둔다(소스 여러 개를 이어서 대조). */
const refCache = new Map<string, Promise<TinyFrame[]>>();

export async function matchSourceToRef(refKey: string, ref: () => Promise<Blob>, src: Blob, bands: Array<[number, number]>) {
  if (!refCache.has(refKey)) refCache.set(refKey, ref().then((b) => tinyFrames(b, 1, 120)).then((r) => r.frames));
  const refFrames = await refCache.get(refKey)!;
  const s = await tinyFrames(src, 0.25);
  return matchFrames(refFrames, s.frames, s.times, bands);
}

/** 정한 시각들의 아주 작은 색 그림 (이어진 장면 찾기용). 못 뽑은 시각은 null. */
export async function tinyAt(file: Blob, times: number[]): Promise<Array<TinyFrame | null>> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const canvas = document.createElement("canvas");
  canvas.width = MATCH_W;
  canvas.height = MATCH_H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return times.map(() => null);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return times.map(() => null);
    const sink = new CanvasSink(track, { width: MATCH_W, height: MATCH_H, fit: "cover" });
    const out: Array<TinyFrame | null> = [];
    for await (const frame of sink.canvasesAtTimestamps(times.map((t) => Math.max(0, t)))) {
      if (!frame) {
        out.push(null);
        continue;
      }
      ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, MATCH_W, MATCH_H);
      const px = ctx.getImageData(0, 0, MATCH_W, MATCH_H).data;
      const f = new Float32Array(MATCH_W * MATCH_H * 3);
      for (let q = 0; q < MATCH_W * MATCH_H; q++) {
        f[q * 3] = px[q * 4];
        f[q * 3 + 1] = px[q * 4 + 1];
        f[q * 3 + 2] = px[q * 4 + 2];
      }
      out.push(f);
    }
    return out;
  } finally {
    input.dispose?.();
  }
}

/** 두 그림이 얼마나 같은지 0~100 (같은 촬영의 이어진 화면은 95 안팎, 다른 장면은 85 아래). */
export function tinySame(a: TinyFrame, b: TinyFrame): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return 100 - d / a.length / 2.55;
}
