/**
 * Finds the cut points of a reel in the browser (free, a few seconds): steps through the video every 0.1s,
 * draws a tiny grayscale frame and marks a cut where the picture jumps. Gemini guessed cuts 0.3–0.9s off (12/14 test),
 * so the measured times are sent along and it only describes each cut.
 */
/** 28초 릴스 1편 실측(입력 약 16,000토큰 + 출력 약 1,800토큰)을 12/14 콘솔 단가로 계산하면 약 25원. */
export const REF_VIDEO_COST_KRW = 30;

export type CutScan = { duration: number; cuts: number[] };

const STEP = 0.1;
const W = 32;
const H = 56;

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      video.removeEventListener("seeked", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      video.removeEventListener("seeked", done);
      reject(new Error("영상 넘기기가 멈췄어요."));
    }, 5000);
    video.addEventListener("seeked", done);
    video.currentTime = t;
  });
}

function grayOf(ctx: CanvasRenderingContext2D, source: CanvasImageSource): Uint8ClampedArray {
  ctx.drawImage(source, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const gray = new Uint8ClampedArray(W * H);
  for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
  return gray;
}

/** 밝기 16칸 분포가 얼마나 바뀌었나 (0~200). 손이 계속 움직이는 영상은 화소 차이가 늘 커서 컷이 묻히는데, 분포는 장면이 바뀔 때만 크게 바뀐다. */
function histDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const ha = new Array<number>(16).fill(0);
  const hb = new Array<number>(16).fill(0);
  for (let i = 0; i < a.length; i++) {
    ha[a[i] >> 4]++;
    hb[b[i] >> 4]++;
  }
  let d = 0;
  for (let k = 0; k < 16; k++) d += Math.abs(ha[k] - hb[k]);
  return (d / a.length) * 100;
}

function meanDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

export async function scanCuts(file: File, onProgress?: (ratio: number) => void): Promise<CutScan> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  try {
    return await scanDecoded(file, ctx, onProgress);
  } catch (error) {
    // Decoding off-screen (WebCodecs) is fast and is not slowed down in a background tab; older browsers seek instead.
    console.warn("ref-cuts: decoder failed, seeking instead", error);
    return scanBySeeking(file, ctx, onProgress);
  }
}

/** ~2–5s for a 30s reel; a playing <video> is throttled to ~1 frame/s when the tab is hidden (12/14 test). */
async function scanDecoded(file: File, ctx: CanvasRenderingContext2D, onProgress?: (ratio: number) => void): Promise<CutScan> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error("no decodable video track");
    const duration = await input.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("영상 길이를 읽지 못했어요.");
    const times: number[] = [];
    for (let t = 0.05; t < duration - 0.05; t += STEP) times.push(t);
    const sink = new CanvasSink(track, { width: W, height: H, fit: "fill" });
    const diffs: number[] = [];
    const hists: number[] = [];
    const used: number[] = [];
    let prev: Uint8ClampedArray | null = null;
    let i = 0;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      const t = times[i++];
      if (!frame) continue;
      const gray = grayOf(ctx, frame.canvas as CanvasImageSource);
      if (prev) {
        diffs.push(meanDiff(gray, prev));
        hists.push(histDiff(gray, prev));
        used.push(t);
      }
      prev = gray;
      if (i % 10 === 0) onProgress?.(t / duration);
    }
    if (used.length < times.length * 0.8) throw new Error("decoder skipped frames");
    return { duration, cuts: chooseCuts(diffs, hists, used) };
  } finally {
    input.dispose?.();
  }
}

async function scanBySeeking(file: File, ctx: CanvasRenderingContext2D, onProgress?: (ratio: number) => void): Promise<CutScan> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("이 영상을 열지 못했어요. mp4 파일인지 확인해 주세요."));
    });
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("영상 길이를 읽지 못했어요.");
    const diffs: number[] = [];
    const hists: number[] = [];
    const times: number[] = [];
    let prev: Uint8ClampedArray | null = null;
    for (let t = 0.05; t < duration - 0.05; t += STEP) {
      await seek(video, t);
      const gray = grayOf(ctx, video);
      if (prev) {
        diffs.push(meanDiff(gray, prev));
        hists.push(histDiff(gray, prev));
        times.push(t);
      }
      prev = gray;
      onProgress?.(t / duration);
    }
    return { duration, cuts: chooseCuts(diffs, hists, times) };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
  }
}

/**
 * 메이 12/29 웹 시험(스퀴지 릴스): 손이 계속 움직이는 영상은 화소 차이 중간값이 커서(21.8 → 기준 87) 진짜 컷(최대 77)이
 * 하나도 안 잡혀 22초가 컷 1개가 됐다. 그런 영상(중간값×4 > 60)은 밝기 분포 차이로 찾는다.
 */
export function chooseCuts(diffs: number[], hists: number[], times: number[]): number[] {
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return median * 4 > 60 ? pickCuts(hists, times, 3, 8) : pickCuts(diffs, times);
}

/** A cut = a frame jump well above the usual motion around it, at least 0.4s after the last cut. */
export function pickCuts(diffs: number[], times: number[], mult = 4, min = 18): number[] {
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const floor = Math.max(min, median * mult);
  const cuts: number[] = [];
  for (let i = 0; i < diffs.length; i++) {
    const d = diffs[i];
    if (d < floor) continue;
    if (d < (diffs[i - 1] ?? 0) || d < (diffs[i + 1] ?? 0)) continue;
    const t = Math.round((times[i] - STEP / 2) * 10) / 10;
    if (cuts.length && t - cuts[cuts.length - 1] < 0.4) continue;
    cuts.push(t);
  }
  return cuts;
}
