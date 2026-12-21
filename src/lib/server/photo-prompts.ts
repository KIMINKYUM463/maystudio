import { promises as fs } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import { refLook, refReelFor, refShotLines } from "../stay-ref";
import type { Asset, Project, Scene, Settings } from "../types";
import { extractJson } from "./llm";
import { askVision, visionReady, type Photo } from "./photo-classify";
import { getProject, getSettings, projectFilePath, updateProject } from "./store";

/**
 * One video prompt per photo, written by the AI from what the photo shows and the line it plays under.
 * Before this, every photo got one of nine fixed motion sentences picked from its label — mostly the
 * "locked-off tripod" one, which reads as a timelapse and makes curtains and trees sway (메이 2026-12-10).
 *
 * Rules are 메이's tested ones: one camera move per shot, different moves across the reel (push-in at most a
 * third, never the same move twice in a row), locked-off only when something moves by itself (steam, water,
 * fire, waves), indoor curtains still, no falling leaves/petals, and a guard line so nothing new appears.
 */
// No orbit (메이 12/14: a wide resort shot bent while circling).
// 메이 12/15 「이미지가 고정이고 아래로 움직이기만」: tilt·pan 은 카메라가 제자리에서 돌기만 해서 사진을 위아래로 미는 것처럼 보였다
// (가까운 것·먼 것이 같이 움직임) → 카메라가 실제로 공간을 지나가는 무빙만 쓴다.
const MOVES = ["slow push-in", "slow glide sideways", "slow rise up (pedestal / crane up)", "slow pull-back", "slow crane down (the camera itself lowers)"] as const;

const PROMPT = (lines: string) => `You write image-to-video prompts for a 9:16 Korean travel reel. Each photo is labelled "index N".
For every photo listed below, write ONE short English motion sentence for a short (2–4 second) clip made from that photo.
Photo → the script line it plays under:
${lines}

Rules:
- Exactly one camera move per photo, chosen from: ${MOVES.join(", ")}. Never a still / locked-off camera (메이 12/14 「카메라는 고정하지 말고 다 무빙을 줘」): the camera MUST move slowly and visibly for the whole clip. Steam, water, fire or waves in the photo may move naturally too.
- The camera itself travels through the space, so near things pass faster than far things (real depth, parallax). Never just rotate on the spot (no tilt, no pan): that looks like a flat photo sliding.
- Vary the moves across the reel: "push-in" for at most one third of the photos, and never the same move on two photos in a row (in the order listed).
- Aerial/exterior/building photos: start with "Aerial view," or "Exterior view," and make the move visible for the whole clip ("for the whole clip, one continuous shot").
- Room/indoor photos: add "curtains completely still, no wind".
- Show what the script line sells (e.g. a line about the loft beds → move so both beds stay in view).
- Never: falling leaves or petals, floating particles, timelapse, drones, cars, people appearing, text.
- If a person or hand is already in the photo, write that they are Korean (East Asian) (메이 12/14 「인물 나올 때 꼭 한국인」).
- Never write the words "truck", "car", "vehicle", "drone", "sunset" or "sunrise" (메이 12/14: Seedance drew a real truck for "truck sideways"); say "glides sideways" for that move, and describe the light only as it is in the photo.
- Keep each sentence under 35 words. Describe only what is visible in the photo.
- "people": true if any person (even far away) or a hand is visible in the photo, else false.
Output JSON only: {"prompts":[{"index":0,"move":"slow glide sideways","people":false,"prompt":"..."}]}`;

const answerSchema = z.object({
  prompts: z.array(z.object({ index: z.number().int().min(0), move: z.string().optional(), people: z.boolean().optional(), prompt: z.string().min(5).max(600) })),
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
  // 메이 12/14: 레퍼런스 릴스의 무빙(1인칭 전진·내려다보기 등)과 빛을 따른다
  const reel = refReelFor(project.product);
  const ref = reel
    ? `\n\nThe best-performing reel about this stay moved its camera like this (match the move of the reference shot showing the same kind of place; orbit is still not allowed):\n${refShotLines(reel)}${refLook(reel) ? `\nIts light: ${reel.tone}. Mention that light (blue dusk sky, warm lamps) in each prompt when the photo already shows it.` : ""}`
    : "";
  const answer = answerSchema.parse(extractJson(await askVision(settings, photos, PROMPT(lines) + ref)));
  const byAsset = new Map<string, string>();
  const seen = new Map<string, boolean>();
  for (const p of answer.prompts) {
    const u = used[p.index];
    if (u) byAsset.set(u.asset.id, p.prompt.trim());
    if (u && typeof p.people === "boolean") seen.set(u.asset.id, p.people);
  }
  return project.assets.map((a) => {
    const people = a.hasPeople ?? seen.get(a.id);
    const withPeople = people === undefined ? a : { ...a, hasPeople: people };
    return byAsset.has(a.id) ? { ...withPeople, videoPrompt: byAsset.get(a.id) } : withPeople;
  });
}

/**
 * 메이 12/16 「이건 내가 직접 골라 넣은 거야」: 장면에 손으로 넣은 사진은 대본 만들 때 AI가 본 적이 없어 영상 프롬프트가 비어 있고,
 * 사진 이름(「객실: …노천탕…카라반6호」)으로 고른 기본 문장(온천)으로 침실 영상이 만들어졌다 → 영상 보내기 직전에 비어 있는
 * 사진만 AI가 사진을 보고 써서 저장한다. 키가 없거나 실패하면 그대로(기본 문장).
 */
export async function fillMissingVideoPrompts(projectId: string, assetIds: string[]): Promise<Project> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  const want = new Set(
    project.assets.filter((a) => assetIds.includes(a.id) && !a.videoPrompt?.trim() && !a.videoPromptKo?.trim()).map((a) => a.id),
  );
  if (!want.size || !visionReady(settings)) return project;
  const scenes = project.scenes.filter((s) => [s.assetId, ...s.extraAssetIds].some((x) => x && want.has(x)));
  if (!scenes.length) return project;
  const written = await writePhotoPrompts(project, scenes, settings).catch(() => project.assets);
  const got = new Map(written.filter((a) => want.has(a.id) && a.videoPrompt).map((a) => [a.id, a.videoPrompt!]));
  const people = new Map(written.filter((a) => want.has(a.id) && a.hasPeople !== undefined).map((a) => [a.id, a.hasPeople!]));
  if (!got.size && !people.size) return project;
  return updateProject(projectId, (p) => ({
    ...p,
    assets: p.assets.map((a) => {
      const b = people.has(a.id) && a.hasPeople === undefined ? { ...a, hasPeople: people.get(a.id) } : a;
      return got.has(a.id) && !b.videoPrompt?.trim() ? { ...b, videoPrompt: got.get(a.id) } : b;
    }),
  }));
}


const PEOPLE_CHECK = `Each photo is labelled "index N". For each photo say whether any person (even far away, or only a hand or arm) is visible.
Output JSON only: {"photos":[{"index":0,"people":false}]}`;
const peopleSchema = z.object({ photos: z.array(z.object({ index: z.number().int().min(0), people: z.boolean() })) });

/**
 * 메이 12/21 「수강생이 사람이 있는 이미지를 넣을 때는 사람 없음으로 넣지 말고 이미지의 사람으로」: photos nobody has looked at for
 * people yet get one small vision call before an image or clip is made, and keep the answer (hasPeople). No key or a
 * failure → unchanged (the name-based default stays).
 */
export async function ensurePeopleChecked(projectId: string, assetIds: string[]): Promise<Project> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  const todo = project.assets.filter((a) => assetIds.includes(a.id) && a.hasPeople === undefined && !a.people);
  if (!todo.length || !visionReady(settings)) return project;
  const photos: Photo[] = [];
  for (const [index, asset] of todo.entries()) {
    try {
      const bytes = await fs.readFile(projectFilePath(project.id, asset.file));
      const small = await sharp(bytes).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
      photos.push({ index, mime: "image/jpeg", data: small.toString("base64") });
    } catch {
      // unreadable photo: stays unchecked
    }
  }
  if (!photos.length) return project;
  let raw: unknown = null;
  try {
    raw = extractJson(await askVision(settings, photos, PEOPLE_CHECK));
  } catch {
    return project;
  }
  const answer = peopleSchema.safeParse(raw);
  if (!answer.success) return project;
  const found = new Map(answer.data.photos.filter((p) => todo[p.index]).map((p) => [todo[p.index].id, p.people]));
  if (!found.size) return project;
  return updateProject(projectId, (p) => ({
    ...p,
    assets: p.assets.map((a) => (found.has(a.id) && a.hasPeople === undefined ? { ...a, hasPeople: found.get(a.id) } : a)),
  }));
}
