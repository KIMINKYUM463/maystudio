import { describe, expect, it } from "vitest";
describe("대본 말투 (메이 12/14)", () => {
  it("drops the staff-to-guest -시- endings", async () => {
    const { dropHonorific } = await import("@/lib/script/claude-style-prompt");
    expect(dropHonorific("가족끼리 편하게 쉬기 딱 좋으실 거예요. 정말 편하실 거예요.")).toBe("가족끼리 편하게 쉬기 딱 좋아요. 정말 편해요.");
    expect(dropHonorific("조식도 드실 수 있어요")).toBe("조식도 먹을 수 있어요");
  });
});
