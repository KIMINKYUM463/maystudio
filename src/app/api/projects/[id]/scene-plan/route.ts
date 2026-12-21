import { z } from "zod";
import { readJsonBody, route } from "@/lib/server/http";
import { planScenePeople } from "@/lib/server/photo-prompts";

type Ctx = { params: Promise<{ id: string }> };
const bodySchema = z.object({ assetIds: z.array(z.string()).max(60) });

/** 메이 12/21: 이미지 만들기 전 — 대본 문장마다 사진에 누가(사람 없음·엄마 손·가족) 무엇을 하는지 AI가 정한다. */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const { assetIds } = bodySchema.parse(await readJsonBody(request));
  const project = await planScenePeople(id, assetIds);
  return Response.json({ project });
});
