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
  // With the priciest room's own photos (label "객실: …"), other rooms' shots are left out (메이 2026-12-10).
  const roomOnly = assets.some((a) => a.label.startsWith("객실: "));
  if (assets.length <= limit && !roomOnly) return assets;
  let ranked = assets;
  try {
    const classes = await classifyPhotos({ id: projectId, assets } as unknown as Project, settings);
    ranked = applyPhotoClasses(assets, classes);
  } catch (error) {
    console.error("[photo-pick] classify failed, keeping listing order", error);
  }
  const kept: Asset[] = [];
  const hashes: string[] = [];
  // Listings with many room types bring dozens of near-identical room shots (메이 2026-12-10 "방까지 들어가면 사진이 너무 많아").
  // Keep the best few rooms and only a couple of lobby/corridor shots, so views, water and signature sights get the slots.
  const CAP: Partial<Record<NonNullable<Asset["group"]>, number>> = { room: 6, other: 2 };
  const used: Record<string, number> = {};
  for (const asset of ranked) {
    if (kept.length >= limit) break;
    if (roomOnly && asset.group === "room" && !asset.label.startsWith("객실: ")) continue;
    const cap = asset.group ? CAP[asset.group] : undefined;
    if (cap !== undefined && (used[asset.group!] ?? 0) >= cap && !(asset.group === "room" && asset.label.startsWith("객실: "))) continue;
    // Cups, cutlery and other close-ups that sell nothing (scored 1~2) stay out.
    if (asset.group === "other" && /컵|잔|소품|어메니티|식기|수건|타월/.test(asset.label)) continue;
    const hash = await averageHash(projectFilePath(projectId, asset.file)).catch(() => null);
    if (hash !== null && hashes.some((h) => hamming(h, hash) <= 6)) continue; // same shot uploaded twice
    kept.push(asset);
    if (asset.group) used[asset.group] = (used[asset.group] ?? 0) + 1;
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
