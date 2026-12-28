import { describe, expect, it } from "vitest";
import { assignCuts, checkCuts, cutUnits, type CutClip, type CutLine } from "@/lib/shop/cuts";
import { classifyItem } from "@/lib/shop/categories";
import { charsPerSec, pickChannels, spokenChars } from "@/lib/server/shop/script";
import { platformOf } from "@/lib/server/shop/tikhub";
import guide from "@/lib/shop/guide/guide.json";

const line = (sceneId: string, chunk: number, start: number, end: number): CutLine => ({ sceneId, chunk, text: `${sceneId}-${chunk}`, start, end });

describe("쇼핑 컷 규칙", () => {
  it("0.9초 안 되는 자막 줄은 다음 줄과 한 컷", () => {
    const units = cutUnits([line("a", 0, 0, 0.5), line("a", 1, 0.5, 1.6), line("a", 2, 1.6, 2.0), line("b", 0, 2.0, 3.2)]);
    expect(units.map((u) => [u.sceneId, u.chunk])).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
    expect(units[0].end).toBeCloseTo(2.0);
  });

  it("한 영상 2번까지 · 옆 컷 같은 영상 금지", () => {
    const clips: CutClip[] = [];
    for (const s of ["A", "B", "C"]) for (let i = 0; i < 4; i++) clips.push({ sourceId: s, clipId: `${s}${i}`, start: i * 3, end: i * 3 + 2.5, desc: "" });
    const units = Array.from({ length: 6 }, (_, i) => ({ sceneId: "s", chunk: i, text: "", start: i, end: i + 1.2 }));
    // 제미나이가 전부 A 만 고르라고 해도 규칙이 이긴다
    const ranked = units.map(() => ["A0", "A1", "A2", "A3"]);
    const { cuts } = assignCuts(units, clips, ranked);
    expect(cuts).toHaveLength(6);
    expect(cuts.filter((c) => c.sourceId === "A").length).toBeLessThanOrEqual(2);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i].sourceId).not.toBe(cuts[i - 1].sourceId);
    expect(checkCuts(cuts)).toEqual([]);
  });

  it("너무 짧은 장면은 0.67배 넘게 늦춰야 하면 안 고른다", () => {
    const clips: CutClip[] = [
      { sourceId: "A", clipId: "short", start: 0, end: 0.6, desc: "" },
      { sourceId: "B", clipId: "long", start: 0, end: 3, desc: "" },
    ];
    const { cuts } = assignCuts([{ sceneId: "s", chunk: 0, text: "", start: 0, end: 2 }], clips, [["short", "long"]]);
    expect(cuts[0].clipId).toBe("long");
    expect(cuts[0].rate).toBe(1);
  });
});

describe("쇼핑 대본 자료", () => {
  it("분류·채널 고르기", () => {
    expect(classifyItem("렌지대 수납 선반")).toBe("수납·정리");
    expect(classifyItem("이동식 슬라이딩 렌지대", "수납·정리")).toBe("수납·정리");
    expect(classifyItem("욕실 곰팡이 제거제")).toBe("청소·세탁");
    const g = guide as unknown as Parameters<typeof pickChannels>[0];
    const five = pickChannels(g, "수납·정리", "렌지대 선반");
    expect(five).toHaveLength(5);
    expect(new Set(five).size).toBe(5);
    five.forEach((acc) => expect(g.channels[acc]).toBeTruthy());
  });
  it("말 속도 읽기", () => {
    expect(charsPerSec("- 말 속도: 1초에 7.6자 (7.4~7.8)")).toBe(7.6);
    expect(charsPerSec("없음")).toBe(6.8);
    expect(spokenChars("이거 진짜, 좋아요!")).toBe(7);
  });
  it("링크 플랫폼", () => {
    expect(platformOf("https://v.douyin.com/abc/")).toBe("douyin");
    expect(platformOf("http://xhslink.com/o/8Gq")).toBe("xiaohongshu");
    expect(platformOf("https://www.instagram.com/reel/X/")).toBe("instagram");
    expect(platformOf("https://example.com")).toBeNull();
  });
});

describe("avoidJumps", () => {
  it("moves the cut off a jump into the piece it overlaps most", async () => {
    const { avoidJumps } = await import("@/lib/shop/cuts");
    const cut = { start: 0, end: 1.5, clipStart: 2, clipEnd: 6, rate: 1 };
    const r = avoidJumps(cut, { start: 2, end: 6 }, [2.8]);
    expect(r.ok).toBe(true);
    expect(r.moved).toBe(true);
    expect(r.cut.clipStart).toBeGreaterThanOrEqual(2.85);
    expect(r.cut.clipStart + 1.5 * r.cut.rate).toBeLessThanOrEqual(6);
  });
  it("leaves a clean cut alone and gives up when every piece is too short", async () => {
    const { avoidJumps } = await import("@/lib/shop/cuts");
    const cut = { start: 0, end: 1.5, clipStart: 2, clipEnd: 6, rate: 1 };
    expect(avoidJumps(cut, { start: 2, end: 6 }, [5]).moved).toBe(false);
    expect(avoidJumps({ ...cut, clipEnd: 3.6 }, { start: 2, end: 3.6 }, [2.6, 3.1]).ok).toBe(false);
  });
});
