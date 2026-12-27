import { promises as fs } from "node:fs";
import path from "node:path";
import { ensureFocusX } from "./photo-focus";
import sharp from "sharp";
import { isHotWaterLabel, isPoolLabel, buildSeasonPrompt, assetPeople, assetShowsPeople,
  isOtherPeoplePhoto, resolveSeason } from "../script/season-prompts";
import { ensurePeopleChecked, planScenePeople } from "./photo-prompts";
import type { Asset, Project } from "../types";
import { deleteProjectFile, inspectImage } from "./assets";
import { BadRequestError } from "./http";
import { refLook, refReelFor } from "../stay-ref";
import { fixText } from "../script/review-fixes";
import { callProvider } from "./llm";
import { PROMPT_KO_TO_ENGLISH, REVIEW_NOTE_TO_ENGLISH } from "./review-translate";
import { imageMime, layoutMatch, MIN_LAYOUT_MATCH } from "./season-guard";

/** Never swap the photo for a picture of some other place (see season-guard). */
async function rejectUnrelated(source: Buffer, image: Buffer): Promise<void> {
  const match = await layoutMatch(source, image).catch(() => 1);
  if (match < MIN_LAYOUT_MATCH) {
    throw new BadRequestError("AI가 원본과 전혀 다른 곳을 그렸어요. 원본 사진은 그대로 뒀으니 한 번 더 눌러 주세요.");
  }
}
import {
  createSeasonImagePrediction,
  downloadPredictionFile,
  getPrediction,
  imageDataUri,
  outputFileUrl,
  missingOutputMessage,
} from "./replicate";
import { getProject, getSettings, newId, projectFilePath, resolveDataPath, updateProject } from "./store";

export type SeasonStatus = "starting" | "processing" | "succeeded" | "failed";
export type SeasonResult = { project: Project; status: SeasonStatus; error?: string };

function findAsset(project: Project, assetId: string): Asset {
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) throw new BadRequestError("사진을 찾을 수 없습니다.");
  return asset;
}

/** The line spoken over this photo, so the season image matches the script's mood. */
function sceneLineFor(project: Project, assetId: string): string {
  const scene = project.scenes.find((s) => s.assetId === assetId || s.extraAssetIds.includes(assetId));
  return scene ? scene.narration || scene.caption : "";
}

async function setJob(id: string, assetId: string, seasonJobId: string | undefined): Promise<Project> {
  return updateProject(id, (p) => ({
    ...p,
    assets: p.assets.map((a) => (a.id === assetId ? { ...a, seasonJobId } : a)),
  }));
}

/**
 * Cuts the photo to 9:16 first (around its most eye-catching part) so the model only changes the season.
 * Asked to "extend" a wide photo to 9:16, it invented the missing top and bottom — a new roof and sky over the
 * open-air bath (메이 12/10, 청송 노천탕 겨울). Same as our rule: 원본 9:16으로 자르고 빛·계절만.
 */
export async function crop916(bytes: Buffer, focusX = 0.5): Promise<Buffer> {
  const base = await sharp(bytes).rotate().toBuffer();
  const meta = await sharp(base).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  // 메이 12/14 「이미 돈은 지불이 된 상태」: a photo we can't read used to go out as is (maybe not even a JPEG) and the model
  // drew some other place from the words alone. Stop here instead — nothing is paid.
  if (!w || !h) throw new BadRequestError("사진을 읽지 못해서 계절 이미지를 만들지 않았어요(요금 없음). 사진을 다시 올려 주세요.");
  const width = Math.min(w, Math.round((h * 9) / 16));
  const height = Math.min(h, Math.round((w * 16) / 9));
  // Cut around the photo's subject (focusX, from ensureFocusX), not sharp's "attention" pick, which kept a pillar and
  // dropped the hot tub (메이 2026-12-11). Tall photos are cut around the middle.
  const left = Math.max(0, Math.min(w - width, Math.round(focusX * w - width / 2)));
  const top = Math.max(0, Math.round((h - height) / 2));
  return sharp(base).extract({ left, top, width, height }).jpeg({ quality: 92 }).toBuffer();
}

/**
 * 메이 12/27 「동물에 맞추면 동물 전체 모습이 나와야 하는데 몸이 다 잘려 있고」: 사람을 지우는 광고 사진은 좁은 9:16 띠로 자르면 동물이 잘린다.
 * 동물 폭(subjectW)이 다 들어가게 넓게 자른 뒤 9:16 세로 틀 가운데에 놓고, 위아래는 흐린 채움으로 둔다 — AI가 그 칸만 같은 장소로 이어 그린다.
 * 동물이 9:16 띠 안에 다 들어가면 그냥 crop916.
 */
export async function frameSubject916(bytes: Buffer, focusX: number, subjectW?: number): Promise<{ bytes: Buffer; padded: boolean }> {
  if (!subjectW) return { bytes: await crop916(bytes, focusX), padded: false };
  const base = await sharp(bytes).rotate().toBuffer();
  const { width: w = 0, height: h = 0 } = await sharp(base).metadata();
  const strip = Math.min(w, Math.round((h * 9) / 16));
  const need = Math.min(w, Math.round(subjectW * w * 1.2));
  if (!w || !h || need <= strip) return { bytes: await crop916(bytes, focusX), padded: false };
  const left = Math.max(0, Math.min(w - need, Math.round(focusX * w - need / 2)));
  const middle = await sharp(base).extract({ left, top: 0, width: need, height: h }).toBuffer();
  const H = Math.round((need * 16) / 9);
  const fill = await sharp(middle).resize(need, H, { fit: "cover" }).blur(40).modulate({ brightness: 0.9 }).toBuffer();
  const out = await sharp(fill).composite([{ input: middle, top: Math.round((H - h) / 2), left: 0 }]).jpeg({ quality: 92 }).toBuffer();
  return { bytes: out, padded: true };
}

/** Season image model on the Gemini API: Nano Banana 3 (메이 12/14 — 같은 값 48원, 가족 사진 4명을 2.1보다 잘 맞춤; Pro는 12/22 지원 중단). */
export const GEMINI_SEASON_MODEL = process.env.MAYSTUDIO_SEASON_MODEL ?? "gemini-nano-banana-3";

/**
 * 메이 12/14: Nano Banana 3 barely draws steam; Pro draws it clearly (≈195원 vs 48원). Only the reel's cover photo
 * (first photo of the first scene) gets Pro, and only when it is winter hot water — made with Pro from the start,
 * never paid twice.
 */
export const GEMINI_STEAM_MODEL = process.env.MAYSTUDIO_STEAM_MODEL ?? "gemini-3-pro-image";

export function seasonModelFor(project: Project, assetId: string, _season: string, label = ""): string {
  return hookUsesPro(project, assetId, label) ? GEMINI_STEAM_MODEL : GEMINI_SEASON_MODEL;
}

/** 메이 12/16 「온천이나 수영장일 때만 pro로」: 대본 훅 장면 사진 중 온천·수영장 사진은 계절 상관없이 Pro. */
export function hookUsesPro(project: Pick<Project, "scenes">, assetId: string, label = ""): boolean {
  const hook = project.scenes[0];
  const inHook = hook?.assetId === assetId || (hook?.extraAssetIds ?? []).includes(assetId);
  return inHook && (isHotWaterLabel(label) || isPoolLabel(label));
}

async function geminiSeasonImage(key: string, jpeg: Buffer, prompt: string, family: Buffer | null = null, model = GEMINI_SEASON_MODEL): Promise<Buffer> {
  const familyPart = family ? [{ inlineData: { mimeType: "image/jpeg", data: (await sharp(family).rotate().jpeg({ quality: 90 }).toBuffer()).toString("base64") } }] : [];
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ inlineData: { mimeType: imageMime(jpeg), data: jpeg.toString("base64") } }, ...familyPart, { text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
  };
  if (!res.ok) throw new BadRequestError(`제미나이 계절 이미지 실패: ${data.error?.message ?? res.status}`);
  const b64 = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
  if (!b64) throw new BadRequestError("제미나이가 이미지를 주지 않았어요. 다시 눌러 주세요.");
  return Buffer.from(b64, "base64");
}

/** 검수 칸의 빠른 선택(이미지용)과 한국어 메모를 영어 한 줄로. 아무것도 없으면 빈 문자열. */
async function reviewFixFor(asset: Asset, settings: Awaited<ReturnType<typeof getSettings>>): Promise<string> {
  const chips = fixText(asset.reviewFixes, "image");
  const note = asset.reviewNote?.trim()
    ? (await callProvider(settings, REVIEW_NOTE_TO_ENGLISH, asset.reviewNote.trim(), false).catch(() => asset.reviewNote?.trim() ?? ""))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 400)
    : "";
  return [chips, note].filter(Boolean).join(" ");
}

export async function startSeasonImage(id: string, assetId: string): Promise<SeasonResult> {
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const asset = findAsset(project, assetId);
  if (asset.seasonJobId) return { project, status: "processing" };
  // A clip plays instead of the photo, so a season image under it would never be seen.
  // A photo with a clip gets a draft image beside it; the clip stays until a new clip is made (메이 12/14 「영상이 사라지는 거야?」).
  if (asset.animateJobId) throw new BadRequestError("영상을 만드는 중이에요. 다 만든 뒤에 이미지를 다시 만들어 주세요.");
  const season = resolveSeason(project.style.season);
  // Always repaint from the photo before any earlier season image, so seasons can be switched cleanly.
  const source = asset.preSeasonFile ?? asset.file;
  const raw = await fs.readFile(projectFilePath(id, source));
  // 메이 12/21: 사람이 있는 사진(수강생이 올린 것 등)은 사람을 지우지 않고 그대로 둔다 — 아직 안 본 사진은 AI가 한 번 본다
  // 메이 12/21 「대본에 따라 사람 모습 · 기본으로 다 적용」: 대본 문장으로 누가 무엇을 하는지 먼저 정한다
  const planned = (await planScenePeople(id, [assetId]).catch(() => project)).assets.find((a) => a.id === assetId) ?? asset;
  const checked = planned.people || planned.hasPeople !== undefined ? planned : (await ensurePeopleChecked(id, [assetId]).catch(() => project)).assets.find((a) => a.id === assetId) ?? planned;
  // 메이 12/27: 사람 배치를 먼저 정한 뒤 자른다 — 사람을 지우는 광고 사진은 자를 위치가 동물 쪽으로 바뀐다
  const after = await getProject(id);
  if (!after.scenes.some((s) => s.assetId === assetId || s.extraAssetIds.includes(assetId)) && project.scenes.some((s) => s.assetId === assetId || s.extraAssetIds.includes(assetId)))
    throw new BadRequestError("모델이 화면 대부분인 광고 사진이라, 사람을 빼면 남는 게 없어서 장면에서 뺐어요.");
  const people = assetPeople(checked);
  const removing = people === "none" && assetShowsPeople(checked) && isOtherPeoplePhoto(checked);
  const framed = await frameSubject916(raw, source === asset.file ? await ensureFocusX(id, assetId, raw) : 0.5, removing ? checked.subjectW : undefined);
  const bytes = framed.bytes;
  const familyPhoto =
    people === "family" && settings.familyPhotoFile ? await fs.readFile(resolveDataPath(settings.familyPhotoFile)).catch(() => null) : null;
  const base = buildSeasonPrompt(season, sceneLineFor(project, assetId), {
    label: asset.label,
    place: asset.place,
    people,
    hand: checked.sceneHand,
    door: checked.sceneDoor,
    action: checked.sceneAction,
    hasPeople: assetShowsPeople(checked),
    otherPeople: isOtherPeoplePhoto(checked),
    familyMembers: settings.familyMembers,
    momSleeves: settings.momSleeves,
    faceHidden: settings.familyFaceHidden,
    hasFamilyPhoto: Boolean(familyPhoto),
    look: refLook(refReelFor(project.product)),
  });
  // 메이 12/14 수강생 「검수에 『눈 더 많이』 쓰고 겨울 이미지 다시 눌렀는데」: 이 길만 검수 칸을 안 읽었다 → 영상처럼 붙인다.
  const fix = await reviewFixFor(asset, settings);
  // 수강생이 한국어로 직접 쓴 프롬프트: 영어로 바꿔 자동 프롬프트(계절·사람·한국인 규칙) 뒤에 「이걸 먼저 따르라」로 붙인다.
  const own = asset.imagePromptKo?.trim()
    ? (await callProvider(settings, PROMPT_KO_TO_ENGLISH, asset.imagePromptKo.trim(), false).catch(() => asset.imagePromptKo!.trim())).replace(/\s+/g, " ").trim().slice(0, 500)
    : "";
  const withOwn = own ? `${base} The creator's own description of this picture (follow it first): ${own}` : base;
  const filled = framed.padded && !removing
    ? `${withOwn} The top and bottom of this picture are only blurred filler: repaint them as the same place continuing naturally, with no new roof, sky, people or structures.`
    : withOwn;
  const prompt = fix ? `${filled} Fix from review: ${fix}` : filled;
  // Gemini key first: Nano Banana 3 straight from Google (about 48원, newer than Replicate's nano-banana at 55원).
  if (settings.geminiKey.trim()) {
    const jobId = `gemini-${newId()}`;
    await setJob(id, assetId, jobId);
    try {
      const image = await geminiSeasonImage(settings.geminiKey.trim(), bytes, prompt, familyPhoto, seasonModelFor(project, assetId, season, asset.label));
      // 사람을 지우는 광고 사진은 대본 장면으로 새 구도를 그리므로 원본 구도 비교를 하지 않는다 (메이 12/27)
      if (!removing) await rejectUnrelated(bytes, image);
      return { project: await attachSeasonImage(id, assetId, jobId, image), status: "succeeded" };
    } catch (error) {
      await setJob(id, assetId, undefined);
      throw error;
    }
  }
  const prediction = await createSeasonImagePrediction(
    settings,
    imageDataUri(bytes, "photo.jpg"),
    prompt,
    familyPhoto ? [imageDataUri(familyPhoto, settings.familyPhotoFile ?? "family.jpg")] : [],
  );
  return { project: await setJob(id, assetId, prediction.id), status: "starting" };
}

/**
 * Swaps the photo for the finished season image. Like AI clips, several pollers may finish the same job:
 * only the one that still sees the job pending attaches; the others delete their copy.
 */
async function attachSeasonImage(id: string, assetId: string, jobId: string, buffer: Buffer): Promise<Project> {
  const { ext, width, height } = inspectImage(buffer);
  const file = path.posix.join("assets", `${assetId}-season-${newId()}.${ext}`);
  const target = projectFilePath(id, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, buffer);
  let replaced: string | undefined;
  let attached = false;
  try {
    const project = await updateProject(id, (p) => {
      const asset = findAsset(p, assetId);
      if (asset.seasonJobId !== jobId) return p;
      attached = true;
      if (asset.videoFile) {
        if (asset.draftFile) replaced = asset.draftFile;
        return { ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, draftFile: file, seasonJobId: undefined } : a)) };
      }
      const preSeasonFile = asset.preSeasonFile ?? asset.file;
      // An earlier season image of this photo is dropped; the untouched photo stays as preSeasonFile.
      if (asset.preSeasonFile) replaced = asset.file;
      const season = resolveSeason(p.style.season);
      return {
        ...p,
        assets: p.assets.map((a) =>
          a.id === assetId
            ? {
                ...a,
                file,
                width,
                height,
                season,
                preSeasonFile,
                seasonJobId: undefined,
                // 메이 12/16 「훅 영상이 엉망」: 원래 사진을 보고 쓴 영상 프롬프트(「나무 디딤길」)가 계절 이미지엔 없는 걸
                // 그리게 했다 → 새 이미지가 들어오면 프롬프트를 비워, 영상 만들기 전에 AI가 새 이미지를 보고 다시 쓰게 한다.
                videoPrompt: undefined,
                videoPromptKo: undefined,
                // 검수로 다시 그린 사진: 고칠 점을 비우고 「다시 그림 v2」 표시 (영상 다시 만들기와 같게)
                ...(a.review === "image" ? { review: "ok" as const, reviewFixes: [], reviewNote: "", revision: (a.revision ?? 1) + 1 } : {}),
              }
            : a,
        ),
      };
    });
    if (!attached) await deleteProjectFile(id, file);
    return project;
  } catch (error) {
    await deleteProjectFile(id, file);
    throw error;
  } finally {
    if (replaced && replaced !== file) await deleteProjectFile(id, replaced);
  }
}

export async function pollSeasonImage(id: string, assetId: string): Promise<SeasonResult> {
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const asset = findAsset(project, assetId);
  if (!asset.seasonJobId) {
    if (asset.season || asset.draftFile) return { project, status: "succeeded" };
    return { project, status: "failed", error: "진행 중인 계절 이미지 작업이 없어요." };
  }
  const prediction = await getPrediction(settings, asset.seasonJobId);
  if (prediction.status === "succeeded") {
    const url = outputFileUrl(prediction.output);
    if (!url) return { project: await setJob(id, assetId, undefined), status: "failed", error: missingOutputMessage(prediction) };
    const buffer = await downloadPredictionFile(url, { settings, id: asset.seasonJobId });
    const source = asset.preSeasonFile ?? asset.file;
    const raw = await fs.readFile(projectFilePath(id, source)).catch(() => null);
    if (raw) {
      const sent = await frameSubject916(raw, source === asset.file ? await ensureFocusX(id, assetId, raw).catch(() => 0.5) : 0.5, asset.people === "none" && isOtherPeoplePhoto(asset) ? asset.subjectW : undefined).then((f) => f.bytes).catch(() => raw);
      if (!(asset.people === "none" && assetShowsPeople(asset) && isOtherPeoplePhoto(asset)) && (await layoutMatch(sent, buffer).catch(() => 1)) < MIN_LAYOUT_MATCH) {
        return {
          project: await setJob(id, assetId, undefined),
          status: "failed",
          error: "AI가 원본과 전혀 다른 곳을 그렸어요. 원본 사진은 그대로 뒀으니 한 번 더 눌러 주세요.",
        };
      }
    }
    return { project: await attachSeasonImage(id, assetId, asset.seasonJobId, buffer), status: "succeeded" };
  }
  if (prediction.status === "failed" || prediction.status === "canceled") {
    return {
      project: await setJob(id, assetId, undefined),
      status: "failed",
      error: prediction.error?.trim() || "계절 이미지 생성이 실패했어요.",
    };
  }
  return { project, status: "processing" };
}

/** Puts the original photo back and deletes the season image. */
export async function undoSeasonImage(id: string, assetId: string): Promise<Project> {
  const project = await getProject(id);
  const asset = findAsset(project, assetId);
  if (!asset.preSeasonFile) return project;
  const original = asset.preSeasonFile;
  const { width, height } = inspectImage(await fs.readFile(projectFilePath(id, original)));
  const seasonFile = asset.file;
  const updated = await updateProject(id, (p) => ({
    ...p,
    assets: p.assets.map((a) =>
      a.id === assetId ? { ...a, file: original, width, height, season: undefined, preSeasonFile: undefined } : a,
    ),
  }));
  if (seasonFile !== original) await deleteProjectFile(id, seasonFile);
  return updated;
}

/**
 * The draft image becomes the photo (the clip stays). Used when the 메이 Flow 도우미 brings back a clip it made FROM that
 * draft, and by 「사진을 이 이미지로」 — 메이 12/15 수강생 「영상과 사진이 다르게 나와요」: Flow 이미지가 새 이미지 칸에만
 * 남고 사진은 옛 것이라 확대의 「사진」이 영상과 달랐다.
 */
export async function promoteDraftImage(id: string, assetId: string): Promise<Project> {
  const before = findAsset(await getProject(id), assetId);
  if (!before.draftFile) return getProject(id);
  const dims = inspectImage(await fs.readFile(projectFilePath(id, before.draftFile)));
  let oldPhoto: string | undefined;
  const project = await updateProject(id, (p) => ({
    ...p,
    assets: p.assets.map((a) => {
      if (a.id !== assetId || !a.draftFile) return a;
      if (a.preSeasonFile) oldPhoto = a.file; // an earlier AI image is dropped; the untouched photo stays for 「원래 사진으로」
      return { ...a, file: a.draftFile, width: dims.width, height: dims.height, preSeasonFile: a.preSeasonFile ?? a.file, season: resolveSeason(p.style.season), draftFile: undefined, videoPrompt: undefined, videoPromptKo: undefined };
    }),
  }));
  if (oldPhoto) await deleteProjectFile(id, oldPhoto);
  return project;
}

/** Throws away the draft image; the photo and its clip stay as they are. */
export async function discardDraftImage(id: string, assetId: string): Promise<Project> {
  let draft: string | undefined;
  const project = await updateProject(id, (p) => {
    const asset = findAsset(p, assetId);
    draft = asset.draftFile;
    return { ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, draftFile: undefined } : a)) };
  });
  if (draft) await deleteProjectFile(id, draft);
  return project;
}
