import { deleteProjectFile, saveCoverFrame } from "@/lib/server/assets";
import { writeCoverText } from "@/lib/server/cover-text";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「AI로 커버 문구 쓰기」: a fresh 2-line thumbnail text into the first scene's caption (the cover). */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  if (!project.scenes.length) throw new BadRequestError("대본이 없어요. 먼저 대본을 만들어 주세요.");
  const cover = await writeCoverText(project, project.scenes, settings);
  if (!cover) throw new BadRequestError("썸네일 문구를 만들지 못했어요. 설정에서 AI 키를 확인하고 다시 눌러 주세요.");
  const updated = await updateProject(id, (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, caption: cover } : s)) }));
  return Response.json({ project: updated });
});

/** 「이 장면 쓰기」 (메이 12/16): 장면 영상에서 고른 한 화면을 커버 배경으로 저장한다. */
export const PUT = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const project = await getProject(id);
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new BadRequestError("썸네일로 쓸 화면을 고르세요.");
  // 쇼핑숏폼 자동 썸네일 화면 (메이 12/28 「썸네일 없더라도 첫 클립 첫 화면으로」) — 사용자가 고른 썸네일 칸은 건드리지 않는다
  if (form.get("auto") === "1" && project.shop) {
    const auto = await saveCoverFrame(id, Buffer.from(await file.arrayBuffer()));
    await deleteProjectFile(id, project.shop.autoCoverFile ?? undefined);
    const key = String(form.get("key") ?? "").slice(0, 300);
    const updated = await updateProject(id, (p) => (p.shop ? { ...p, shop: { ...p.shop, autoCoverFile: auto, autoCoverKey: key } } : p));
    return Response.json({ project: updated });
  }
  const assetId = String(form.get("assetId") ?? "").slice(0, 64) || null;
  const saved = await saveCoverFrame(id, Buffer.from(await file.arrayBuffer()));
  await deleteProjectFile(id, project.style.coverFrameFile ?? undefined);
  const updated = await updateProject(id, (p) => ({ ...p, style: { ...p.style, coverFrameFile: saved, coverAssetId: assetId ?? p.style.coverAssetId } }));
  return Response.json({ project: updated });
});

/** 영상 화면 커버를 지우고 사진 커버로 돌아간다. */
export const DELETE = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const project = await getProject(id);
  await deleteProjectFile(id, project.style.coverFrameFile ?? undefined);
  const updated = await updateProject(id, (p) => ({ ...p, style: { ...p.style, coverFrameFile: null, coverAssetId: null } }));
  return Response.json({ project: updated });
});
