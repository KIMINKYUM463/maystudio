import { ensurePeopleChecked, fillMissingVideoPrompts } from "./photo-prompts";
import { crop916 } from "./season-asset";
import sharp from "sharp";
import { ensureFocusX } from "./photo-focus";
import { promises as fs } from "node:fs";
import { buildVideoPrompt, detectPromptType, finalVideoPrompt, labelHints, pickedMoveLine, type PromptTypeId, type VideoPeople } from "../script/video-prompts";
import type { Project } from "../types";
import { NARRATION_TAIL_SEC, sceneDurationSec } from "../video/props";
import { deleteProjectFile, inspectImage, saveVideoClip } from "./assets";
import { assetVideoPeople, needsNewImageFirst, OTHER_PEOPLE_VIDEO_BLOCK, REVIEW_REF_NOTE, resolveSeason } from "../script/season-prompts";
import { smoothClip } from "./video-smooth";
import { fixText } from "../script/review-fixes";
import { callProvider } from "./llm";
import { PROMPT_KO_TO_ENGLISH, REVIEW_NOTE_TO_ENGLISH } from "./review-translate";
import { BadRequestError } from "./http";
import {
  createI2vPrediction,
  downloadPredictionFile,
  getPrediction,
  isTransientFailure,
  rerunPrediction,
  imageDataUri,
  missingOutputMessage,
  outputFileUrl,
  cancelPrediction,
  modelIdFor,
  type Prediction,
} from "./replicate";
import { getProject, getSettings, projectFilePath, updateProject } from "./store";
import { forgetOmniJob, isOmniJob, isOmniModel, omniJob, startOmniJob } from "./gemini-omni";

/** Seedance 1 Pro Fast clips start exactly on the photo → the editor uses them from frame 0 (no 0.5s lead trim). */
function startsOnPhoto(prediction: Prediction): boolean {
  return Boolean(prediction.model?.includes("seedance-1-pro-fast"));
}

/**
 * 메이 12/14 「그냥 2초로 하는 건 어때」: one photo is on screen ~1.8s on average, so a 2s clip covers it; a shot longer than
 * 2.2s gets 3s (longer shots get whole seconds up to 6). Photos not placed in a scene yet get 2s.
 */
export function clipSecondsFor(project: Project, assetId: string): number {
  const scene = project.scenes.find((s) => s.assetId === assetId || s.extraAssetIds.includes(assetId));
  if (!scene) return 2;
  // On screen a scene lasts its voice + the sentence gap; with several photos the cuts follow subtitle phrases, so one
  // photo can get ~30% more than an even share (메이 12/14: a 2.27s hook shot froze on a 2s clip).
  const sceneSec = sceneDurationSec(scene, true, NARRATION_TAIL_SEC);
  const shots = 1 + scene.extraAssetIds.length;
  const shotSec = shots > 1 ? (sceneSec / shots) * 1.3 : sceneSec;
  // A Seedance clip loses its first 0.2s and may play down to 0.85x, so a 2s clip covers ~2.05s on screen.
  if (shotSec <= 2.05) return 2;
  if (shotSec <= 3.2) return 3;
  return Math.min(6, Math.ceil(shotSec / 0.85 + 0.2));
}

/** Water, steam, fire, night lights: the prompt already asks for a locked-off tripod — Seedance gets the real switch too. */
export function wantsFixedCamera(prompt: string): boolean {
  return /locked-off|camera does not move|tripod/i.test(prompt);
}

const PROMPT_TYPE_IDS = new Set<string>(["hotspring", "pool", "night", "fire", "kiln", "food", "interior", "view", "nature"]);

export type AnimateStatus = "starting" | "processing" | "succeeded" | "failed";
export type AnimateResult = { project: Project; status: AnimateStatus; error?: string; note?: string };

/** 이미 한 번 다시 만든 작업 (두 번째 실패는 그대로 알린다). */
const RETRIED_JOBS = new Set<string>();

async function setJob(id: string, assetId: string, animateJobId: string | undefined): Promise<Project> {
  return updateProject(id, (p) => ({
    ...p,
    assets: p.assets.map((a) => (a.id === assetId ? { ...a, animateJobId } : a)),
  }));
}

/**
 * Attaches the finished clip of job `jobId`. Several pollers (two tabs, or the live and dev servers) can
 * finish the same job at once: only the one that still sees the job pending attaches; the others drop
 * their copy, so the photo never points at a file another poller deleted.
 */
/**
 * 메이 12/27 폰 「6개 요청했는데 처음 1개만 들어옴」: 폰은 다 만든 영상을 받아 저장하는 데 1분이 넘게 걸릴 때가 있는데,
 * 확인할 때마다 받기를 처음부터 다시 걸어서 받기가 계속 쌓였다 → 한 작업은 한 번만 받고, 받는 동안의 확인은 「만드는 중」으로 바로 답한다.
 */
// 12/28: 폰에서 사파리가 뒤로 가면(카톡·사진 찍기) 받던 요청이 끝나지도 실패하지도 않고 멈출 수 있다 → 90초 넘은 받기는 버리고 새로 받는다
// 12/28: 느린 와이파이에서 받는 중인 걸 90초마다 처음부터 다시 받아 버렸다 → 「마지막으로 뭔가 받은 때」부터 2분 조용할 때만 새로 받는다.
const fetching = new Map<string, { job: Promise<Project>; since: number }>();
const FETCH_STALE_MS = 120_000;
const fetchNotes = new Map<string, { text: string; since: number }>();
function fetchNote(jobId: string): string | undefined {
  const n = fetchNotes.get(jobId);
  // 「v1228d」: 폰이 새 코드를 받았는지 캡처만 보고 알 수 있게
  return n ? `${n.text} · ${Math.round((Date.now() - n.since) / 1000)}초 (v1228i)` : undefined;
}
function fetchAndAttach(id: string, assetId: string, jobId: string, url: string, settings: Awaited<ReturnType<typeof getSettings>>, full: boolean): Promise<Project> {
  const known = fetching.get(jobId);
  if (known && Date.now() - known.since < FETCH_STALE_MS) return known.job;
  // 12/28: 폰에서 어디서 막히는지 화면에 보이게 단계를 적어 둔다 (받는 중 → 저장 중 → 실패 이유)
  const started = Date.now();
  fetchNotes.set(jobId, { text: "영상 받기 시작", since: started });
  const entry = { job: undefined as unknown as Promise<Project>, since: Date.now() };
  const job = downloadPredictionFile(url, { settings, id: jobId }, (text) => {
    entry.since = Date.now();
    fetchNotes.set(jobId, { text, since: started });
  }).then(
    (buffer) => {
      fetchNotes.set(jobId, { text: `받음 ${(buffer.byteLength / 1e6).toFixed(1)}MB · 저장 중`, since: Date.now() });
      return attachClip(id, assetId, jobId, buffer, full).catch((error: unknown) => {
        fetchNotes.set(jobId, { text: `저장 실패: ${error instanceof Error ? error.message : String(error)}`, since: Date.now() });
        throw error;
      });
    },
    (error: unknown) => {
      fetchNotes.set(jobId, { text: `받기 실패: ${error instanceof Error ? error.message : String(error)}`, since: Date.now() });
      throw error;
    },
  );
  entry.job = job;
  fetching.set(jobId, entry);
  const done = () => void (fetching.get(jobId) === entry && fetching.delete(jobId));
  void job.then(done, done);
  return job;
}
/** Waits up to `ms` for the clip; null while it is still being fetched. */
function attachedWithin(job: Promise<Project>, ms: number): Promise<Project | null> {
  return Promise.race([job, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

async function attachClip(id: string, assetId: string, jobId: string, buffer: Buffer, full = false): Promise<Project> {
  const videoFile = await saveVideoClip(id, assetId, await smoothClip(buffer), { full });
  let previous: string | undefined;
  let oldPhoto: string | undefined;
  let attached = false;
  const before = (await getProject(id)).assets.find((a) => a.id === assetId);
  const draftDims = before?.animateFromDraft && before.draftFile
    ? await fs.readFile(projectFilePath(id, before.draftFile)).then((b) => inspectImage(b)).catch(() => null)
    : null;
  try {
    const project = await updateProject(id, (p) => {
      const asset = p.assets.find((a) => a.id === assetId);
      if (!asset) throw new BadRequestError("사진을 찾을 수 없습니다.");
      if (asset.animateJobId !== jobId) return p;
      attached = true;
      previous = asset.videoFile;
      // Clip made from the draft image: the draft becomes the photo now, never before (the old clip stayed till here).
      const swap =
        asset.animateFromDraft && asset.draftFile && draftDims
          ? (() => {
              if (asset.preSeasonFile) oldPhoto = asset.file;
              return {
                file: asset.draftFile,
                width: draftDims.width,
                height: draftDims.height,
                preSeasonFile: asset.preSeasonFile ?? asset.file,
                season: resolveSeason(p.style.season),
                draftFile: undefined,
              };
            })()
          : {};
      return {
        ...p,
        assets: p.assets.map((a) =>
          a.id === assetId
            ? { ...a, ...swap, animateFromDraft: undefined, videoFile, animateJobId: undefined, clipEndSec: undefined, clipStartSec: undefined, ...(a.review === "video" || a.review === "image" ? { review: "ok" as const, reviewFixes: [], reviewNote: "", revision: (a.revision ?? 1) + 1 } : {}) }
            : a,
        ),
      };
    });
    if (!attached) await deleteProjectFile(id, videoFile);
    return project;
  } catch (error) {
    await deleteProjectFile(id, videoFile);
    throw error;
  } finally {
    if (previous && previous !== videoFile) await deleteProjectFile(id, previous);
    if (oldPhoto) await deleteProjectFile(id, oldPhoto);
  }
}

export async function startAssetAnimate(
  id: string,
  assetId: string,
  options: { promptType?: string; withPeople?: boolean; peopleMode?: VideoPeople; fix?: string; fromDraft?: boolean } = {},
): Promise<AnimateResult> {
  const [loaded, settings] = await Promise.all([getProject(id), getSettings()]);
  // 메이 12/16: 장면에 손으로 넣은 사진은 AI 영상 프롬프트가 없다 → 만들기 전에 AI가 사진을 보고 써 둔다
  const prompted = options.promptType ? loaded : await fillMissingVideoPrompts(id, [assetId]).catch(() => loaded);
  // 메이 12/21: 사람이 있는 사진은 「사람 없음」 대신 사진 속 사람 그대로 (아직 안 본 사진은 AI가 한 번 본다)
  const project = options.peopleMode ? prompted : await ensurePeopleChecked(id, [assetId]).catch(() => prompted);
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) throw new BadRequestError("사진을 찾을 수 없습니다.");
  if (asset.animateJobId) return { project, status: "processing" };
  if (!options.fromDraft && needsNewImageFirst(asset)) throw new BadRequestError(asset.fromReview ? REVIEW_REF_NOTE : OTHER_PEOPLE_VIDEO_BLOCK);
  const type = PROMPT_TYPE_IDS.has(options.promptType ?? "") ? (options.promptType as PromptTypeId) : detectPromptType(asset.label, asset.group);
  // A photo set to 「우리 가족」 has people in it now, so the clip must not be told "no people" (메이 12/10);
  // a photo that already shows people keeps them (메이 12/21).
  const people: VideoPeople =
    options.peopleMode ?? (options.withPeople !== undefined ? (options.withPeople ? "same" : "none") : assetVideoPeople(asset));
  // The AI's per-photo line wins unless the user picked a template type by hand.
  // 수강생이 한국어로 직접 쓴 영상 프롬프트가 있으면 그걸 영어로 바꿔 쓴다 (안전 문장은 finalVideoPrompt가 붙인다).
  const ownKo = asset.videoPromptKo?.trim();
  const own = ownKo
    ? (await callProvider(settings, PROMPT_KO_TO_ENGLISH, ownKo, false).catch(() => ownKo)).replace(/\s+/g, " ").trim().slice(0, 500)
    : "";
  const picked = pickedMoveLine(asset.videoMove, type);
  const hide = settings.familyFaceHidden;
  const base = own
    ? finalVideoPrompt(own, people, hide)
    : picked
      ? finalVideoPrompt(picked, people, hide)
      : asset.videoPrompt && !options.promptType
      ? finalVideoPrompt(asset.videoPrompt, people, hide)
      : buildVideoPrompt(type, people, hide);
  // 카드의 「AI 영상 다시 만들기」도 검수 고칠 점(버튼·메모)을 넣는다 (메이 12/11: 바로 다시 만들기 눌렀는데 적용되냐)
  let fix = options.fix?.trim() ?? "";
  if (!fix && (asset.review === "video" || asset.review === "image")) {
    const chips = fixText(asset.reviewFixes, "video");
    const note = asset.reviewNote?.trim()
      ? (
          await callProvider(settings, REVIEW_NOTE_TO_ENGLISH, `Last prompt: ${base.slice(0, 600)}\nReviewer note (Korean): ${asset.reviewNote.trim()}`, false).catch(() => "")
        )
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 400)
      : "";
    fix = [chips, note].filter(Boolean).join(" ");
  }
  const hinted = [base, labelHints(asset.label)].filter(Boolean).join(" ");
  const prompt = fix ? `${hinted} Fix from review: ${fix}` : hinted;
  const fromDraft = Boolean(options.fromDraft && asset.draftFile);
  const bytes = await fs.readFile(projectFilePath(id, fromDraft ? asset.draftFile! : asset.file));
  // Seedance follows the photo's own shape and ignores aspect_ratio: a 4:3 listing photo came back as a 1664×1248 landscape
  // clip (메이 2026-12-11). Every model gets a 9:16 still, so every clip is vertical.
  const cropped = await crop916(bytes, fromDraft ? 0.5 : await ensureFocusX(id, assetId, bytes).catch(() => 0.5)).catch(() => bytes);
  // 메이 12/19 웹 수강생 「모든 컷 cannot identify image file」: 홈페이지 큰 사진은 자른 뒤에도 몇 MB → 시작·끝 프레임 두 번 실려
  // Replicate가 못 읽었다. 영상은 720p라 세로 1920px이면 충분 → 그 이하로 줄여서 보낸다
  const vertical = await shrinkStill(cropped).catch(() => cropped);
  const still = imageDataUri(vertical, vertical === bytes ? asset.file : "still.jpg");
  // 메이 12/25: Gemini Omni 1.2 Flash = 설정의 Gemini 키로 (Replicate 아님). 끝 장면 지정 없이 사진 + 프롬프트.
  if (isOmniModel(modelIdFor(settings))) {
    const jpeg = await sharp(vertical).jpeg({ quality: 90 }).toBuffer().catch(() => vertical);
    const jobId = startOmniJob(settings, jpeg, "image/jpeg", prompt, clipSecondsFor(project, assetId));
    const started = await setJob(id, assetId, jobId);
    return {
      project: await updateProject(id, (p) => ({ ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, animateFromDraft: fromDraft } : a)) })).catch(() => started),
      status: "starting",
    };
  }
  // 사람 없는 장소 컷: 마지막 장면도 원본 사진 → 차·사람이 들어와 머무는 영상이 안 나온다 (메이 12/13 자갈 마당 트럭)
  const prediction = await createI2vPrediction(settings, still, prompt, people === "none" ? still : undefined, {
    durationSec: clipSecondsFor(project, assetId),
    // 메이 12/14: no locked camera — every clip gets a camera move
    cameraFixed: false,
  });
  const started = await setJob(id, assetId, prediction.id);
  return {
    project: await updateProject(id, (p) => ({ ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, animateFromDraft: fromDraft } : a)) })).catch(() => started),
    status: "starting",
  };
}

/**
 * 「멈추기」 (메이 12/13 「만드는 중에서 안 넘어가고 버튼이 막혀서 다시 만들 수가 없어」): clears the job so the photo can be
 * made again. If Replicate already finished, the clip is still taken first; otherwise the job is cancelled there (free).
 */
export async function stopAssetAnimate(id: string, assetId: string): Promise<AnimateResult> {
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) throw new BadRequestError("사진을 찾을 수 없습니다.");
  const jobId = asset.animateJobId;
  if (!jobId) return { project, status: asset.videoFile ? "succeeded" : "failed" };
  if (isOmniJob(jobId)) {
    const job = omniJob(jobId);
    forgetOmniJob(jobId);
    if (job?.status === "succeeded") {
      try {
        return { project: await attachClip(id, assetId, jobId, job.buffer), status: "succeeded" };
      } catch {
        /* fall through: free the photo */
      }
    }
    return { project: await setJob(id, assetId, undefined), status: "failed", error: "멈췄어요. 다시 만들 수 있어요." };
  }
  const prediction = await getPrediction(settings, jobId).catch(() => null);
  if (prediction?.status === "succeeded") {
    const url = outputFileUrl(prediction.output);
    if (url) {
      try {
        const attached = await attachedWithin(fetchAndAttach(id, assetId, jobId, url, settings, startsOnPhoto(prediction)), 40_000);
        if (attached) return { project: attached, status: "succeeded" };
        throw new BadRequestError("다 만든 영상을 받는 중이에요. 잠시 후 저절로 붙어요.");
      } catch (error) {
        if (error instanceof BadRequestError && /받는 중/.test(error.message)) throw error;
        // 메이 12/27 폰: 다 만든 영상을 못 받았는데 작업을 지워 버려 「멈췄어요」만 뜨고 영상이 사라졌다 → 작업은 남기고 다시 누르게 한다
        throw new BadRequestError("다 만든 영상을 받지 못했어요. 와이파이에 연결한 뒤 잠시 후 다시 눌러 주세요. (만든 뒤 1시간 안에 받아야 해요)");
      }
    }
  } else if (prediction && (prediction.status === "starting" || prediction.status === "processing")) {
    await cancelPrediction(settings, jobId).catch(() => {});
  }
  return { project: await setJob(id, assetId, undefined), status: "failed", error: "멈췄어요. 다시 만들 수 있어요." };
}

export async function pollAssetAnimate(id: string, assetId: string): Promise<AnimateResult> {
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) throw new BadRequestError("사진을 찾을 수 없습니다.");
  if (!asset.animateJobId) {
    if (asset.videoFile) return { project, status: "succeeded" };
    return { project, status: "failed", error: "진행 중인 영상 작업이 없어요." };
  }
  if (isOmniJob(asset.animateJobId)) {
    const jobId = asset.animateJobId;
    const job = omniJob(jobId);
    if (job?.status === "processing") return { project, status: "processing" };
    forgetOmniJob(jobId);
    if (job?.status === "succeeded") return { project: await attachClip(id, assetId, jobId, job.buffer), status: "succeeded" };
    return {
      project: await setJob(id, assetId, undefined),
      status: "failed",
      error: job?.error ?? "만들던 제미나이 영상이 끊겼어요(페이지를 닫았거나 앱을 다시 켰어요). 다시 만들어 주세요.",
    };
  }
  // 12/28 폰 「확인 실패: Load failed」가 어느 단계인지 몰라서 단계 이름을 붙여 알린다.
  const tag = (step: string) => (error: unknown): never => {
    throw new Error(`${step}: ${error instanceof Error ? error.message : String(error)} (v1228i)`);
  };
  const prediction = await getPrediction(settings, asset.animateJobId).catch(tag("리플리케이트 상태 확인 실패"));
  if (prediction.status === "succeeded") {
    const url = outputFileUrl(prediction.output);
    if (!url) return { project: await setJob(id, assetId, undefined), status: "failed", error: missingOutputMessage(prediction) };
    const attached = await attachedWithin(fetchAndAttach(id, assetId, asset.animateJobId, url, settings, startsOnPhoto(prediction)), 20_000).catch(
      tag(fetchNotes.get(asset.animateJobId)?.text.startsWith("저장 실패") ? "영상 저장 실패" : "영상 받기 실패"),
    );
    return attached ? { project: attached, status: "succeeded" } : { project, status: "processing", note: fetchNote(asset.animateJobId) };
  }
  // 메이 12/16: Replicate 쪽 일시 오류(internal error 등)는 같은 입력으로 한 번 알아서 다시 만든다 (실패한 작업은 요금이 안 나간다)
  if (prediction.status === "failed" && !RETRIED_JOBS.has(asset.animateJobId) && isTransientFailure(prediction.error)) {
    const again = await rerunPrediction(settings, prediction).catch(() => null);
    if (again) {
      RETRIED_JOBS.add(again.id);
      return { project: await setJob(id, assetId, again.id), status: "processing" };
    }
  }
  if (prediction.status === "failed" || prediction.status === "canceled") {
    return {
      project: await setJob(id, assetId, undefined),
      status: "failed",
      error: prediction.error?.trim() || "Replicate 영상 생성이 실패했어요.",
    };
  }
  return { project, status: "processing" };
}

/** 영상 시작 사진: 긴 변이 1920px을 넘으면 줄여서 JPG로 (Replicate에 보내는 크기를 작게). */
async function shrinkStill(buf: Buffer): Promise<Buffer> {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h || Math.max(w, h) <= 1920) return buf;
  const s = 1920 / Math.max(w, h);
  return sharp(buf).resize(Math.round(w * s), Math.round(h * s), { fit: "fill" }).jpeg({ quality: 90 }).toBuffer();
}
