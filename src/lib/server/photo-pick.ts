import fs from "node:fs/promises";
import sharp from "sharp";
import { applyPhotoClasses } from "../photo-groups";
import { MAX_SPARE_ASSETS, type Asset, type Project, type Settings } from "../types";
import { classifyPhotos } from "./photo-classify";
import { projectFilePath } from "./store";

/**
 * Listings put the exterior, lobby and lockers first, so "the first 20 photos" often missed the rooms the reel sells.
 * Here every listing photo is downloaded, the AI names and ranks them (water → signature → room → other, best first),
 * near-duplicates are dropped, and only the best `limit` stay. The rest are deleted from disk.
 */
export async function pickBestPhotos(
  projectId: string,
  assets: Asset[],
  limit: number,
  settings: Settings,
): Promise<{ kept: Asset[]; spare: Asset[]; aiError?: string }> {
  // With the priciest room's own photos (label "객실: …"), other rooms' shots are left out (메이 2026-12-10).
  const roomOnly = assets.some((a) => a.label.startsWith("객실: "));
  if (assets.length <= limit && !roomOnly) return { kept: assets, spare: [] };
  let ranked = assets;
  // 메이 12/15 「사진이 쿠팡 1번부터 들어가 있네」: AI 분류가 실패하면 쿠팡 순서로 조용히 넘어갔다 → 이유를 돌려줘서 알린다.
  let aiError: string | undefined;
  try {
    const classes = await classifyPhotos({ id: projectId, assets } as unknown as Project, settings);
    ranked = applyPhotoClasses(assets, classes);
  } catch (error) {
    console.error("[photo-pick] classify failed, keeping listing order", error);
    aiError = (error instanceof Error ? error.message : String(error)).slice(0, 160);
  }
  const kept: Asset[] = [];
  const hashes: string[] = [];
  // Listings with many room types bring dozens of near-identical room shots (메이 2026-12-10 "방까지 들어가면 사진이 너무 많아").
  // Keep the best few rooms and only a couple of lobby/corridor shots, so views, water and signature sights get the slots.
  // 메이 12/11 갤럭시엑스 카라반: water→signature order filled all 20 with 5 pools and 6 BBQ grills before any room, so the
  // caravan the reel sells never came in. Now: rooms get their slots first, water ≤ 4, and one label (바베큐) ≤ 3.
  const CAP: Partial<Record<NonNullable<Asset["group"]>, number>> = { room: 6, other: 2, water: 4 };
  const SAME_LABEL_CAP = 3;
  const isPickedRoom = (a: Asset) => a.group === "room" && a.label.startsWith("객실: ");
  const roomPool = ranked.filter((a) => a.group === "room" && (!roomOnly || a.label.startsWith("객실: ")));
  const reservedRooms = Math.min(roomOnly ? roomPool.length : CAP.room!, roomPool.length, Math.max(0, limit - 4));
  const used: Record<string, number> = {};
  const usedLabel: Record<string, number> = {};
  const tryKeep = async (asset: Asset, room: boolean): Promise<void> => {
    if (kept.includes(asset)) return;
    if (!room && kept.length - (used.room ?? 0) >= limit - reservedRooms) return;
    if (kept.length >= limit) return;
    if (roomOnly && asset.group === "room" && !asset.label.startsWith("객실: ")) return;
    const cap = asset.group ? CAP[asset.group] : undefined;
    if (cap !== undefined && (used[asset.group!] ?? 0) >= cap && !isPickedRoom(asset)) return;
    const labelKey = asset.label.replace(/^객실: /, "").trim();
    if (!isPickedRoom(asset) && labelKey && (usedLabel[labelKey] ?? 0) >= SAME_LABEL_CAP) return;
    // Cups, cutlery and other close-ups that sell nothing (scored 1~2) stay out.
    if (asset.group === "other" && /컵|잔|소품|어메니티|식기|수건|타월/.test(asset.label)) return;
    const hash = await averageHash(projectFilePath(projectId, asset.file)).catch(() => null);
    if (hash !== null && hashes.some((h) => hamming(h, hash) <= 6)) return; // same shot uploaded twice
    kept.push(asset);
    if (asset.group) used[asset.group] = (used[asset.group] ?? 0) + 1;
    if (labelKey) usedLabel[labelKey] = (usedLabel[labelKey] ?? 0) + 1;
    if (hash !== null) hashes.push(hash);
  };
  for (const asset of roomPool) if ((used.room ?? 0) < reservedRooms) await tryKeep(asset, true);
  for (const asset of ranked) if (asset.group !== "room") await tryKeep(asset, false);
  // Slots still free (few photos of some kind): fill with whatever is left, best first, caps relaxed.
  for (const asset of ranked) {
    if (kept.length >= limit) break;
    if (!kept.includes(asset) && !(roomOnly && asset.group === "room" && !asset.label.startsWith("객실: "))) {
      const hash = await averageHash(projectFilePath(projectId, asset.file)).catch(() => null);
      if (hash !== null && hashes.some((h) => hamming(h, hash) <= 6)) continue;
      kept.push(asset);
      if (hash !== null) hashes.push(hash);
    }
  }
  // 메이 12/15 「평창 카라반 또 앞에 이런 사진(수영장·간이 풀) 가져와」: 물놀이가 맨 앞에 왔다 →
  // 사진 줄 순서는 이 숙소만의 것(시그니처: 카라반·돔 등) → 객실 → 물놀이 → 나머지, 같은 묶음 안에서는 AI 점수순.
  const STRIP_ORDER = ["signature", "room", "water", "other"];
  const groupRank = (a: Asset) => (a.group ? STRIP_ORDER.indexOf(a.group) : STRIP_ORDER.length);
  kept.sort((a, b) => groupRank(a) - groupRank(b) || ranked.indexOf(a) - ranked.indexOf(b));
  // 안 고른 사진 (메이 2026-12-11): the rest stay on disk, best first, so they can be swapped in; only the overflow is deleted.
  const keepIds = new Set(kept.map((a) => a.id));
  const rest = ranked.filter((a) => !keepIds.has(a.id));
  const spare = rest.slice(0, MAX_SPARE_ASSETS);
  await Promise.all(
    rest
      .slice(MAX_SPARE_ASSETS)
      .flatMap((a) => [a.file, a.videoFile].filter((f): f is string => Boolean(f)))
      .map((file) => fs.rm(projectFilePath(projectId, file), { force: true })),
  );
  return { kept, spare, aiError };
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
