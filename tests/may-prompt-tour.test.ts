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

describe("fixTourWords", () => {
  it("removes 숙소 from tour scripts with the josa fixed", async () => {
    const { fixTourWords } = await import("@/lib/script/may-prompt");
    expect(fixTourWords("의자 대신 온돌 마루가 깔린 기차 숙소예요.")).toBe("의자 대신 온돌 마루가 깔린 기차예요.");
    expect(fixTourWords("이 숙소가 좋아요. 숙소는 깔끔해요. 숙소를 찾았다면 숙소로 가요.")).toBe("이 여행이 좋아요. 여행은 깔끔해요. 여행을 찾았다면 여행으로 가요.");
    expect(fixTourWords("겨울 여행 숙소라서 좋아요.")).toBe("겨울 여행이라서 좋아요.");
  });
  it("puts the no-숙소 rule first for tours", () => {
    const train = productSchema.parse({ name: "서해금빛열차 온돌 기차여행", notes: "" });
    const prompt = buildMayUserPrompt({ hookAngle: "contrast", product: train, style: { scriptFrame: "auto" } as never });
    expect(prompt.startsWith("[가장 먼저 지킬 것]")).toBe(true);
    expect(prompt).toContain("숙소 유형: 기차·투어 여행 상품(숙소 아님)");
  });
});
