import { promises as fs } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { Asset, Project, Scene, Settings } from "../types";
import { extractJson } from "./llm";
import { askVision, visionReady, type Photo } from "./photo-classify";
import { projectFilePath } from "./store";

/**
 * One video prompt per photo, written by the AI from what the photo shows and the line it plays under.
 * Before this, every photo got one of nine fixed motion sentences picked from its label — mostly the
 * "locked-off tripod" one, which reads as a timelapse and makes curtains and trees sway (메이 2026-12-10).
 *
 * Rules are 메이's tested ones: one camera move per shot, different moves across the reel (push-in at most a
 * third, never the same move twice in a row), locked-off only when something moves by itself (steam, water,
 * fire, waves), indoor curtains still, no falling leaves/petals, and a guard line so nothing new appears.
 */
const MOVES = ["slow push-in", "slow truck sideways", "slow orbit", "slow rise up (pedestal / crane up)", "slow pull-back", "slow tilt down", "slow pan"] as const;

const PROMPT = (lines: string) => `You write image-to-video prompts for a 9:16 Korean travel reel. Each photo is labelled "index N".
For every photo listed below, write ONE short English motion sentence for a 4-second clip made from that photo.
Photo → the script line it plays under:
${lines}

Rules:
- Exactly one camera move per photo, chosen from: ${MOVES.join(", ")}, or "locked-off" (camera still).
- Use "locked-off" ONLY when something in the photo moves by itself: steam, flowing or rippling water, fire, waves, falling snow or rain. Then describe that motion. Otherwise the camera MUST move visibly for the whole 4 seconds (a still camera on a still photo looks like a timelapse).
- Vary the moves across the reel: "push-in" for at most one third of the photos, and never the same move on two photos in a row (in the order listed).
- Aerial/exterior/building photos: start with "Aerial view," or "Exterior view," and make the move visible for the whole clip ("for the whole 4 seconds, one continuous shot").
- Room/indoor photos: add "curtains completely still, no wind".
- Show what the script line sells (e.g. a line about the loft beds → move so both beds stay in view).
- Never: falling leaves or petals, floating particles, timelapse, drones, cars, people appearing, text.
- Keep each sentence under 35 words. Describe only what is visible in the photo.
Output JSON only: {"prompts":[{"index":0,"move":"slow truck sideways","prompt":"..."}]}`;

const answerSchema = z.object({
  prompts: z.array(z.object({ index: z.number().int().min(0), move: z.string().optional(), prompt: z.string().min(5).max(600) })),
});


/** Photos in reel order (as the scenes show them), each with the line it plays under. */
function reelPhotos(project: Project, scenes: Scene[]): Array<{ asset: Asset; line: string }> {
  const out: Array<{ asset: Asset; line: string }> = [];
  const seen = new Set<string>();
  for (const scene of scenes) {
    for (const id of [scene.assetId, ...scene.extraAssetIds]) {
      const asset = project.assets.find((a) => a.id === id);
      if (!asset || seen.has(asset.id)) continue;
      seen.add(asset.id);
      out.push({ asset, line: (scene.narration || scene.caption).replace(/\s+/g, " ").slice(0, 120) });
    }
  }
  return out;
}

/** Writes `videoPrompt` on every photo the reel uses. No vision key → photos unchanged (fixed templates stay). */
export async function writePhotoPrompts(project: Project, scenes: Scene[], settings: Settings): Promise<Asset[]> {
  if (!visionReady(settings)) return project.assets;
  const used = reelPhotos(project, scenes);
  if (!used.length) return project.assets;
  const photos: Photo[] = [];
  for (const [index, { asset }] of used.entries()) {
    try {
      const bytes = await fs.readFile(projectFilePath(project.id, asset.file));
      const small = await sharp(bytes).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
      photos.push({ index, mime: "image/jpeg", data: small.toString("base64") });
    } catch {
      // unreadable photo: keeps its template prompt
    }
  }
  const lines = used.map((u, i) => `- index ${i} (${u.asset.label || "photo"}): ${u.line}`).join("\n");
  const answer = answerSchema.parse(extractJson(await askVision(settings, photos, PROMPT(lines))));
  const byAsset = new Map<string, string>();
  for (const p of answer.prompts) {
    const u = used[p.index];
    if (u) byAsset.set(u.asset.id, p.prompt.trim());
  }
  return project.assets.map((a) => (byAsset.has(a.id) ? { ...a, videoPrompt: byAsset.get(a.id) } : a));
}
