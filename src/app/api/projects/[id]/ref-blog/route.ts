import { z } from "zod";
import { readJsonBody, route } from "@/lib/server/http";
import { matchRefBlogPhotos, useRefBlogPhoto } from "@/lib/server/photo-prompts";

type Ctx = { params: Promise<{ id: string }> };

/** 메이 12/22: 레퍼런스 핵심 장면 중 우리 사진에 없는 것 → 블로그 사진에서 맞는 사진 찾기 (GET) / 그 사진으로 장면 넣기 (POST). */
export const GET = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  return Response.json({ matches: await matchRefBlogPhotos(id) });
});

const pickSchema = z.object({
  missing: z.string().max(120),
  url: z.string().regex(/^https:\/\/postfiles\.pstatic\.net\//),
  door: z.enum(["sliding", "hinged"]).optional(),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
});
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const pick = pickSchema.parse(await readJsonBody(request));
  return Response.json({ project: await useRefBlogPhoto(id, pick) });
});
