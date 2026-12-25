import { promises as fs } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { Project, Scene, Settings } from "../types";
import { extractJson } from "./llm";
import { refReelFor, refShotLines } from "../stay-ref";
import { askVision, visionReady, type Photo } from "./photo-classify";
import { projectFilePath } from "./store";

/**
 * Picks which photos each line shows by LOOKING at them, not by their names. Listing names are often
 * brand words ("CAVERN", "SHADE", "FLOAT") that say nothing about the shot, so word matching dealt them
 * out in list order.
 */
const PROMPT = (lines: string, names: string, cover: number, ref = "", stay = "") => `You edit a short Korean travel reel. The photos are labelled "index N" (N = photo number).
Their listing names, which may be vague brand words, are: ${names}
Below are the script lines in order, each with how many photo cuts it needs ("cuts").
For every line pick exactly that many photo numbers whose CONTENT matches what the line says
(e.g. a line about an outdoor bath gets bath photos, a line about the room gets room photos, a line about
the exterior or location gets exterior/view photos). Trust what you see over the names.
${cover >= 0 ? `The first line's first photo is fixed: photo ${cover} (it is also the cover). Start that line's list with ${cover}.` : `The first line's first photo is the reel's cover: pick the photo that best SHOWS what the first line sells (e.g. "don't book two rooms" → the room/beds photo, "a resort like a Japanese ryokan onsen" → the best bath photo). The selling point must be the clear, large subject in the middle of the frame — not a photo whose front half is floor, mats, a walkway, a railing or the edge of a tub (메이 12/14: a walkway with mats opened the reel).`}
If the first line names a concrete thing (a waterfall, a sea view, an open-air bath, a fire pit…), the first line's FIRST photo must clearly show that exact thing — a photo of the same place without it is wrong (메이 12/16: 「문 열면 폭포」 opened on the pool without the waterfall). This rule beats the reference reel's opening shot.
Never pick a photo where the stay's name, logo or sign text is readable, unless there is no other photo.
Never pick a laundry or utility room, corridor, elevator, lobby or front desk, parking lot or street, kitchen or sink, or the building's sign — unless the line is about exactly that (메이 12/25 한성 호텔: a line about soaking in the bath got the laundry room and the hallway).
Use each photo at most once overall when there are enough photos that fit; when the fitting photos run out, use a fitting photo again (in a line that is not next to its earlier use) rather than a photo that shows nothing the line says. Never the same photo twice in a row.
Different photos of the SAME spot (the same bath, pool, room or building from another angle or another time of day)
count as the same picture: never put two of them in one line or in lines next to each other — the viewer sees a repeat.
Prefer a different place for each cut (e.g. outdoor bath → indoor spa → room → breakfast).${stay ? `
The reel sells this stay: "${stay}". Some listings mix several kinds of lodging in one place (e.g. caravans and ordinary pension rooms, glamping tents and hotel rooms). Use ONLY photos of the kind of lodging the stay's name is about (a 카라반 stay → only the caravans, their insides and the caravan site). Never use a photo of a different building or room type (a wooden pension room, a loft, a hotel room) even when it fits a line well — pick another photo of the right kind instead (메이 12/25: a pension room was used in a caravan reel).` : ""}${ref}
Lines:
${lines}
Output JSON only: {"scenes":{"<id>":[photo numbers in order]}}`;

const answerSchema = z.object({ scenes: z.record(z.string(), z.array(z.number().int().min(0))) });

/** Small JPEGs keep 20 photos in one request (originals can be several MB each). */
async function thumbs(project: Project, ids: string[]): Promise<Photo[]> {
  const photos: Photo[] = [];
  for (const [index, id] of ids.entries()) {
    const asset = project.assets.find((a) => a.id === id)!;
    try {
      const bytes = await fs.readFile(projectFilePath(project.id, asset.file));
      const small = await sharp(bytes).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
      photos.push({ index, mime: "image/jpeg", data: small.toString("base64") });
    } catch {
      // unreadable photo: just not offered
    }
  }
  return photos;
}

/**
 * Applies the AI's picks: keeps each scene's cut count, drops unknown numbers, avoids back-to-back repeats,
 * and fills any gap from the scene's previous photos. Pure, so it is tested without the AI.
 */
export function applyPicks(scenes: Scene[], picks: Record<string, number[]>, photoIds: string[], freeCover = false): Scene[] {
  return scenes.map((scene, index) => {
    const want = 1 + scene.extraAssetIds.length;
    // The opening photo is the cover; it never moves.
    const chosen: string[] = index === 0 && scene.assetId && !freeCover ? [scene.assetId] : [];
    for (const n of picks[scene.id] ?? []) {
      const id = photoIds[n];
      if (id && chosen.at(-1) !== id && chosen.length < want) chosen.push(id);
    }
    for (const id of [scene.assetId, ...scene.extraAssetIds]) {
      if (chosen.length >= want) break;
      if (id && chosen.at(-1) !== id && !chosen.includes(id)) chosen.push(id);
    }
    if (!chosen.length) return scene;
    const [assetId, ...extraAssetIds] = chosen;
    return { ...scene, assetId, extraAssetIds };
  });
}

/** Re-deals the stay's own photos to the lines by what they show. No vision key → scenes unchanged. */
export async function matchShotsByVision(project: Project, scenes: Scene[], settings: Settings): Promise<Scene[]> {
  if (!visionReady(settings)) return scenes;
  const own = project.assets.filter((a) => !a.scenery);
  if (own.length < 2) return scenes;
  const photos = await thumbs(project, own.map((a) => a.id));
  if (photos.length < 2) return scenes;
  const lines = scenes
    .map((s) => `- id "${s.id}" (cuts ${1 + s.extraAssetIds.length}): ${(s.narration || s.caption).replace(/\s+/g, " ")}`)
    .join("\n");
  const ids = own.map((a) => a.id);
  const names = own.map((a, i) => `${i}=${a.label || "?"}`).join(", ");
  // With a reference script the hook says what the stay sells, so the AI picks the cover photo for it (메이 2026-12-10:
  // the fixed first photo was the hotel sign under "don't book two rooms").
  // 메이 12/14 「이 1컷도 선정을 잘못한 거지 왜 이걸 첫 컷으로 써?」: the list-first photo opened the reel even when it was
  // mostly floor → the AI always picks the cover by what it shows.
  const freeCover = true;
  const cover = freeCover ? -1 : Math.max(0, ids.indexOf(scenes[0]?.assetId ?? ""));
  // 메이 12/14: 레퍼런스 릴스 장면표가 있으면 그 순서·첫 장면·주인공 공간을 따른다
  const reel = refReelFor(project.product);
  const ref = reel
    ? `
The best-performing reel about this stay (copy its picture choices, not its words):
- It OPENS on: ${reel.hookShot}${reel.hookAction ? ` (${reel.hookAction})` : ""}. The first line's first photo must be the listing photo closest to that opening shot.
- Its hero feature, shown again and again from different angles: ${reel.heroFeature}. Use several different photos of it across the lines (never the same photo twice in a row).
- Its shots in order:
${refShotLines(reel)}
For each line pick the photos closest to the reference shot that says the same thing. Skip photos that show nothing the line sells (a roof tile close-up, an empty utility room).`
    : "";
  const text = await askVision(settings, photos, PROMPT(lines, names, cover, ref, project.product.name?.trim().slice(0, 80) ?? ""));
  return applyPicks(scenes, answerSchema.parse(extractJson(text)).scenes, ids, freeCover);
}
