import { describe, expect, it } from "vitest";
import { createEmptyProject } from "@/lib/project-factory";
import { buildSeasonPrompt, isIndoorLabel, isOtherPeoplePhoto, needsNewImageFirst, resolveSeason } from "@/lib/script/season-prompts";
import { parseSilences, speechWindow } from "@/lib/server/audio-trim";

describe("resolveSeason", () => {
  it("follows the Korean month for auto", () => {
    expect(resolveSeason("auto", new Date(2026, 10, 21))).toBe("autumn");
    expect(resolveSeason("auto", new Date(2026, 0, 5))).toBe("winter");
    expect(resolveSeason("auto", new Date(2026, 3, 1))).toBe("spring");
    expect(resolveSeason("auto", new Date(2026, 6, 1))).toBe("summer");
  });
  it("keeps a picked season", () => {
    expect(resolveSeason("winter", new Date(2026, 6, 1))).toBe("winter");
  });
});

describe("buildSeasonPrompt", () => {
  it("asks for 9:16, keeps the place and includes the line as mood only", () => {
    const prompt = buildSeasonPrompt("autumn", "뜨끈한 온돌방에 누워서 가는 기차");
    expect(prompt).toContain("9:16");
    expect(prompt).toContain("autumn: the existing trees");
    expect(prompt).not.toContain("rice");
    expect(prompt).toContain("Keep the place exactly the same");
    expect(prompt).not.toContain("뜨끈한 온돌방"); // the line was drawn into the image as text (메이 12/12)
    expect(prompt).toContain("Do not write any words");
  });
  it("never sends the snow look to an indoor photo (메이 12/12)", () => {
    const room = buildSeasonPrompt("winter", "", { label: "객실 침실" });
    expect(room).toContain("INDOORS");
    expect(room).not.toContain("falling snowflakes are fine");
    const unknown = buildSeasonPrompt("winter", "", { label: "사진 3" });
    expect(unknown).toContain("First decide whether this photo is indoors");
    expect(unknown).toContain("Never put snow, rain or flakes inside");
  });
  it("follows the photo's indoor/outdoor mark over its name", () => {
    expect(buildSeasonPrompt("winter", "", { label: "사진 3", place: "indoor" })).toContain("INDOORS");
    const out = buildSeasonPrompt("winter", "", { label: "객실", place: "outdoor" });
    expect(out).toContain("falling snowflakes are fine");
    expect(out).not.toContain("INDOORS");
  });
  it("tells indoor labels from outdoor ones", () => {
    for (const l of ["객실", "욕실", "로비", "실내수영장", "디럭스 트윈"]) expect(isIndoorLabel(l)).toBe(true);
    for (const l of ["노천탕", "외관", "테라스 객실", "야외수영장", "전경", ""]) expect(isIndoorLabel(l)).toBe(false);
  });
});

describe("TTS silence trimming", () => {
  // Real Typecast clip: 0.44s silence before speech, 0.13s after.
  const log = "[silencedetect] silence_start: 0\n[silencedetect] silence_end: 0.443197 | silence_duration: 0.44\n[silencedetect] silence_start: 2.646825\n";
  it("parses an open silence at the end as running to the duration", () => {
    expect(parseSilences(log, 2.772721)).toEqual([
      { start: 0, end: 0.443197 },
      { start: 2.646825, end: 2.772721 },
    ]);
  });
  it("keeps the speech with a short margin and leaves inner pauses", () => {
    const silences = [...parseSilences(log, 2.772721), { start: 1.2, end: 1.5 }];
    const window = speechWindow(silences, 2.772721)!;
    expect(window.start).toBeCloseTo(0.393, 3);
    expect(window.end).toBeCloseTo(2.697, 3);
  });
  it("leaves clips without edge silence or with no speech alone", () => {
    expect(speechWindow([], 2)).toBeNull();
    expect(speechWindow([{ start: 0, end: 2 }], 2)).toBeNull();
  });
});

describe("project defaults", () => {
  it("new projects start from the saved look and voice", () => {
    const project = createEmptyProject("x", "2026-11-21T00:00:00.000Z", {
      typecastKey: "k",
      projectDefaults: {
        style: { subtitleStyle: "serif", bgmTrack: "none", sfx: false, accentColor: "#B0F000" },
        voice: { provider: "typecast", voiceId: "tc_69f2e455ea79fd197aa0476f", speed: 1.1 },
      },
    });
    expect(project.style).toMatchObject({ subtitleStyle: "serif", bgmTrack: "none", sfx: false, accentColor: "#B0F000", template: "review" });
    expect(project.voice.voiceId).toBe("tc_69f2e455ea79fd197aa0476f");
  });
  it("cleared defaults (null) fall back to the built-in start", () => {
    const project = createEmptyProject("x", "2026-11-21T00:00:00.000Z", { projectDefaults: null });
    expect(project.style.bgmTrack).toBe("none");
  });
});

describe("helper update notice", () => {
  it("compares versions by number", async () => {
    const { olderVersion } = await import("@/lib/flow-helper-release");
    expect(olderVersion("0.6.3", "0.6.4")).toBe(true);
    expect(olderVersion("0.6.10", "0.6.4")).toBe(false);
    expect(olderVersion("0.6.4", "0.6.4")).toBe(false);
  });
});

describe("쿠팡 사진 속 남 바꾸기 (메이 12/26 주렁주렁)", () => {
  it("쿠팡에서 가져온 사람 사진은 짧은 바꾸기 문장으로 그린다", () => {
    const p = buildSeasonPrompt("winter", "", { people: "photo", hasPeople: true, otherPeople: true, label: "상세 사진" });
    expect(p.startsWith("Replace every person in this photo")).toBe(true);
    expect(p).not.toContain("Keep every person already in the photo");
  });
  it("수강생이 직접 올린 사람 사진은 그 사람 그대로", () => {
    const p = buildSeasonPrompt("winter", "", { people: "photo", hasPeople: true, otherPeople: false });
    expect(p).toContain("Keep every person already in the photo");
  });
  it("쿠팡 사진인지: 판매자·후기·상세 사진", () => {
    expect(isOtherPeoplePhoto({ fromSeller: true })).toBe(true);
    expect(isOtherPeoplePhoto({ fromReview: true })).toBe(true);
    expect(isOtherPeoplePhoto({ label: "상세 사진" })).toBe(true);
    expect(isOtherPeoplePhoto({ label: "내 사진" })).toBe(false);
  });
});

describe("쿠팡 사진 영상 전 새 이미지 안내 (메이 12/26)", () => {
  it("사람 있는 쿠팡 사진은 새 이미지 전엔 영상 막기, 새 이미지 뒤·직접 올린 사진은 통과", () => {
    expect(needsNewImageFirst({ label: "상세 사진", hasPeople: true })).toBe(true);
    expect(needsNewImageFirst({ label: "상세 사진", hasPeople: true, preSeasonFile: "assets/a.jpg" })).toBe(false);
    expect(needsNewImageFirst({ label: "상세 사진", hasPeople: false })).toBe(false);
    expect(needsNewImageFirst({ label: "내 사진", hasPeople: true })).toBe(false);
  });
});
