import { z } from "zod";
import { blurNewFaces } from "@/lib/server/face-blur";
import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";
import { visionReady } from "@/lib/server/photo-classify";
import { pickBestPhotos } from "@/lib/server/photo-pick";
import { MAX_ASSETS, MAX_SPARE_ASSETS, type Asset } from "@/lib/types";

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
 * 들어온 사진을, 안 고른 사진까지 합쳐 다시 고른다. 장면에 쓰인 사진·AI로 고친 사진·영상 붙은 사진·후기 사진은 그대로 둔다.
 */
export const PUT = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const settings = await getSettings();
  if (!visionReady(settings)) throw new BadRequestError("AI로 사진을 고르려면 설정에 Gemini(또는 OpenAI) 키가 필요해요.");
  const project = await getProject(id);
  const inScenes = new Set(project.scenes.flatMap((s) => [s.assetId, ...s.extraAssetIds]));
  const locked = (a: Asset) => inScenes.has(a.id) || Boolean(a.videoFile || a.preSeasonFile || a.draftFile || a.fromReview);
  const keep = project.assets.filter(locked);
  const pool = [...project.assets.filter((a) => !locked(a)), ...(project.spareAssets ?? [])];
  const limit = Math.max(0, MAX_ASSETS - keep.length);
  if (pool.length === 0 || limit === 0) throw new BadRequestError("다시 고를 사진이 없어요. 장면에 쓰였거나 AI로 고친 사진은 그대로 둬요.");
  // pickBestPhotos skips ranking when everything fits — rank anyway by asking for one fewer, then put the last one back.
  const picked = await pickBestPhotos(id, pool, pool.length <= limit ? Math.max(1, pool.length - 1) : limit, settings);
  if (picked.aiError) throw new BadRequestError(`AI가 사진을 고르지 못했어요 (${picked.aiError}). 잠시 뒤 다시 눌러 주세요.`);
  const kept = pool.length <= limit ? [...picked.kept, ...picked.spare] : picked.kept;
  const spare = pool.length <= limit ? [] : picked.spare;
  const updated = await updateProject(id, (p) => ({
    ...p,
    assets: [...keep, ...kept].slice(0, MAX_ASSETS),
    spareAssets: spare.slice(0, MAX_SPARE_ASSETS),
  }));
  const { project: blurred } = await blurNewFaces(id).catch(() => ({ project: updated }));
  return Response.json({ project: blurred, kept: kept.length, locked: keep.length });
});
