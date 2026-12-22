import { coupangDeeplink } from "@/lib/server/coupang-partners";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「내 수익링크로 만들기」: 숙소 쿠팡 주소 → 쿠팡 파트너스 수익링크를 제휴 링크 칸에 넣는다 (메이 12/19) */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const source = project.product.sourceUrl.trim();
  if (!source) throw new BadRequestError("숙소 쿠팡 주소가 없어요. 숙소 정보에서 쿠팡 주소를 먼저 넣어 주세요.");
  const link = await coupangDeeplink(source, settings);
  const updated = await updateProject(id, (p) => ({ ...p, product: { ...p.product, affiliateUrl: link } }));
  return Response.json({ project: updated, link });
});
