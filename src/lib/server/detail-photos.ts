import fs from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import type { Asset, Settings } from "../types";
import { saveImageAsset } from "./assets";
import { extractJson } from "./llm";
import { askVision, type Photo } from "./photo-classify";
import { projectFilePath } from "./store";

/**
 * 메이 12/26 주렁주렁(쿠팡 입장권): 쿠팡 대표 사진이 홍보 그림 1장뿐이라 장면 5개가 전부 같은 사진이었다.
 * 그런데 쿠팡 상세 설명(판매자가 올린 긴 그림)에는 실제 사진이 20장 넘게 들어 있다 → 사진 칸만 AI로 찾아 잘라 쓴다.
 * 블로그 사진은 저작권 때문에 쓰지 않는다(메이 규칙) — 여기는 쿠팡 판매 페이지에 올라온 판매자 사진만.
 */
const FIND_PHOTOS = `This is one slice of a long product detail image (a sales page). Find every real PHOTOGRAPH in it: a camera photo of a place, animals, people or food.
Do NOT include text boxes, price tables, maps, icons, logos, illustrations, cartoons or characters. Also skip any photo with a title, big text or a logo printed over it (a cover banner).
Give each photo's box tightly around the photo only (no text, no frame, no rounded border, no caption).
Output JSON only: {"photos":[{"box":[ymin,xmin,ymax,xmax]}]} with numbers 0..1000 relative to this slice.`;
const answerSchema = z.object({ photos: z.array(z.object({ box: z.array(z.number()).length(4) })) });

/** Tall slices of the detail image (each about twice as tall as wide), so the AI sees photos large enough. */
function slices(width: number, height: number): Array<{ top: number; height: number }> {
  const step = Math.max(600, Math.round(width * 2));
  const out: Array<{ top: number; height: number }> = [];
  for (let top = 0; top < height; top += step) out.push({ top, height: Math.min(step, height - top) });
  return out;
}

export async function cropDetailPhotos(projectId: string, detail: Asset[], settings: Settings, max: number): Promise<Asset[]> {
  const out: Asset[] = [];
  for (const src of detail) {
    if (out.length >= max) break;
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await fs.readFile(projectFilePath(projectId, src.file)));
    } catch {
      continue;
    }
    const meta = await sharp(bytes).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    // 한 장짜리 작은 배너(가로 그림)는 건너뛴다 — 긴 상세 설명 그림만
    if (!width || height < width * 1.5) continue;
    // 조각마다 AI에 묻는 걸 동시에 4개씩 (메이 12/26 웹에서 하나씩 물으니 2분 넘게 걸렸다)
    const parts = slices(width, height);
    const found: Array<{ part: { top: number; height: number }; piece: Buffer; boxes: number[][] }> = [];
    for (let i = 0; i < parts.length; i += 4) {
      const batch = await Promise.all(
        parts.slice(i, i + 4).map(async (part) => {
          const piece = await sharp(bytes).extract({ left: 0, top: part.top, width, height: part.height }).jpeg({ quality: 92 }).toBuffer();
          const small = await sharp(piece).resize(512, 1024, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
          const photo: Photo = { index: 0, mime: "image/jpeg", data: small.toString("base64") };
          try {
            const boxes = answerSchema.parse(extractJson(await askVision(settings, [photo], FIND_PHOTOS))).photos.map((p) => p.box);
            return { part, piece, boxes };
          } catch {
            return { part, piece, boxes: [] as number[][] };
          }
        }),
      );
      found.push(...batch);
    }
    for (const { part, piece, boxes } of found) {
      for (const [y0, x0, y1, x1] of boxes) {
        if (out.length >= max) break;
        const left = Math.max(0, Math.round((Math.min(x0, x1) / 1000) * width));
        const top = Math.max(0, Math.round((Math.min(y0, y1) / 1000) * part.height));
        const w = Math.min(width - left, Math.round((Math.abs(x1 - x0) / 1000) * width));
        const h = Math.min(part.height - top, Math.round((Math.abs(y1 - y0) / 1000) * part.height));
        // 아주 작은 썸네일(작은 사진 4칸 등)은 영상에 쓰기 어렵다
        if (w < 240 || h < 180) continue;
        // 가장자리 테두리·글자가 조금 들어와도 안 보이게 살짝 안쪽으로
        const pad = Math.round(Math.min(w, h) * 0.04);
        const crop = await sharp(piece)
          .extract({ left: left + pad, top: top + pad, width: w - pad * 2, height: h - pad * 2 })
          .jpeg({ quality: 92 })
          .toBuffer();
        out.push(await saveImageAsset(projectId, crop, "상세 사진"));
      }
    }
  }
  return out;
}
