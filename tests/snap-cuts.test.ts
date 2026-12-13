import { describe, expect, it } from "vitest";
import { snapSentenceCuts } from "@/lib/server/tts";

// 메이 12/14 컷 미세 조정: 다음 문장이 실제로 시작하기 0.08초 전에 컷
describe("snapSentenceCuts", () => {
  it("cuts just before the real start of the next sentence", () => {
    const [a] = snapSentenceCuts([{ start: 2.5, end: 2.59 }], [{ prevEnd: 2.4, onset: 2.5 }]);
    expect(a.cut).toBeCloseTo(2.52, 2);
    expect(a.shift).toBeCloseTo(0.09, 2);
  });
  it("never cuts before the silence starts", () => {
    const [a] = snapSentenceCuts([{ start: 14.0, end: 14.05 }], [{ prevEnd: 13.95, onset: 14.2 }]);
    expect(a.cut).toBeGreaterThanOrEqual(14.02);
  });
  it("falls back to the middle without silence", () => {
    expect(snapSentenceCuts([], [{ prevEnd: 1, onset: 1.4 }])[0]).toEqual({ cut: 1.2, shift: 0 });
  });
});

describe("snapSentenceCuts picks the sentence pause", () => {
  it("prefers the longer pause over a short gap inside the next sentence", () => {
    const sil = [
      { start: 13.977, end: 14.054 },
      { start: 14.257, end: 14.311 },
    ];
    const [a] = snapSentenceCuts(sil, [{ prevEnd: 13.95, onset: 14.26 }]);
    expect(a.cut).toBeCloseTo(13.997, 2);
  });
});
