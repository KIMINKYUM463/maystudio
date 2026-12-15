import { z } from "zod";
import { blurNewFaces } from "@/lib/server/face-blur";
import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";
import { visionReady } from "@/lib/server/photo-classify";
import { pickBestPhotos } from "@/lib/server/photo-pick";
import { matchShotsByVision } from "@/lib/server/shot-match";
import { writePhotoPrompts } from "@/lib/server/photo-prompts";
import { MAX_ASSETS, MAX_SPARE_ASSETS, type Asset, type Project, type Scene, type Settings } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };
const bodySchema = z.object({ spareId: z.string(), replaceId: z.string().optional() });

/**
 * 안 고른 사진 넣기 (메이 2026-12-11): a photo the AI left out comes into the project. With `replaceId` it takes that photo's
 * place — same spot in the list and in every scene that used it — and the replaced photo goes back to the spare tray.
 */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const { spareId, replaceId } = bodySchema.parse(await readJsonBody(request));
  await updateProject(id, (p) => {
    const spare = (p.spareAssets ?? []).find((a) => a.id === spareId);
    if (!spare) throw new BadRequestError("안 고른 사진을 찾을 수 없어요. 화면을 새로고침해 주세요.");
    const rest = (p.spareAssets ?? []).filter((a) => a.id !== spareId);
    if (!replaceId) {
      if (p.assets.length >= MAX_ASSETS) throw new BadRequestError(`사진이 이미 ${MAX_ASSETS}장이에요. 바꿀 사진을 골라 주세요.`);
      return { ...p, assets: [...p.assets, spare], spareAssets: rest };
    }
    const out = p.assets.find((a) => a.id === replaceId);
    if (!out) throw new BadRequestError("바꿀 사진을 찾을 수 없어요.");
    return {
      ...p,
      assets: p.assets.map((a) => (a.id === replaceId ? spare : a)),
      // The swapped-out photo keeps its own files (AI image·clip) in the tray, so it can come back as it was.
      spareAssets: [out, ...rest],
      scenes: p.scenes.map((s) => ({
        ...s,
        assetId: s.assetId === replaceId ? spareId : s.assetId,
        extraAssetIds: s.extraAssetIds.map((x) => (x === replaceId ? spareId : x)),
      })),
    };
  });
  // Listing photos can show models: mosaic faces like a fresh import (never blocks the swap).
  const { project } = await blurNewFaces(id).catch(async () => ({ project: await (await import("@/lib/server/store")).getProject(id) }));
  return Response.json({ project });
});

/**
 * 「AI로 사진 다시 고르기」 (메이 12/15 「사진이 그냥 쿠팡 1번부터 들어가 있네」): 키가 없었거나 AI 분류가 실패해 쿠팡 순서로
 * 들어온 사진을, 안 고른 사진까지 합쳐 다시 고른다. AI로 고친 사진·영상 붙은 사진·후기 사진은 그대로 둔다.
 * 메이 12/15 「다시 고르기를 하면 대본에도 사진이 다시 골라져 들어가야 하는데」: 장면에 쓰였다는 이유로는 묶지 않고,
 * 다시 고른 뒤 대본 장면마다 사진을 다시 짝짓는다(고친 사진·영상이 붙은 장면은 그대로).
 */
export const PUT = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const settings = await getSettings();
  if (!visionReady(settings)) throw new BadRequestError("AI로 사진을 고르려면 설정에 Gemini(또는 OpenAI) 키가 필요해요.");
  const project = await getProject(id);
  const keep = project.assets.filter(locked);
  const pool = [...project.assets.filter((a) => !locked(a)), ...(project.spareAssets ?? [])];
  const limit = Math.max(0, MAX_ASSETS - keep.length);
  if (pool.length === 0 || limit === 0) throw new BadRequestError("다시 고를 사진이 없어요. AI로 고쳤거나 영상이 붙은 사진은 그대로 둬요.");
  // pickBestPhotos skips ranking when everything fits — rank anyway by asking for one fewer, then put the last one back.
  const picked = await pickBestPhotos(id, pool, pool.length <= limit ? Math.max(1, pool.length - 1) : limit, settings);
  if (picked.aiError) throw new BadRequestError(`AI가 사진을 고르지 못했어요 (${picked.aiError}). 잠시 뒤 다시 눌러 주세요.`);
  const kept = pool.length <= limit ? [...picked.kept, ...picked.spare] : picked.kept;
  const spare = pool.length <= limit ? [] : picked.spare;
  const assets = [...keep, ...kept].slice(0, MAX_ASSETS);
  const scenes = await rematchScenes({ ...project, assets }, settings).catch(() => fillMissing(project.scenes, assets));
  // 메이 12/16 7번 침실: 새로 장면에 들어간 사진은 AI 영상 프롬프트가 없어 이름(「…노천탕…카라반6호」) 기본 문장으로 영상이 만들어졌다
  // → 장면에 새로 들어간 사진도 대본 만들 때처럼 AI가 사진을 보고 영상 프롬프트를 쓴다(이미 있는 프롬프트는 그대로).
  const prompted = await writePhotoPrompts({ ...project, assets }, scenes, settings).catch(() => assets);
  const withPrompts = assets.map((a) => (a.videoPrompt ? a : { ...a, videoPrompt: prompted.find((x) => x.id === a.id)?.videoPrompt }));
  const updated = await updateProject(id, (p) => ({
    ...p,
    assets: withPrompts,
    spareAssets: spare.slice(0, MAX_SPARE_ASSETS),
    scenes,
    // 썸네일 배경으로 고른 사진이 빠졌으면 첫 장면 첫 사진으로
    style: p.style.coverAssetId && !assets.some((a) => a.id === p.style.coverAssetId) ? { ...p.style, coverAssetId: null } : p.style,
  }));
  const { project: blurred } = await blurNewFaces(id).catch(() => ({ project: updated }));
  return Response.json({ project: blurred, kept: kept.length, locked: keep.length, rematched: project.scenes.length > 0 });
});

/** AI로 고쳤거나 영상이 붙은 사진·후기 사진: 다시 고르기에서 빼지 않고, 그 사진을 쓰는 장면도 그대로 둔다. */
const locked = (a: Asset) => Boolean(a.videoFile || a.preSeasonFile || a.draftFile || a.fromReview);
const sceneIds = (s: Scene) => [s.assetId, ...s.extraAssetIds].filter((x): x is string => Boolean(x));

/**
 * 다시 고른 사진으로 대본 장면을 다시 짝짓는다. 고친 사진·영상이 붙은 사진을 쓰는 장면은 그대로 두고,
 * 나머지 장면만 그 사진들을 뺀 사진 중에서 AI가 내용을 보고 고른다.
 */
async function rematchScenes(project: Project, settings: Settings): Promise<Scene[]> {
  if (project.scenes.length === 0) return project.scenes;
  const lockedIds = new Set(project.assets.filter(locked).map((a) => a.id));
  const fixed = (s: Scene) => sceneIds(s).some((x) => lockedIds.has(x));
  const free = project.scenes.filter((s) => !fixed(s));
  if (free.length === 0) return project.scenes;
  const usedByFixed = new Set(project.scenes.filter(fixed).flatMap(sceneIds));
  const pool = project.assets.filter((a) => !usedByFixed.has(a.id));
  // 빠진 사진을 가리키는 장면은 AI가 못 채운 칸을 남은 사진으로 메우게 먼저 비워 둔다
  const matched = await matchShotsByVision({ ...project, assets: pool }, fillMissing(free, pool), settings);
  const byId = new Map(matched.map((s) => [s.id, s]));
  return fillMissing(
    project.scenes.map((s) => byId.get(s.id) ?? s),
    project.assets,
  );
}

/** 장면이 가리키는 사진이 사진 목록에 없으면 아직 덜 쓴 사진으로 바꾼다(장면 컷 수는 그대로). */
function fillMissing(scenes: Scene[], assets: Asset[]): Scene[] {
  const have = new Set(assets.map((a) => a.id));
  const use = new Map<string, number>();
  for (const id of scenes.flatMap(sceneIds)) if (have.has(id)) use.set(id, (use.get(id) ?? 0) + 1);
  const next = (prev?: string) => {
    const pick = [...assets]
      .filter((a) => a.id !== prev)
      .sort((a, b) => (use.get(a.id) ?? 0) - (use.get(b.id) ?? 0))[0];
    if (pick) use.set(pick.id, (use.get(pick.id) ?? 0) + 1);
    return pick?.id ?? null;
  };
  return scenes.map((scene) => {
    const ids = [scene.assetId, ...scene.extraAssetIds];
    if (ids.every((x) => x && have.has(x))) return scene;
    const out: string[] = [];
    for (const x of ids) {
      const id = x && have.has(x) ? x : next(out.at(-1));
      if (id) out.push(id);
    }
    const [assetId = null, ...extraAssetIds] = out;
    return { ...scene, assetId, extraAssetIds };
  });
}
