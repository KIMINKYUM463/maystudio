import sharp from "sharp";

/**
 * 메이 12/14 수강생: a hanok photo came back as a completely different place (a stone lodge with a pool and a lake) —
 * the model drew from the words alone. A season image keeps the photo's layout, so its light/dark pattern still
 * matches the photo it was made from (12/14 measured: real season images ≥ 0.30, the student's case -0.02).
 */
export const MIN_LAYOUT_MATCH = 0.15;

async function layout(bytes: Buffer): Promise<number[]> {
  const raw = await sharp(bytes).rotate().resize(36, 64, { fit: "fill" }).grayscale().raw().toBuffer();
  return Array.from(raw);
}

/** Pearson correlation of two small grayscale thumbnails (1 = same layout, ~0 = unrelated picture). */
export async function layoutMatch(original: Buffer, result: Buffer): Promise<number> {
  const [a, b] = await Promise.all([layout(original), layout(result)]);
  const n = Math.min(a.length, b.length);
  const ma = a.slice(0, n).reduce((s, x) => s + x, 0) / n;
  const mb = b.slice(0, n).reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 1;
}

/** The real type of an image from its first bytes (a PNG/WebP sent as "image/jpeg" can be ignored by the model). */
export function imageMime(bytes: Buffer): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (bytes.subarray(4, 12).toString("latin1").startsWith("ftypavif")) return "image/avif";
  return "image/jpeg";
}
