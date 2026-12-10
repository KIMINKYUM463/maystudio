import { z } from "zod";
import { blurNewFaces } from "@/lib/server/face-blur";
import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { updateProject } from "@/lib/server/store";
import { MAX_ASSETS } from "@/lib/types";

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
