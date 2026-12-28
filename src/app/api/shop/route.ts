import { readJsonBody, route } from "@/lib/server/http";
import { getSettings } from "@/lib/server/store";
import { createShopProject } from "@/lib/server/shop/service";

/** 새 쇼핑숏폼 만들기 (레퍼 링크는 비워도 된다). */
export const POST = route(async (request: Request) => {
  const body = (await readJsonBody(request).catch(() => ({}))) as { url?: string };
  const project = await createShopProject(await getSettings(), String(body.url ?? ""));
  return Response.json({ project }, { status: 201 });
});
