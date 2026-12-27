import { promises as fs } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import path from "node:path";
import { refLook, refReelFor, refShotLines, type RefReel } from "../stay-ref";
import type { Asset, Project, Scene, Settings } from "../types";
import { extractJson } from "./llm";
import { askVision, visionReady, type Photo } from "./photo-classify";
import { BadRequestError } from "./http";
import { getProject, getSettings, newId, projectFilePath, updateProject } from "./store";
import { MAX_ASSETS, MAX_SCENE_SHOTS } from "../types";
import { isOtherPeoplePhoto } from "../script/season-prompts";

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
export async function ensurePeopleChecked(projectId: string, assetIds: string[], evenPicked = false): Promise<Project> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  const todo = project.assets.filter((a) => assetIds.includes(a.id) && a.hasPeople === undefined && (evenPicked || !a.people));
  if (!todo.length || !visionReady(settings)) return project;
  const photos: Photo[] = [];
  for (const [index, asset] of todo.entries()) {
    try {
      // 원래 올린 사진을 본다 — AI가 가족을 그려 넣은 새 이미지를 보면 「사람 있는 사진」으로 잘못 남는다
      const bytes = await fs.readFile(projectFilePath(project.id, asset.preSeasonFile ?? asset.file));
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


/** 메이 12/22 「컷 모음 방식」: 숙소 레퍼런스 릴스의 컷 모음 한 장 (public/ref-sheets/<code>.jpg) — AI 비교용으로만 쓴다. */
const REF_INDEX = 99;
async function refSheet(project: Project): Promise<{ reel: RefReel; photo: Photo } | null> {
  const reel = refReelFor(project.product);
  if (!reel?.code || !/^[A-Za-z0-9_-]+$/.test(reel.code)) return null;
  try {
    const bytes = await fs.readFile(path.join(process.cwd(), "public", "ref-sheets", `${reel.code}.jpg`));
    return { reel, photo: { index: REF_INDEX, mime: "image/jpeg", data: bytes.toString("base64") } };
  } catch {
    // 웹사이트판(브라우저 안에서 실행)은 사이트에 올린 그림을 주소로 받는다
    if (typeof location === "undefined") return null;
    try {
      const res = await fetch(`/ref-sheets/${reel.code}.jpg`);
      if (!res.ok) return null;
      return { reel, photo: { index: REF_INDEX, mime: "image/jpeg", data: Buffer.from(await res.arrayBuffer()).toString("base64") } };
    } catch {
      return null;
    }
  }
}
function refBlock(ref: { reel: RefReel } | null): string {
  if (!ref) return "";
  return `\nThe image labelled "index ${REF_INDEX}" is NOT one of our photos: it is a sheet of the reference reel (the best-performing reel about this same stay), its cuts numbered in yellow, in order:\n${refShotLines(ref.reel, 24)}\nFollow how the reference shows each selling point (what people or hands do, where the camera is) when you choose and describe our photos.
Count the people in the reference too: if its cuts show nobody (empty places only), answer "none" for every photo of ours (a "hand" only when the reference itself shows a hand holding a cup or towel); if it shows people in only a few cuts, use "family" only for the same kind of moments.`;
}

const SCENE_PLAN = (lines: string, familyLeft: number, ref = "") => `You decide who appears in each photo of a Korean family-travel reel, from the script line it plays under and what the photo shows.
The reel is filmed by the mother on her own phone. Each photo is labelled "index N"; its name and script line (Korean) are below.
Like a real travel reel, most photos are the place itself with nobody in it; people appear only where the script line needs them. For each photo pick "people":
- "none": nobody in the picture — the place, the room, the view, the pool, the yard, the exterior. Choose this for most photos, and always for aerial, exterior, landscape, night view and room/look-around shots unless the line is clearly about someone doing something there.
- "door": the script line is about opening a door ("문 열고", "문만 열면", "문을 열면", "문 열자마자") and this photo shows a door of the stay. At most 1 photo in the set — the one whose real door is clearest. Also give "doorType": "sliding" for a sliding door (미닫이 — slides sideways on a track, no lever) or "hinged" for a door that swings on hinges; look at the real door in the photo. Its "action" is only a short noun phrase (no verb, no period) of what is seen once the door opens, taken from the line (e.g. "the frozen fishing pond right outside").
- "hand": the line or the place is about doing something with a thing you hold or use here — eating, drinking, grilling, fishing, a lantern, a door handle, a cup on a terrace. First person: only the mother's own single hand holds a real object (a cup, tongs, chopsticks, a fishing rod, a lantern, a door handle). Never a hand reaching into empty air, never touching, patting or smoothing bedding, furniture or walls — in a room with nothing to hold, choose "none" instead. Pick "hand" only when the thing she holds is already large and close in this photo (the grill, the table, the door right in front of the camera); wide shots where it is small or far away (exterior, aerial, yard, landscape, night view) are "none".
- "family": the family does what the line says in this place (fishing together, sledding, playing in the water, a meal) — only when the line is about the people doing it. At most ${familyLeft} photo(s) with "family" in this whole set (wide or close — count them all); ${familyLeft === 0 ? "so do not use \"family\" at all" : "pick the photos where it matters most and make every other photo \"none\" or \"hand\""}. They are always doing something (walking, playing, carrying things, eating) — never just standing still gazing at the view. Say in the action exactly who is in it, picked for what the line and the place need — one or two of them when the moment is theirs (the mother and the daughter, the father and the son, the two children), the whole family when it is about all of them together (walking together, a meal). Do not default to the whole family; let who appears change from photo to photo.
- "photo": the photo already clearly shows real people doing the activity; keep them.
Then "action": one short English sentence (max 25 words) of what the person or hand is doing, using things that really are in this photo (e.g. "the mother's hand turns pork belly on the grill with tongs", "the father and the son ice-fishing at the pier, the son lifting a small fish"). People never pose or look at the camera; family faces are seen from the front or side, not only backs. Never put Korean words or any text into the action.
${lines}${ref}
${ref ? `Also list in "missing" (Korean, at most 3, each under 40 characters) the reference's key selling-point cuts — above all its first cut — that NONE of our photos can show (a different room, a view or facility not in our photos), e.g. "1번 컷: 방 문 열면 바로 데크·호수". Empty if all are covered.` : ""}
Output JSON only: {"photos":[{"index":0,"people":"hand","action":"..."}],"missing":[]}`;
const scenePlanSchema = z.object({
  missing: z.array(z.string().max(120)).max(6).default([]),
  photos: z.array(z.object({ index: z.number().int().min(0), people: z.enum(["none", "door", "hand", "family", "photo"]), action: z.string().max(300).default(""), doorType: z.enum(["hinged", "sliding"]).optional(), subjectX: z.number().min(0).max(1).optional(), subjectW: z.number().min(0).max(1).optional(), keep: z.boolean().optional() })),
});

/** 레퍼런스 장면표에서 사람이 나오는 컷 수 (손만 나오는 컷은 빼고). 장면표가 없으면 null. */
export function refPeopleCuts(reel: RefReel | undefined): number | null {
  return refPeopleShots(reel)?.length ?? null;
}

/** The reference shots that show people (scene — what they do), for telling the AI where the reel put them. */
export function refPeopleShots(reel: RefReel | undefined): string[] | null {
  if (!reel?.shots?.length) return null;
  // 「조명」의 명·「사람 없음」은 사람이 아니다
  const person = /사람|여성|남성|여자|남자|아이|엄마|아빠|가족|커플|친구|부부|아들|딸|손님|\d\s?명|[한두세네]\s?명/;
  return reel.shots.filter((s) => {
    // 장면 글에는 「가족탕」「키즈룸」처럼 시설 이름이 섞이므로 「action」 칸에 적힌 사람만 센다 (장면표는 사람이 있으면 action에 「여성 1명」처럼 적는다)
    const text = `${s.action ?? ""} ${/(여성|남성|여자|남자|사람들|커플|부부|\d\s?명)/.test(s.scene ?? "") ? s.scene : ""}`.replace(/사람\s?(없|X|x)\S*|가족탕|가족실|가족룸/g, "");
    return person.test(text) && !/^(오른|왼)?손|손바닥|손만/.test((s.action ?? "").trim());
  }).map((s) => `${s.scene}${s.action ? ` — ${s.action}` : ""}`);
}

/** 메이 12/25: 가족(얼굴 나오는 사람) 컷은 한 편에 2장까지 — 클로드 코드 규칙(가족 컷 1~2장)과 같게. */
const FAMILY_PER_REEL = 2;

const DOOR_LINE = /문\s?(을|만)?\s?열(고|면|자|어)/;

// 문 컷은 아직 시험 중(메이 12/22) — localhost에서 MAYSTUDIO_DOOR_TEST=1일 때만. 배포판에선 꺼져 있다.
const DOOR_TEST = process.env.MAYSTUDIO_DOOR_TEST === "1";

function doorVideoMotion(view: string, type: "hinged" | "sliding" = "hinged"): string {
  // 메이 12/22: 문 컷 이미지는 「이미 열린 문틀 바로 안쪽」 — 영상은 그 문틀을 지나 밖으로 걸어 나간다 (레퍼런스 1번 컷)
  void type;
  return `The camera walks forward through the open doorway and out onto ${view.replace(/[.\s]+$/, "") || "the place outside"} for the whole clip, a clearly visible distance, smooth and steady at eye level. One continuous shot, no cut, no dissolve. The door frame passes by at both sides; nothing new appears outside.`;
}

function sceneLineOf(project: Project, assetId: string): string {
  const scene = project.scenes.find((sc) => sc.assetId === assetId || sc.extraAssetIds.includes(assetId));
  return (scene?.narration || scene?.caption || "").replace(/\s+/g, " ").trim().slice(0, 400);
}

/**
 * 메이 12/21 「크라크라는 대본에 따라 더 디테일한 사람 모습이 들어가야」「기본적으로 그냥 다 적용되게 해」: before images are made, AI reads each
 * photo with its script line and sets who appears (people) and what they do (sceneAction) — our Claude Code rules: hands only
 * holding something, family candid in at most 2 photos per reel (메이 12/25 「적재적소에만」); every other photo is the place with nobody in it. Runs again only when the photo's script line changed, so a
 * later manual pick on the card stays. No key or a failure → unchanged.
 */
export async function planScenePeople(projectId: string, assetIds: string[]): Promise<Project> {
  // 메이 12/21 「수강생이 직접 올린 이미지에 사람이 있다면 그걸 우선으로 — 설정 가족사진이 아니라」: 사진 속 사람부터 확인
  await ensurePeopleChecked(projectId, assetIds, true).catch(() => null);
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  // 메이 12/21 「이 칸은 기본 사람이고 장소만(사람없음) 선택하면 사람이 안 나오게」: 카드에서 「장소만」을 고른 사진은 건드리지 않는다
  // 메이 12/25: 카드에서 직접 고른 사람(등장인물·폰 촬영 등, AI가 정한 적 없는 것)도 그대로 둔다
  const todo = project.assets.filter((a) => assetIds.includes(a.id) && a.people !== "none" && !(a.people && a.sceneFor === undefined) && sceneLineOf(project, a.id) && a.sceneFor !== sceneLineOf(project, a.id));
  if (!todo.length) return project;
  // 메이 12/25 「장소만(사람 없이)」: AI에게 묻지 않고 모두 사람 없는 장소 컷으로
  if (project.style.peopleMode === "place") {
    const ids = new Set(todo.map((a) => a.id));
    return updateProject(projectId, (p) => ({
      ...p,
      assets: p.assets.map((a) =>
        ids.has(a.id) ? { ...a, people: "none" as const, sceneHand: false, sceneDoor: undefined, sceneAction: undefined, sceneFor: sceneLineOf(p, a.id) } : a,
      ),
    }));
  }
  if (!visionReady(settings)) return project;
  // 메이 12/25 「적재적소에만 사람을 — 모든 장면에 사람이 다 들어가면 어떡해」: 우리 클로드 규칙대로 가족 컷은 한 편에 2장까지.
  // 겨울 이미지 한꺼번에 만들기는 사진을 한 장씩 부르므로, 이미 가족으로 정해진 다른 사진을 세어서 남은 수만 준다.
  // 「자동(레퍼런스대로)」: 레퍼런스에서 사람이 나온 컷 수만큼(최대 2) — 소노벨 청송처럼 사람 없는 레퍼런스면 0장 (클로드 규칙 people-follow-ref)
  const refPeople = refPeopleCuts(refReelFor(project.product));
  // 메이 12/27 「레퍼런스 없으면 자동에서 사람 새로 넣지 않게」: 자동인데 레퍼런스 장면표가 없으면 0장 (사진에 원래 있던 사람은 그대로)
  const cap = project.style.peopleMode === "auto" ? (refPeople === null ? 0 : Math.min(FAMILY_PER_REEL, refPeople)) : FAMILY_PER_REEL;
  const familyLeft = Math.max(0, cap - project.assets.filter((a) => !todo.includes(a) && a.people === "family" && sceneLineOf(project, a.id)).length);
  const photos: Photo[] = [];
  const listed: string[] = [];
  for (const [index, asset] of todo.entries()) {
    try {
      const bytes = await fs.readFile(projectFilePath(project.id, asset.preSeasonFile ?? asset.file));
      const small = await sharp(bytes).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
      photos.push({ index, mime: "image/jpeg", data: small.toString("base64") });
      // 메이 12/27: 쿠팡 광고 모델·후기 손님이 찍힌 사진은 사람을 우리 가족으로 바꿔 그릴 수 있다고 알려 준다 (가족 자리에 먼저 고려)
      const models = asset.hasPeople && isOtherPeoplePhoto(asset) ? " — shows ad models (strangers): answer \"family\" only if the reference shows people doing this same thing here; otherwise \"none\" (the models are removed and we draw a new picture of the place without them: then \"action\" is one English sentence of what that new picture shows for the script line, e.g. \"a capybara standing on the rocks of its indoor enclosure, its whole body visible\"). For this photo also give \"subjectX\": the horizontal centre (0 = left edge, 1 = right edge) of the animal or attraction itself, not the people, \"subjectW\": the width of that animal or attraction as a share of the photo width (0–1, its whole body including tail and legs), and \"keep\": false if, with the people removed, that animal or attraction would be too small, cut off or mostly hidden to carry the picture on its own (the models fill most of the photo), else true" : "";
      listed.push(`index ${index} — name: ${asset.label || "-"} — script line: ${sceneLineOf(project, asset.id)}${models}`);
    } catch {
      // unreadable photo: left as it is
    }
  }
  if (!photos.length) return project;
  let raw: unknown = null;
  try {
    const ref = await refSheet(project);
    // 「사람 넣기」를 고르면 레퍼런스에 사람이 없어도 어울리는 사진(1~2장)엔 가족을 넣는다 — 레퍼런스의 사람 수는 따르지 않는다
    // 「자동」: 레퍼런스에 사람이 나온 컷이 있으면 그 장면과 닮은 우리 사진에 가족을 넣는다 (메이 12/25 한성: 레퍼런스는 가족탕 옆에 사람이 있는데 0장이 나왔다)
    const refPeopleLines = project.style.peopleMode === "auto" && familyLeft > 0 ? (refPeopleShots(refReelFor(project.product)) ?? []) : [];
    const refText = refBlock(ref) + (refPeopleLines.length ? `\nThe reference reel shows people in these shots: ${refPeopleLines.slice(0, 4).join(" / ")}. If one of our photos shows the same kind of place (e.g. the bath, the bed, the barbecue), answer "family" for it with a similar action — at most ${familyLeft === 1 ? "one photo" : `${familyLeft} photos`}.` : "") + (project.style.peopleMode === "people" && familyLeft > 0 ? `\nThe creator chose to show people: put "family" in the ${familyLeft === 1 ? "one photo" : `${familyLeft} photos`} where a person doing something fits best, even if the reference shows nobody.` : "");
    // 메이 12/25 「뒷모습만 쓸 때」: 얼굴 없는 채널이면 동작 문장도 뒷모습으로
    // 메이 12/25 「2번째 사진은 너무 이상하지 않냐」: 방에 가족 넷이 벽을 보고 앉았다 → 한 사람이 창·풍경·물 쪽을 향할 때만, 아니면 손 컷
    const faceText = settings.familyFaceHidden ? "\nThis channel never shows faces. Choose \"family\" only for a photo where ONE person seen from behind looks natural because they face something real in it: a window with a view, a view outside, a bath or pool, a doorway they walk through (e.g. \"the mother seen from behind, standing at the window looking out at the snowy view\"). For a room whose view is a blank wall or just beds, answer \"hand\" (a first-person shot: her hand on the duvet, a cup) or \"none\" instead." : "";
    raw = extractJson(await askVision(settings, ref ? [...photos, ref.photo] : photos, SCENE_PLAN(listed.join("\n"), familyLeft, refText + faceText)));
  } catch {
    return project;
  }
  const answer = scenePlanSchema.safeParse(raw);
  if (!answer.success) return project;
  // 문 컷은 실내 사진에서 따로 만든다(addDoorShots) — 여기서는 다른 사진을 문 컷으로 바꾸지 않는다
  let doorUsed = true;
  const plan = new Map<string, { door: boolean; doorType: "hinged" | "sliding"; people: "none" | "pov" | "family" | "photo"; hand: boolean; action: string; line: string }>();
  let familyAllowed = familyLeft;
  // 메이 12/27 주렁주렁 10장 시험: 사람을 지운 광고 사진은 자를 위치를 동물에 맞추고(subjectX), 사람을 빼면 남는 게 없는 사진(keep:false)은 장면에서 뺀다
  const focus = new Map<string, { x: number; w?: number }>();
  const drop = new Set<string>();
  for (const p of answer.data.photos) {
    const asset = todo[p.index];
    if (!asset) continue;
    // 사진에 이미 사람이 있으면(수강생이 올린 사진) 그 사람 그대로 — 설정 가족사진으로 바꾸지 않는다
    // 대본에 「문 열고/문만 열면」이 있으면 그 문장의 첫 사진(사람 없는 사진)은 꼭 문 컷 — AI가 매번 다르게 골랐다
    const door = !doorUsed && !asset.hasPeople && (p.people === "door" || DOOR_LINE.test(sceneLineOf(project, asset.id)));
    if (door) doorUsed = true;
    // 메이 12/27 「사진에 사람이 있는 걸 살리는 건 직접 수강생이 사진을 넣었을 때」 · 「레퍼런스에 사람 나온 장면만 가족으로 하고 나머진 사람 빼줘」:
    // 쿠팡 광고 모델·후기 손님 사진은 레퍼런스에 사람이 나온 장면일 때만 우리 가족으로, 나머지는 사람을 지운 장소 컷으로
    const strangers = Boolean(asset.hasPeople) && isOtherPeoplePhoto(asset);
    let people: "none" | "pov" | "family" | "photo" = strangers ? (p.people === "family" ? "family" : "none") : asset.hasPeople ? "photo" : door || p.people === "hand" ? "pov" : p.people === "door" ? "family" : p.people;
    // AI가 가족을 더 많이 골라도 한 편에 FAMILY_PER_REEL장까지만 — 넘는 사진은 사람 없는 장소 컷으로
    if (people === "family") {
      if (familyAllowed > 0) familyAllowed -= 1;
      else people = "none";
    }
    if (strangers && people === "none") {
      if (p.keep === false) drop.add(asset.id);
      else if (typeof p.subjectX === "number") focus.set(asset.id, { x: p.subjectX, w: p.subjectW });
    }
    plan.set(asset.id, { door, doorType: (p.doorType ?? (/미닫이|슬라이딩/.test(asset.label) ? "sliding" : "hinged")) as "hinged" | "sliding", people, hand: people === "pov", action: (people === "none" && !strangers) || (door && p.people !== "door") || (!door && p.people === "door") ? "" : p.action.trim(), line: sceneLineOf(project, asset.id) });
  }
  if (!plan.size) return project;
  const missing = answer.data.missing.map((m) => m.trim()).filter(Boolean).slice(0, 3);
  // 문 컷: 레퍼런스의 문 장면이 「우리 사진에 없음」으로 나왔으면 만들지 않는다(엉뚱한 문을 지어냄) — 있을 때만 실내 사진에서 찾는다
  const planned = await updateProject(projectId, (p) => ({
    ...p,
    refMissing: missing.length ? missing : undefined,
    scenes: drop.size ? dropFromScenes(p, drop) : p.scenes,
    assets: p.assets.map((a) => {
      const got = plan.get(a.id);
      if (!got) return a;
      const f = focus.get(a.id);
      if (f) a = { ...a, focusX: f.x, subjectW: f.w };
      const door = DOOR_TEST && got.door;
      const next = { ...a, people: got.people, sceneHand: got.hand, sceneDoor: door ? got.doorType : undefined, sceneAction: got.action || undefined, sceneFor: got.line };
      // 문 컷 영상: 우리 규칙 그대로 — 손잡이를 쥔 손이 문을 당겨 열고 대본 속 장소로 들어간다 (수강생이 직접 쓴 한국어 영상 프롬프트가 먼저)
      return door ? { ...next, videoPrompt: doorVideoMotion(got.action, got.doorType) } : next;
    }),
  }));
  if (!DOOR_TEST || missing.some((m) => /문/.test(m))) return planned;
  return addDoorShots(projectId).catch(() => planned);
}


/** 메이 12/27: 사람을 빼면 남는 게 없는 광고 사진을 장면에서 뺀다 — 장면의 다른 사진을 앞으로, 다른 사진이 없으면 안 쓴 사람 없는 사진으로 바꾼다(그것도 없으면 그대로). */
function dropFromScenes(project: Project, drop: Set<string>): Project["scenes"] {
  const used = new Set(project.scenes.flatMap((s) => [s.assetId, ...s.extraAssetIds]).filter(Boolean) as string[]);
  const spare = project.assets.filter((a) => !used.has(a.id) && !a.hasPeople && a.hasPeople !== undefined && !a.videoFile).map((a) => a.id);
  return project.scenes.map((s) => {
    const extras = s.extraAssetIds.filter((x) => !drop.has(x));
    if (!s.assetId || !drop.has(s.assetId)) return { ...s, extraAssetIds: extras };
    if (extras.length) return { ...s, assetId: extras[0], extraAssetIds: extras.slice(1) };
    const swap = spare.shift();
    return swap ? { ...s, assetId: swap, extraAssetIds: extras } : s;
  });
}

const DOOR_FIND = (line: string, ref = "") => `A Korean travel reel says: "${line}" (about opening a door and going out). These photos are the stay's indoor photos, each labelled "index N".
Find the ONE photo that shows, from inside, the door you go out through to reach what the line describes (a glass sliding door, a terrace door, an entrance door) — even if it is only at the edge of the photo.
Give its index, "x": the horizontal centre of that door in the photo (0 = left edge, 1 = right edge), "y": its vertical centre (0 = top, 1 = bottom), "doorType": "sliding" (미닫이, slides on a track) or "hinged", and "view": a short English noun phrase (no verb) of what is outside, from the line.
If no photo shows such a door — or the reference (index ${REF_INDEX}, if given) opens a different door onto a different place than any of these photos show — answer {"index":-1}.${ref}
If a reference sheet is given, also say "sameAsReference": true only when that door is clearly the same kind of door onto the same place as the reference's door cut (same room type, same view right outside).
Output JSON only: {"index":0,"x":0.05,"y":0.5,"doorType":"sliding","view":"the frozen fishing pond right outside","sameAsReference":true}`;
const doorFindSchema = z.object({ index: z.number().int(), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), doorType: z.enum(["hinged", "sliding"]).optional(), view: z.string().max(200).optional(), sameAsReference: z.boolean().optional() });

/**
 * 메이 12/22 「이 거실에서 바로 나가면 낚시터잖아 — 그런건 캐치가 어려워?」: a 「문 열고 나가면 …」 line gets its own door cut, made
 * from whichever indoor photo shows the door you go out through (not only the photos placed under that line). The door part
 * of that photo is cut out close (camera right at the door, our 11/30 rule) and added as a new photo at the front of that
 * scene. No room for a new photo, no indoor photo with such a door, or no key → nothing changes.
 */
export async function addDoorShots(projectId: string): Promise<Project> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  if (!visionReady(settings) || project.assets.length >= MAX_ASSETS) return project;
  const scene = project.scenes.find((sc) => DOOR_LINE.test((sc.narration || sc.caption || "").replace(/\s+/g, " ")));
  if (!scene) return project;
  const inScene = [scene.assetId, ...scene.extraAssetIds].filter(Boolean) as string[];
  if (project.assets.some((a) => inScene.includes(a.id) && a.sceneDoor)) return project;
  if (inScene.length >= MAX_SCENE_SHOTS) return project;
  const line = (scene.narration || scene.caption || "").replace(/\s+/g, " ").trim();
  const indoor = project.assets.filter((a) => a.place === "indoor" || /객실|거실|룸|방|실내|침실|복층|주방|room/i.test(a.label)).slice(0, 10);
  if (!indoor.length) return project;
  const photos: Photo[] = [];
  for (const [index, asset] of indoor.entries()) {
    try {
      const bytes = await fs.readFile(projectFilePath(project.id, asset.preSeasonFile ?? asset.file));
      photos.push({ index, mime: "image/jpeg", data: (await sharp(bytes).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer()).toString("base64") });
    } catch {
      // unreadable photo: skipped
    }
  }
  if (!photos.length) return project;
  let found: z.infer<typeof doorFindSchema>;
  let refUsed = false;
  try {
    const ref = await refSheet(project);
    refUsed = Boolean(ref);
    found = doorFindSchema.parse(extractJson(await askVision(settings, ref ? [...photos, ref.photo] : photos, DOOR_FIND(line, refBlock(ref)))));
  } catch {
    return project;
  }
  const source = indoor[found.index];
  if (!source) return project;
  // 레퍼런스가 있으면 그 문과 같은 문일 때만 — 크라크라: 쿠팡 사진엔 호숫가 데크 객실이 없어 창문 손잡이를 문으로 골랐다
  if (refUsed && found.sameAsReference !== true) return project;
  // 문 주변만 세로로 잘라 카메라를 문 앞에 붙인다 (11/30: 「원본에서 문 주변만 잘라 원본으로 쓰면 카메라가 문 앞에 붙음」)
  const base = await sharp(await fs.readFile(projectFilePath(project.id, source.preSeasonFile ?? source.file))).rotate().toBuffer();
  const meta = await sharp(base).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) return project;
  const cw = Math.min(w, Math.max(240, Math.round(w * 0.34)));
  const ch = Math.min(h, Math.round((cw * 16) / 9));
  const left = Math.max(0, Math.min(w - cw, Math.round((found.x ?? 0.5) * w - cw / 2)));
  const top = Math.max(0, Math.min(h - ch, Math.round((found.y ?? 0.5) * h - ch / 2)));
  const crop = await sharp(base).extract({ left, top, width: cw, height: ch }).jpeg({ quality: 95 }).toBuffer();
  const id = newId();
  const file = `assets/${id}.jpg`;
  await fs.writeFile(projectFilePath(project.id, file), crop);
  const type = found.doorType ?? "hinged";
  const view = found.view?.trim() || "";
  return updateProject(projectId, (p) => {
    if (p.assets.length >= MAX_ASSETS) return p;
    const asset = {
      id,
      file,
      label: "문 열기",
      width: cw,
      height: ch,
      place: "indoor" as const,
      people: "pov" as const,
      sceneHand: true,
      sceneDoor: type,
      sceneAction: view || undefined,
      sceneFor: line,
      videoPrompt: doorVideoMotion(view, type),
    };
    return {
      ...p,
      assets: [...p.assets, asset],
      scenes: p.scenes.map((sc) =>
        sc.id === scene.id ? { ...sc, assetId: id, extraAssetIds: [sc.assetId, ...sc.extraAssetIds].filter((x): x is string => Boolean(x)).slice(0, MAX_SCENE_SHOTS - 1) } : sc,
      ),
    };
  });
}

const BLOG_MATCH = (missing: string[], ref: string) => `Some key cuts of the reference reel cannot be shown with the creator's photos:
${missing.map((m, i) => `${i + 1}. ${m}`).join("\n")}
The images labelled "index 0".."index N" are photos from blog posts about this same stay.${ref}
For each missing cut, pick the ONE blog photo that shows the same place or view best (same room type, same view outside), or -1 if none does. Never pick a screenshot, map, price table, sign or a photo with text over it.
If the missing cut is about opening a door and going out, also give the door you go out through in that photo: "door": "sliding" or "hinged", "x" and "y" its centre (0..1).
Output JSON only: {"matches":[{"missing":1,"index":5,"door":"sliding","x":0.5,"y":0.5}]}`;
const blogMatchSchema = z.object({
  matches: z.array(z.object({ missing: z.number().int().min(1), index: z.number().int(), door: z.enum(["sliding", "hinged", "none"]).optional(), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() })),
});
export type RefBlogMatch = { missing: string; url: string; door?: "sliding" | "hinged"; x?: number; y?: number };

/** 메이 12/22: 레퍼런스 핵심 장면이 우리 사진에 없으면 네이버 블로그 사진 중 그 장면에 맞는 사진을 AI가 고른다 (비교용 읽기만). */
export async function matchRefBlogPhotos(projectId: string): Promise<RefBlogMatch[]> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  const missing = project.refMissing ?? [];
  if (!missing.length || !visionReady(settings)) return [];
  const { findBlogPhotos, blogPhotoBytes } = await import("./blog-photos");
  const found = (await findBlogPhotos(project.product.name)).slice(0, 40);
  const photos: Photo[] = [];
  const urls: string[] = [];
  for (let i = 0; i < found.length; i += 6) {
    const batch = await Promise.all(
      found.slice(i, i + 6).map(async (p) => {
        try {
          const res = await blogPhotoBytes(p.url);
          if (!res.ok) return null;
          const small = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize(384, 384, { fit: "inside" }).jpeg({ quality: 65 }).toBuffer();
          return { url: p.url, data: small.toString("base64") };
        } catch {
          return null;
        }
      }),
    );
    for (const b of batch) {
      if (!b) continue;
      photos.push({ index: urls.length, mime: "image/jpeg", data: b.data });
      urls.push(b.url);
    }
  }
  if (!photos.length) return [];
  const ref = await refSheet(project);
  let answer: z.infer<typeof blogMatchSchema>;
  try {
    answer = blogMatchSchema.parse(extractJson(await askVision(settings, ref ? [...photos, ref.photo] : photos, BLOG_MATCH(missing, refBlock(ref)))));
  } catch {
    return [];
  }
  return answer.matches
    .filter((m) => urls[m.index] && missing[m.missing - 1])
    .map((m) => ({ missing: missing[m.missing - 1], url: urls[m.index], door: m.door === "none" ? undefined : m.door, x: m.x, y: m.y }));
}

/**
 * The creator picked a blog photo for a missing reference cut: it becomes a new photo at the front of the scene whose line
 * matches (a 「문 열고」 line for door cuts), cut close around the door for door cuts. The image is always redrawn (blog
 * photos are reference only, 메이 11/12) — the door cut as a new close-up with a hand.
 */
export async function useRefBlogPhoto(projectId: string, pick: RefBlogMatch): Promise<Project> {
  const project = await getProject(projectId);
  if (project.assets.length >= MAX_ASSETS) throw new BadRequestError("사진이 20장으로 꽉 찼어요. 안 쓰는 사진을 하나 빼고 다시 눌러 주세요.");
  const { blogPhotoBytes } = await import("./blog-photos");
  const res = await blogPhotoBytes(pick.url);
  if (!res.ok) throw new BadRequestError("블로그 사진을 받지 못했어요.");
  const base = await sharp(Buffer.from(await res.arrayBuffer())).rotate().jpeg({ quality: 95 }).toBuffer();
  const meta = await sharp(base).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) throw new BadRequestError("블로그 사진을 읽지 못했어요.");
  let bytes = base;
  let width = w;
  let height = h;
  if (pick.door) {
    width = Math.min(w, Math.max(240, Math.round(Math.min(w, (h * 9) / 16) * 0.8)));
    height = Math.min(h, Math.round((width * 16) / 9));
    const left = Math.max(0, Math.min(w - width, Math.round((pick.x ?? 0.5) * w - width / 2)));
    const top = Math.max(0, Math.min(h - height, Math.round((pick.y ?? 0.5) * h - height / 2)));
    bytes = await sharp(base).extract({ left, top, width, height }).jpeg({ quality: 95 }).toBuffer();
  }
  const id = newId();
  const file = `assets/${id}.jpg`;
  await fs.writeFile(projectFilePath(project.id, file), bytes);
  const doorScene = project.scenes.find((sc) => DOOR_LINE.test((sc.narration || sc.caption || "").replace(/\s+/g, " ")));
  const scene = pick.door ? doorScene ?? project.scenes[0] : project.scenes[0];
  const line = scene ? (scene.narration || scene.caption || "").replace(/\s+/g, " ").trim() : "";
  const view = /데크|호수|바다|낚시/.test(pick.missing) ? pick.missing.replace(/^\d+번 컷:\s*/, "") : "";
  return updateProject(projectId, (p) => {
    const asset = {
      id,
      file,
      label: pick.door ? "문 열기" : pick.missing.replace(/^\d+번 컷:\s*/, "").slice(0, 30),
      width,
      height,
      place: "indoor" as const,
      people: "pov" as const,
      sceneHand: false,
      sceneDoor: pick.door,
      sceneFor: line || undefined,
      sceneAction: pick.door ? (view || "the place right outside") : undefined,
      videoPrompt: pick.door ? doorVideoMotion(view || "the place right outside", pick.door) : undefined,
      imagePromptKo: pick.door ? undefined : BLOG_REDRAW_KO,
    };
    return {
      ...p,
      assets: [...p.assets, asset],
      refMissing: (p.refMissing ?? []).filter((m) => m !== pick.missing),
      scenes: scene
        ? p.scenes.map((sc) =>
            sc.id === scene.id ? { ...sc, assetId: id, extraAssetIds: [sc.assetId, ...sc.extraAssetIds].filter((x): x is string => Boolean(x)).slice(0, MAX_SCENE_SHOTS - 1) } : sc,
          )
        : p.scenes,
    };
  });
}
const BLOG_REDRAW_KO =
  "다른 사람 블로그 사진이라 그대로 쓰면 안 된다. 같은 숙소의 같은 장소를 조금 다른 각도와 거리에서 새로 찍은 사진처럼 다시 그린다(구도와 사람·물건 배치는 원본과 다르게). 원본에 있던 사람은 넣지 않는다.";
