import { describe, expect, it } from "vitest";
import { pickCuts } from "@/lib/client/ref-cuts";
import { parseRefVideoAnswer } from "@/lib/server/ref-video";
import { refReelFor } from "@/lib/stay-ref";

const answer = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });

describe("reference video upload", () => {
  it("pins shots to the measured cut times", () => {
    const { reel, transcript } = parseRefVideoAnswer(
      answer({
        transcript: "문 하나 열고 들어가면",
        timeOfDay: "dusk",
        hookShot: "문 밀기",
        shots: [
          { t: "0–1", scene: "문", camera: "전진" },
          { t: "1–3", scene: "온수풀", camera: "옆으로 흐르기" },
          { t: "3–5", scene: "복도", camera: "전진" },
        ],
      }),
      [2.9, 4.4],
      6,
    );
    expect(transcript).toBe("문 하나 열고 들어가면");
    expect(reel.timeOfDay).toBe("dusk");
    expect(reel.shots.map((s) => s.t)).toEqual(["0.0–2.9", "2.9–4.4", "4.4–6.0"]);
  });

  it("rejects an empty answer without crashing", () => {
    expect(() => parseRefVideoAnswer({ candidates: [] }, [], 10)).toThrow();
    expect(() => parseRefVideoAnswer(answer({ shots: [] }), [], 10)).toThrow();
  });

  it("an uploaded reel wins over the map's table", () => {
    const own = parseRefVideoAnswer(answer({ timeOfDay: "night", shots: [{ scene: "a" }] }), [], 3).reel;
    expect(refReelFor({ name: "아무 숙소", refReel: own })?.timeOfDay).toBe("night");
  });

  it("finds jumps above normal motion, not small camera moves", () => {
    const diffs = [3, 4, 3, 60, 4, 3, 5, 2, 3, 55, 50, 4];
    const times = diffs.map((_, i) => 0.15 + i * 0.1);
    expect(pickCuts(diffs, times)).toEqual([0.4, 1.0]);
  });
});
