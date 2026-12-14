import { promises as fs } from "node:fs";
import path from "node:path";
import { ensureFocusX } from "./photo-focus";
import sharp from "sharp";
import { buildSeasonPrompt, defaultPeople, effectivePeople, resolveSeason } from "../script/season-prompts";
import type { Asset, Project } from "../types";
import { deleteProjectFile, inspectImage } from "./assets";
import { BadRequestError } from "./http";
import { fixText } from "../script/review-fixes";
import { callProvider } from "./llm";
import { REVIEW_NOTE_TO_ENGLISH } from "./review-translate";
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
  if (!w || !h) return bytes;
  const width = Math.min(w, Math.round((h * 9) / 16));
  const height = Math.min(h, Math.round((w * 16) / 9));
  // Cut around the photo's subject (focusX, from ensureFocusX), not sharp's "attention" pick, which kept a pillar and
  // dropped the hot tub (메이 2026-12-11). Tall photos are cut around the middle.
  const left = Math.max(0, Math.min(w - width, Math.round(focusX * w - width / 2)));
  const top = Math.max(0, Math.round((h - height) / 2));
  return sharp(base).extract({ left, top, width, height }).jpeg({ quality: 92 }).toBuffer();
}

/** Season image model on the Gemini API: Nano Banana 3 (메이 12/14 — 같은 값 48원, 가족 사진 4명을 2.1보다 잘 맞춤; Pro는 12/22 지원 중단). */
export const GEMINI_SEASON_MODEL = process.env.MAYSTUDIO_SEASON_MODEL ?? "gemini-nano-banana-3";

async function geminiSeasonImage(key: string, jpeg: Buffer, prompt: string, family: Buffer | null = null): Promise<Buffer> {
  const familyPart = family ? [{ inlineData: { mimeType: "image/jpeg", data: (await sharp(family).rotate().jpeg({ quality: 90 }).toBuffer()).toString("base64") } }] : [];
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_SEASON_MODEL}:generateContent`, {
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
  if (asset.videoFile || asset.animateJobId) {
    throw new BadRequestError("이미 AI 영상이 붙은 사진이에요. 영상을 지운 뒤 계절 이미지를 만들어 주세요.");
  }
  const season = resolveSeason(project.style.season);
  // Always repaint from the photo before any earlier season image, so seasons can be switched cleanly.
  const source = asset.preSeasonFile ?? asset.file;
  const raw = await fs.readFile(projectFilePath(id, source));
  const bytes = await crop916(raw, source === asset.file ? await ensureFocusX(id, assetId, raw) : 0.5);
  const people = effectivePeople(asset.people ?? defaultPeople(asset.label), asset.label);
  const familyPhoto =
    people === "family" && settings.familyPhotoFile ? await fs.readFile(resolveDataPath(settings.familyPhotoFile)).catch(() => null) : null;
  const base = buildSeasonPrompt(season, sceneLineFor(project, assetId), {
    label: asset.label,
    place: asset.place,
    people,
    familyMembers: settings.familyMembers,
    momSleeves: settings.momSleeves,
    hasFamilyPhoto: Boolean(familyPhoto),
  });
  // 메이 12/14 수강생 「검수에 『눈 더 많이』 쓰고 겨울 이미지 다시 눌렀는데」: 이 길만 검수 칸을 안 읽었다 → 영상처럼 붙인다.
  const fix = await reviewFixFor(asset, settings);
  const prompt = fix ? `${base} Fix from review: ${fix}` : base;
  // Gemini key first: Nano Banana 3 straight from Google (about 48원, newer than Replicate's nano-banana at 55원).
  if (settings.geminiKey.trim()) {
    const jobId = `gemini-${newId()}`;
    await setJob(id, assetId, jobId);
    try {
      const image = await geminiSeasonImage(settings.geminiKey.trim(), bytes, prompt, familyPhoto);
      await rejectUnrelated(bytes, image);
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
    if (asset.season) return { project, status: "succeeded" };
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
      const sent = await crop916(raw, source === asset.file ? await ensureFocusX(id, assetId, raw).catch(() => 0.5) : 0.5).catch(() => raw);
      if ((await layoutMatch(sent, buffer).catch(() => 1)) < MIN_LAYOUT_MATCH) {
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
