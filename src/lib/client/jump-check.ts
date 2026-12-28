/**
 * 컷 안에서 화면이 튀는 곳 찾기 (메이 12/27 「영상 중간에 튀는 장면 잡는 것도 해야 해」, 키트 ⑨ 깜박임 검사).
 * 장면 나누기는 0.1초 간격이라 1~2프레임 번쩍·작은 장면 전환을 놓친다 → 컷에 쓰는 장면만 프레임마다(30fps) 다시 본다.
 * 브라우저에서 디코딩하니 무료다.
 */
const W = 32;
const H = 56;
const FPS = 30;

function gray(ctx: CanvasRenderingContext2D, source: CanvasImageSource): Uint8ClampedArray {
  ctx.drawImage(source, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const g = new Uint8ClampedArray(W * H);
  for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
  return g;
}

function diff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** 멈춘 화면(사진 넘기기 영상의 한 장 등): 프레임 사이 평균 변화가 이보다 작으면 영상이 아니라 사진이다 (메이 12/27 「왜 이미지야」 — 0.07). */
export const STILL_MOTION = 0.4;

/** 한 영상의 여러 구간에서 튀는 시각(초)과 평균 움직임을 구간마다 돌려준다. */
export async function findJumps(file: Blob, ranges: Array<[number, number]>): Promise<Array<{ jumps: number[]; motion: number }>> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error("영상을 읽지 못했어요.");
    const duration = await input.computeDuration();
    const sink = new CanvasSink(track, { width: W, height: H, fit: "fill" });
    const all: Array<{ frames: Uint8ClampedArray[]; used: number[] }> = [];
    for (const [a, b] of ranges) {
      const times: number[] = [];
      for (let t = Math.max(0, a); t < Math.min(duration, b); t += 1 / FPS) times.push(t);
      const frames: Uint8ClampedArray[] = [];
      const used: number[] = [];
      let i = 0;
      for await (const f of sink.canvasesAtTimestamps(times)) {
        const t = times[i++];
        if (!f) continue;
        frames.push(gray(ctx, f.canvas as CanvasImageSource));
        used.push(t);
      }
      all.push({ frames, used });
    }
    // 영상 전체의 보통 움직임 — 장면 하나가 통째로 빠른 몽타주면 그 장면 중간값만으로는 기준이 너무 높아진다
    const every = all.flatMap(({ frames }) => frames.slice(1).map((f, i) => diff(f, frames[i]))).sort((x, y) => x - y);
    const overall = every[Math.floor(every.length / 2)];
    return all.map(({ frames, used }) => {
      const d = frames.slice(1).map((f, i) => diff(f, frames[i]));
      const jumps = pickJumps(frames, used, overall);
      // 튀는 프레임은 빼고 잰 보통 움직임
      const calm = d.filter((x) => x < 14);
      return { jumps, motion: calm.length ? calm.reduce((a, b) => a + b, 0) / calm.length : 0 };
    });
  } finally {
    input.dispose?.();
  }
}

/** 튐 = 주변 움직임보다 훨씬 큰 변화(장면 전환), 또는 1~2프레임만 다른 화면이 끼었다 돌아옴(번쩍). */
export function pickJumps(frames: Uint8ClampedArray[], times: number[], overallMedian?: number): number[] {
  if (frames.length < 3) return [];
  const d = frames.slice(1).map((f, i) => diff(f, frames[i]));
  const sorted = [...d].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  // 빠르게 이어 붙인 영상(0.1~0.3초마다 화면 바뀜)은 움직임 중간값도 커서 ×5 로는 다 놓쳤다(12/27 커피 영상) → ×2.5
  const floor = Math.max(14, Math.min(median, overallMedian ?? median) * 2.5);
  const jumps: number[] = [];
  for (let i = 0; i < d.length; i++) {
    if (d[i] < floor) continue;
    if (d[i] < (d[i - 1] ?? 0) || d[i] < (d[i + 1] ?? 0)) continue;
    const t = Math.round(((times[i] + times[i + 1]) / 2) * 100) / 100;
    if (!jumps.length || t - jumps[jumps.length - 1] > 0.15) jumps.push(t);
  }
  return jumps;
}
