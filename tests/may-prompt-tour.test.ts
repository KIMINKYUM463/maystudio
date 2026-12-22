import { describe, expect, it } from "vitest";
import { buildMayUserPrompt, isTourProduct, seasonLine } from "@/lib/script/may-prompt";
import { productSchema } from "@/lib/types";

// 메이 12/22 서해금빛열차: 기차 여행 상품에 「1박」, 족욕 장소 섞임, 친구 빠짐, 12월 「초겨울」
describe("tour products and reference rules", () => {
  const train = productSchema.parse({
    name: "서해금빛열차 온돌 기차여행",
    priceText: "1박 71,000원~",
    notes: "군산 전주 당일치기 여행 가이드분이 계신게 좋았습니다",
    refScript: "의자 대신 온돌 마루가 깔린 기차로 여행을 갈 수 있어요 코레일 다니는 친구가 요즘 낭만 여행으로 소문났다고",
  });

  it("treats trains and tours as tours, stays as stays", () => {
    expect(isTourProduct(train)).toBe(true);
    expect(isTourProduct(productSchema.parse({ name: "소노캄 경주", notes: "온천 스파" }))).toBe(false);
  });

  it("drops 1박 and adds the tour block and the reference rules", () => {
    const prompt = buildMayUserPrompt({ hookAngle: "contrast", product: train, style: { scriptFrame: "auto" } as never }, new Date(2026, 11, 22));
    expect(prompt).toContain("[여행 상품]");
    expect(prompt).not.toMatch(/판매가: 1박/);
    expect(prompt).toContain("그 사람을 빼지 않고");
    expect(prompt).toContain("그 장소에서만");
  });

  it("calls December winter", () => {
    expect(seasonLine(new Date(2026, 11, 22))).toBe("겨울(12월)");
  });
});
