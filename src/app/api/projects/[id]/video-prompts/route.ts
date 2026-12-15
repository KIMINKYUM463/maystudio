import { z } from "zod";
import { readJsonBody, route } from "@/lib/server/http";
import { fillMissingVideoPrompts } from "@/lib/server/photo-prompts";

type Ctx = { params: Promise<{ id: string }> };
const bodySchema = z.object({ assetIds: z.array(z.string()).max(60) });

/** 영상 보내기 직전: 장면에 손으로 넣어 AI 영상 프롬프트가 없는 사진만 AI가 사진을 보고 써 둔다 (메이 12/16). */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const { assetIds } = bodySchema.parse(await readJsonBody(request));
  const project = await fillMissingVideoPrompts(id, assetIds);
  return Response.json({ project });
});
