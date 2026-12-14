import { BadRequestError, route } from "@/lib/server/http";
import { analyzeRefVideo, REF_VIDEO_MAX_BYTES } from "@/lib/server/ref-video";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 수강생이 올린 레퍼런스 릴스 → 장면표(product.refReel) + 나레이션(product.refScript).
 * 영상 파일은 저장하지 않는다(제미나이에 보낸 뒤 그쪽 사본도 지움). 컷 시각은 브라우저가 재서 같이 보낸다.
 */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [, settings] = await Promise.all([getProject(id), getSettings()]);
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new BadRequestError("레퍼런스 영상(mp4)을 골라 주세요.");
  if (file.size > REF_VIDEO_MAX_BYTES) throw new BadRequestError("영상이 너무 커요(100MB까지). 릴스 원본 mp4를 올려 주세요.");
  const duration = Number(form.get("duration"));
  if (!Number.isFinite(duration) || duration <= 0 || duration > 61) throw new BadRequestError("1분 이하 릴스만 올릴 수 있어요. 영상 길이를 확인해 주세요.");
  let cuts: number[] = [];
  try {
    cuts = (JSON.parse(String(form.get("cuts") ?? "[]")) as unknown[])
      .map(Number)
      .filter((t) => Number.isFinite(t) && t > 0.2 && t < duration - 0.2)
      .sort((a, b) => a - b)
      .slice(0, 59);
  } catch {}
  const { reel, transcript } = await analyzeRefVideo(settings, file, cuts, duration);
  const updated = await updateProject(id, (p) => ({
    ...p,
    product: { ...p.product, refReel: reel, ...(transcript ? { refScript: transcript } : {}) },
  }));
  return Response.json({ project: updated }, { status: 201 });
});

/**
 * Back to the map's own reference (or none). The uploaded narration goes too: an empty refScript is refilled from the
 * map's best reel the next time the script is written (script/route.ts).
 */
export const DELETE = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const updated = await updateProject(id, (p) => ({ ...p, product: { ...p.product, refReel: undefined, refScript: "" } }));
  return Response.json({ project: updated });
});
