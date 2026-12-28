import { coupangDeeplink } from "@/lib/server/coupang-partners";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「내 수익링크로 만들기」: 숙소 쿠팡 주소 → 쿠팡 파트너스 수익링크를 제휴 링크 칸에 넣는다 (메이 12/19) */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  // 쇼핑: 링크 칸에 일반 쿠팡 주소만 넣었으면 그걸 상품 주소로 쓴다
  const aff = project.product.affiliateUrl.trim();
  const source = project.product.sourceUrl.trim() || (/coupang\.com/.test(aff) && !/link\.coupang\.com/.test(aff) ? aff : "");
  if (!source) throw new BadRequestError(project.shop ? "쿠팡 상품 주소가 없어요. 레퍼 분석 단계에 쿠팡 상품 링크를 먼저 넣어 주세요." : "숙소 쿠팡 주소가 없어요. 숙소 정보에서 쿠팡 주소를 먼저 넣어 주세요.");
  const link = await coupangDeeplink(source, settings);
  const updated = await updateProject(id, (p) => ({ ...p, product: { ...p.product, sourceUrl: p.product.sourceUrl || source, affiliateUrl: link } }));
  return Response.json({ project: updated, link });
});
