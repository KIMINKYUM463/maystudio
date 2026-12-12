import { describe, expect, it } from "vitest";
import { distributeScript, splitSentences } from "@/lib/script/may-prompt";

describe("script without periods (메이 12/12)", () => {
  const text =
    "한국 맞나 싶은 바다 앞 디자인 숙소인데요 미음 자 건물을 따라 길게 이어진 수영장에서 프라이빗하게 물놀이하기 딱 좋거든요 빔 프로젝터로 영화 보면서 분위기 내기도 좋은데 저녁 샤브샤브와 아침 조식도 먹을 수 있어요 처음 보는 독특한 구조에서 연인과 조용히 겨울 휴가 보내기 좋으니까 꼭 한번 가 보세요";
  it("still splits into sentences at spoken endings", () => {
    expect(splitSentences(text)).toHaveLength(4);
    expect(splitSentences("짐 풀 필요 없이 바로 들어가요. 좋아요.")).toEqual(["짐 풀 필요 없이 바로 들어가요.", "좋아요."]);
  });
  it("spreads over the scenes instead of one scene", () => {
    const { lines, drop } = distributeScript(text, ["a", "b", "c", "d", "e"]);
    expect(Object.keys(lines).length).toBeGreaterThanOrEqual(4);
    expect(drop.length).toBeLessThanOrEqual(1);
  });
});
