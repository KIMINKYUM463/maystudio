// 웹사이트판: sharp(서버용 사진 도구) 대신 브라우저 canvas로 같은 일을 한다 (메이 12/12 「우리가 고칠 수 없는 문제야?」).
// 서버 코드가 실제로 쓰는 만큼만: rotate · resize(inside/fill/cover, nearest) · extract · grayscale · raw · composite ·
// jpeg/png/webp/toFormat · metadata · toBuffer. 사진 방향(EXIF)은 createImageBitmap이 알아서 바로 세운다.
import { Buffer } from "buffer";

type Input = Uint8Array | ArrayBuffer;
type Format = "jpeg" | "png" | "webp";
type Op =
  | { kind: "resize"; width?: number; height?: number; fit: string; nearest: boolean }
  | { kind: "extract"; left: number; top: number; width: number; height: number }
  | { kind: "composite"; items: { input: Input; left?: number; top?: number }[] };

function formatOf(bytes: Uint8Array): Format {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "webp";
  return "jpeg";
}

const toBytes = (input: Input) => (input instanceof Uint8Array ? input : new Uint8Array(input));

async function decode(input: Input): Promise<ImageBitmap> {
  const bytes = toBytes(input);
  try {
    return await createImageBitmap(new Blob([bytes as BlobPart]));
  } catch {
    throw new Error("사진을 읽지 못했어요.");
  }
}

type Surface = { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D };
function surface(width: number, height: number): Surface {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const ctx = canvas.getContext("2d")!;
  return { canvas, ctx };
}


/**
 * Draws src (sx,sy,sw,sh) into a new w×h surface. Big shrinks go down by halves first: one canvas step from 1920 px to
 * 8 px samples only a few pixels, while sharp averages the whole area (the 8×8 duplicate-photo check came out different).
 */
function scaled(src: OffscreenCanvas, sx: number, sy: number, sw: number, sh: number, w: number, h: number, nearest: boolean): Surface {
  let cur = src;
  let [x, y, cw, ch] = [sx, sy, sw, sh];
  if (!nearest) {
    while (cw / 2 >= w && ch / 2 >= h && cw > 1 && ch > 1) {
      const half = surface(cw / 2, ch / 2);
      half.ctx.imageSmoothingQuality = "high";
      half.ctx.drawImage(cur, x, y, cw, ch, 0, 0, half.canvas.width, half.canvas.height);
      cur = half.canvas;
      [x, y, cw, ch] = [0, 0, half.canvas.width, half.canvas.height];
    }
  }
  const next = surface(w, h);
  next.ctx.imageSmoothingEnabled = !nearest;
  next.ctx.imageSmoothingQuality = "high";
  next.ctx.drawImage(cur, x, y, cw, ch, 0, 0, next.canvas.width, next.canvas.height);
  return next;
}

/*
 * JPG/PNG encoding runs in a small background worker: on the page itself Chrome holds every canvas encode for about a
 * second whatever the size (measured 12/12: 8×8 → 1008 ms, 1920×1280 in a worker → 11 ms). Same encoder, same pixels.
 */
const ENCODER_SRC = `onmessage = async (e) => {
  const { id, bitmap, type, quality } = e.data;
  try {
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    c.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    postMessage({ id, blob: await c.convertToBlob({ type, quality }) });
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};`;
let encoder: Worker | null | undefined;
let encodeSeq = 0;
const encodeWaiting = new Map<number, (r: { blob?: Blob; error?: string }) => void>();
function encoderWorker(): Worker | null {
  if (encoder !== undefined) return encoder;
  try {
    encoder = new Worker(URL.createObjectURL(new Blob([ENCODER_SRC], { type: "text/javascript" })));
    encoder.onmessage = (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
      encodeWaiting.get(e.data.id)?.(e.data);
      encodeWaiting.delete(e.data.id);
    };
    encoder.onerror = () => {
      for (const done of encodeWaiting.values()) done({ error: "encoder stopped" });
      encodeWaiting.clear();
      encoder = null;
    };
  } catch {
    encoder = null;
  }
  return encoder;
}
async function encode(canvas: OffscreenCanvas, type: string, quality: number): Promise<Blob> {
  const worker = encoderWorker();
  if (worker) {
    const bitmap = await createImageBitmap(canvas);
    const id = ++encodeSeq;
    const result = await new Promise<{ blob?: Blob; error?: string }>((resolve) => {
      encodeWaiting.set(id, resolve);
      worker.postMessage({ id, bitmap, type, quality }, [bitmap]);
    });
    if (result.blob) return result.blob;
  }
  return canvas.convertToBlob({ type, quality }); // slower, same result
}

class WebSharp {
  private ops: Op[] = [];
  private gray = false;
  private out: { format: Format | "raw"; quality: number } | null = null;

  constructor(private readonly input: Input) {}

  rotate() {
    return this;
  }
  resize(width?: number | { width?: number; height?: number }, height?: number, options: { fit?: string; kernel?: string } = {}) {
    const w = typeof width === "object" ? width.width : width;
    const h = typeof width === "object" ? width.height : height;
    this.ops.push({ kind: "resize", width: w, height: h, fit: options.fit ?? "cover", nearest: options.kernel === "nearest" });
    return this;
  }
  extract(region: { left: number; top: number; width: number; height: number }) {
    this.ops.push({ kind: "extract", ...region });
    return this;
  }
  grayscale() {
    this.gray = true;
    return this;
  }
  greyscale() {
    return this.grayscale();
  }
  composite(items: { input: Input; left?: number; top?: number }[]) {
    this.ops.push({ kind: "composite", items });
    return this;
  }
  raw() {
    this.out = { format: "raw", quality: 0 };
    return this;
  }
  jpeg(options: { quality?: number } = {}) {
    this.out = { format: "jpeg", quality: options.quality ?? 80 };
    return this;
  }
  png() {
    this.out = { format: "png", quality: 100 };
    return this;
  }
  webp(options: { quality?: number } = {}) {
    this.out = { format: "webp", quality: options.quality ?? 80 };
    return this;
  }
  toFormat(format: string, options: { quality?: number } = {}) {
    return format === "png" ? this.png() : format === "webp" ? this.webp(options) : this.jpeg(options);
  }

  async metadata(): Promise<{ width: number; height: number; format: Format }> {
    const bitmap = await decode(this.input);
    const meta = { width: bitmap.width, height: bitmap.height, format: formatOf(toBytes(this.input)) };
    bitmap.close();
    return meta;
  }

  private async render(): Promise<Surface> {
    const bitmap = await decode(this.input);
    let cur = surface(bitmap.width, bitmap.height);
    cur.ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    for (const op of this.ops) {
      const W = cur.canvas.width;
      const H = cur.canvas.height;
      if (op.kind === "extract") {
        const next = surface(op.width, op.height);
        next.ctx.drawImage(cur.canvas, op.left, op.top, op.width, op.height, 0, 0, op.width, op.height);
        cur = next;
      } else if (op.kind === "resize") {
        const tw = op.width ?? Math.round((W * (op.height ?? H)) / H);
        const th = op.height ?? Math.round((H * (op.width ?? W)) / W);
        let next: Surface;
        if (op.fit === "fill") next = scaled(cur.canvas, 0, 0, W, H, tw, th, op.nearest);
        else if (op.fit === "inside" || op.fit === "contain") {
          const s = Math.min(tw / W, th / H);
          next = scaled(cur.canvas, 0, 0, W, H, Math.round(W * s), Math.round(H * s), op.nearest);
        } else {
          // cover: fill the box, cut the overflow from the centre
          const s = Math.max(tw / W, th / H);
          const sw = tw / s;
          const sh = th / s;
          next = scaled(cur.canvas, (W - sw) / 2, (H - sh) / 2, sw, sh, tw, th, op.nearest);
        }
        cur = next;
      } else {
        for (const item of op.items) {
          const overlay = await decode(item.input);
          cur.ctx.drawImage(overlay, item.left ?? 0, item.top ?? 0);
          overlay.close();
        }
      }
    }
    return cur;
  }

  async toBuffer(): Promise<Buffer> {
    const { canvas, ctx } = await this.render();
    const out = this.out ?? { format: formatOf(toBytes(this.input)), quality: 92 };
    if (out.format === "raw" || this.gray) {
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (out.format === "raw") {
        const channels = this.gray ? 1 : 3;
        const pixels = new Uint8Array(canvas.width * canvas.height * channels);
        for (let i = 0, j = 0; i < data.length; i += 4) {
          if (this.gray) pixels[j++] = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
          else {
            pixels[j++] = data[i];
            pixels[j++] = data[i + 1];
            pixels[j++] = data[i + 2];
          }
        }
        return Buffer.from(pixels);
      }
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.round(0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
    }
    const blob = await encode(canvas, `image/${out.format}`, out.quality / 100);
    return Buffer.from(await blob.arrayBuffer());
  }
}

export default function sharp(input: Input) {
  return new WebSharp(input);
}
