/**
 * 웹사이트판 글자 지우기용 영상 다듬기 (메이 12/29 「vmake 자막제거 넣어」): 설치판은 ffmpeg 로 하던 일을 브라우저(WebCodecs)로 한다.
 * - joinSegments: 컷마다 쓰는 구간을 1080×1920·30fps 로 잘라 한 파일로 잇는다(프레임 수를 정확히 맞춰 Vmake 에 한 번만 보낸다).
 * - splitByFrames: 받은 지운 영상을 프레임 수대로 다시 잘라 컷마다 mp4 + 첫 화면 jpg 로 돌려준다.
 */

const W = 1080;
const H = 1920;
export const ERASE_FPS = 30;

export type JoinSeg = { data: Uint8Array; start: number; frames: number };

type Bunny = typeof import("mediabunny");

async function newOutput(m: Bunny) {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이 브라우저에서는 영상을 다듬을 수 없어요.");
  const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: "in-memory" }), target: new m.BufferTarget() });
  const source = new m.CanvasSource(canvas, { codec: "avc", bitrate: 8_000_000, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: ERASE_FPS });
  await output.start();
  return { canvas, ctx, output, source };
}

function blobOf(data: Uint8Array): Blob {
  return new Blob([Uint8Array.prototype.slice.call(data).buffer as ArrayBuffer], { type: "video/mp4" });
}

/** 한 파일에서 start 초부터 frames 장을 30fps 로 뽑아 그린다 (화면 꽉 채우게 가운데 맞춤). */
async function drawFrames(
  m: Bunny,
  data: Uint8Array,
  start: number,
  frames: number,
  each: (canvas: CanvasImageSource) => Promise<void>,
): Promise<void> {
  const input = new m.Input({ source: new m.BlobSource(blobOf(data)), formats: m.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("영상 화면을 찾지 못했어요.");
    const sink = new m.CanvasSink(track, { width: W, height: H, fit: "cover", poolSize: 2 });
    const first = await track.getFirstTimestamp();
    const times = Array.from({ length: frames }, (_, i) => Math.max(first, start + (i + 0.5) / ERASE_FPS));
    let last: CanvasImageSource | null = null;
    for await (const w of sink.canvasesAtTimestamps(times)) {
      if (w) last = w.canvas;
      if (!last) throw new Error("영상 화면을 읽지 못했어요.");
      await each(last);
    }
  } finally {
    input.dispose();
  }
}

export async function joinSegments(segs: JoinSeg[]): Promise<Uint8Array> {
  const m = await import("mediabunny");
  const { ctx, output, source } = await newOutput(m);
  let n = 0;
  for (const s of segs) {
    await drawFrames(m, s.data, s.start, s.frames, async (img) => {
      ctx.drawImage(img, 0, 0, W, H);
      await source.add(n / ERASE_FPS, 1 / ERASE_FPS);
      n += 1;
    });
  }
  source.close();
  await output.finalize();
  return new Uint8Array(output.target.buffer!);
}

/** 영상의 프레임 수 (30fps 로 다시 만든 파일 기준) */
export async function frameCountOf(data: Uint8Array): Promise<number> {
  const m = await import("mediabunny");
  const input = new m.Input({ source: new m.BlobSource(blobOf(data)), formats: m.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return 0;
    const stats = await track.computePacketStats();
    return stats.packetCount;
  } finally {
    input.dispose();
  }
}

/** 영상 길이를 30fps 프레임 수로 (Vmake 가 fps 를 바꿔 돌려줘도 길이로 맞춰 본다) */
export async function durationFrames(data: Uint8Array): Promise<number> {
  const m = await import("mediabunny");
  const input = new m.Input({ source: new m.BlobSource(blobOf(data)), formats: m.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return 0;
    return Math.round(((await track.computeDuration()) - (await track.getFirstTimestamp())) * ERASE_FPS);
  } finally {
    input.dispose();
  }
}

/** 영상의 첫 화면을 원래 크기 JPEG 로 (웹판 4K 썸네일 — 4K 영상 0번 화면 = 커버) */
export async function firstFrameJpeg(data: Blob, quality = 0.92): Promise<Blob | null> {
  const m = await import("mediabunny");
  const input = new m.Input({ source: new m.BlobSource(data), formats: m.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const sink = new m.CanvasSink(track, { poolSize: 1 });
    const frame = await sink.getCanvas(await track.getFirstTimestamp());
    if (!frame) return null;
    const c = frame.canvas;
    if (c instanceof OffscreenCanvas) return await c.convertToBlob({ type: "image/jpeg", quality });
    return await new Promise<Blob | null>((ok) => (c as HTMLCanvasElement).toBlob(ok, "image/jpeg", quality));
  } finally {
    input.dispose();
  }
}

export async function splitByFrames(data: Uint8Array, counts: number[]): Promise<Array<{ mp4: Uint8Array; jpg: Uint8Array | null }>> {
  const m = await import("mediabunny");
  const out: Array<{ mp4: Uint8Array; jpg: Uint8Array | null }> = [];
  let at = 0;
  for (const frames of counts) {
    const { canvas, ctx, output, source } = await newOutput(m);
    let n = 0;
    let jpg: Uint8Array | null = null;
    await drawFrames(m, data, at / ERASE_FPS, frames, async (img) => {
      ctx.drawImage(img, 0, 0, W, H);
      if (n === 3) jpg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
      await source.add(n / ERASE_FPS, 1 / ERASE_FPS);
      n += 1;
    });
    source.close();
    await output.finalize();
    out.push({ mp4: new Uint8Array(output.target.buffer!), jpg });
    at += frames;
  }
  return out;
}
