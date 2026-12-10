import fs from "node:fs/promises";
import sharp from "sharp";
import { applyPhotoClasses } from "../photo-groups";
import type { Asset, Project, Settings } from "../types";
import { classifyPhotos } from "./photo-classify";
import { projectFilePath } from "./store";

/**
 * Listings put the exterior, lobby and lockers first, so "the first 20 photos" often missed the rooms the reel sells.
 * Here every listing photo is downloaded, the AI names and ranks them (water → signature → room → other, best first),
 * near-duplicates are dropped, and only the best `limit` stay. The rest are deleted from disk.
 */
export async function pickBestPhotos(projectId: string, assets: Asset[], limit: number, settings: Settings): Promise<Asset[]> {
  if (assets.length <= limit) return assets;
  let ranked = assets;
  try {
    const classes = await classifyPhotos({ id: projectId, assets } as unknown as Project, settings);
    ranked = applyPhotoClasses(assets, classes);
  } catch (error) {
    console.error("[photo-pick] classify failed, keeping listing order", error);
  }
  const kept: Asset[] = [];
  const hashes: string[] = [];
  for (const asset of ranked) {
    if (kept.length >= limit) break;
    const hash = await averageHash(projectFilePath(projectId, asset.file)).catch(() => null);
    if (hash !== null && hashes.some((h) => hamming(h, hash) <= 6)) continue; // same shot uploaded twice
    kept.push(asset);
    if (hash !== null) hashes.push(hash);
  }
  const keepIds = new Set(kept.map((a) => a.id));
  await Promise.all(
    assets
      .filter((a) => !keepIds.has(a.id))
      .flatMap((a) => [a.file, a.videoFile].filter((f): f is string => Boolean(f)))
      .map((file) => fs.rm(projectFilePath(projectId, file), { force: true })),
  );
  return kept;
}

/** 8×8 grayscale average hash: equal-looking photos (re-uploads, slight crops) differ in only a few bits. */
async function averageHash(file: string): Promise<string> {
  const pixels = await sharp(file).grayscale().resize(8, 8, { fit: "fill" }).raw().toBuffer();
  const mean = pixels.reduce((s, v) => s + v, 0) / pixels.length;
  return Array.from(pixels, (v) => (v >= mean ? "1" : "0")).join("");
}

function hamming(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}
