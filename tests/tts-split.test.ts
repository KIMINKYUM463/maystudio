import { describe, expect, it } from "vitest";
import { splitPcmByLines, ttsErrorMessage } from "@/lib/server/tts";

describe("splitPcmByLines", () => {
  it("cuts one read back into one clip per line, in the pause between lines", () => {
    const rate = 10;
    const lines = ["가나", "다라"];
    const chars = [..."가나 다라"];
    // 가 0-1s, 나 1-2s, space, 다 3-4s, 라 4-5s; audio is 5s long.
    const alignment = {
      characters: chars,
      character_start_times_seconds: [0, 1, 2, 3, 4],
      character_end_times_seconds: [1, 2, 3, 4, 5],
    };
    const pcm = Buffer.alloc(5 * rate * 2);
    const parts = splitPcmByLines(pcm, rate, alignment, lines);
    expect(parts.map((p) => p.length / 2 / rate)).toEqual([2.5, 2.5]);
  });
});

describe("ttsErrorMessage", () => {
  it("explains the ElevenLabs free-plan block in plain words", () => {
    expect(ttsErrorMessage(401, '{"detail":{"status":"detected_unusual_activity"}}')).toContain("무료 요금제");
  });
});
