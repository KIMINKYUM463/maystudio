/**
 * 소스 장면을 사진으로 (메이 12/27 「자막과 동작 맞추기」): 영상째로 보내면 제미나이가 구간 시간을 0.5~1초씩 놓치고
 * 긴 장면(최대 9초)을 한 줄로 뭉뚱그려 「붓는 장면」이라 적힌 곳에 「블록 든 손」이 나왔다.
 * → 2.4초보다 긴 장면은 약 2초 조각으로 나누고, 조각마다 처음·가운데·끝 3장을 작게 뽑아 보낸다(무료, 브라우저).
 */
export type ScenePieces = { pieces: Array<[number, number]>; frames: string[][] };

const W = 216;
const H = 384;
const MAX_PIECE = 2.4;
const MAX_PIECES = 40;

export function scenePieces(cuts: number[], duration: number): Array<[number, number]> {
  const b = [0, ...cuts.filter((t) => t > 0.15 && t < duration - 0.15), duration];
  const segs = b.slice(0, -1).map((s, i) => [s, b[i + 1]] as [number, number]);
  // 0.4초 아래 조각은 앞 장면에 붙인다 (서버 splitShopSource 와 같은 규칙)
  const merged = segs.reduce<Array<[number, number]>>((acc, seg) => {
    const last = acc[acc.length - 1];
    if (last && seg[1] - seg[0] < 0.4) last[1] = seg[1];
    else acc.push([...seg]);
    return acc;
  }, []);
  const out: Array<[number, number]> = [];
  for (const [s, e] of merged) {
    const n = e - s > MAX_PIECE ? Math.ceil((e - s) / 2) : 1;
    for (let k = 0; k < n; k++) out.push([s + ((e - s) * k) / n, s + ((e - s) * (k + 1)) / n]);
  }
  return out.slice(0, MAX_PIECES).map(([s, e]) => [Math.round(s * 100) / 100, Math.round(e * 100) / 100]);
}

export async function sceneFrames(file: Blob, cuts: number[], duration: number): Promise<ScenePieces> {
  const pieces = scenePieces(cuts, duration);
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error("이 영상은 브라우저에서 읽지 못해요.");
    const times = pieces.flatMap(([s, e]) => [s + (e - s) * 0.15, (s + e) / 2, e - (e - s) * 0.15]);
    const sink = new CanvasSink(track, { width: W, height: H, fit: "contain" });
    const flat: string[] = [];
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (!frame) {
        flat.push("");
        continue;
      }
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, W, H);
      flat.push(canvas.toDataURL("image/jpeg", 0.7).split(",")[1] ?? "");
    }
    return { pieces, frames: pieces.map((_, i) => flat.slice(i * 3, i * 3 + 3).filter(Boolean)) };
  } finally {
    input.dispose?.();
  }
}

/** 시간마다 화면 한 장(jpeg base64) — 안 맞는 컷 검사용. 못 뽑으면 빈 글자. */
export async function framesAt(file: Blob, times: number[]): Promise<string[]> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return times.map(() => "");
    const sink = new CanvasSink(track, { width: W, height: H, fit: "contain" });
    const out: string[] = [];
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (!frame) {
        out.push("");
        continue;
      }
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, W, H);
      out.push(canvas.toDataURL("image/jpeg", 0.7).split(",")[1] ?? "");
    }
    return out;
  } finally {
    input.dispose?.();
  }
}
