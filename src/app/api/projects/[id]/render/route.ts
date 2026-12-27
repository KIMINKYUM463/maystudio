import { route } from "@/lib/server/http";
import { isRenderActive, startRender } from "@/lib/server/render-job";
import { BadRequestError } from "@/lib/server/http";
import { getProject } from "@/lib/server/store";
import { isReviewRefOnly } from "@/lib/script/season-prompts";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  // 메이 12/27: 쿠팡 후기 사진(손님 사진)은 구도 참고용 — 새 이미지로 안 바꾼 채 장면에 있으면 완성본을 만들지 않는다
  const before = await getProject(id);
  const byId = new Map(before.assets.map((a) => [a.id, a]));
  const bad = before.scenes.flatMap((s, i) => ([s.assetId, ...s.extraAssetIds].some((x) => x && isReviewRefOnly(byId.get(x) ?? {})) ? [i + 1] : []));
  if (bad.length) throw new BadRequestError(`${bad.join("·")}번 장면에 후기 사진이 그대로 있어요. 후기 사진은 구도 참고용이라, 그 사진으로 '새 이미지'를 만들거나 다른 사진으로 바꿔 주세요.`);
  const project = await startRender(id);
  return Response.json({ render: project.render }, { status: 202 });
});

export const GET = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const project = await getProject(id);
  return Response.json({ render: project.render, active: isRenderActive(project), updatedAt: project.updatedAt });
});
