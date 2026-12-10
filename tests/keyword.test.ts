import { describe, expect, it } from "vitest";
import { pickKeyword } from "@/lib/script/keyword";

describe("comment keyword per script", () => {
  it("takes the first sentence's selling point", () => {
    expect(pickKeyword("숲속 풍경 보며 즐기는 야외 노천탕이 있어요. 아침엔 조식도 먹을 수 있어요.")).toBe("온천");
    expect(pickKeyword("방 침대에 누워서 별 보는 우주선 카라반이 있어요.")).toBe("캠핑");
    expect(pickKeyword("객실에서 바로 바다가 보이는 숙소예요. 수영장도 있어요.")).toBe("바다");
  });
  it("never longer than 2 letters", () => {
    for (const s of ["료칸 같은 곳", "한옥 숙소"]) expect([...pickKeyword(s)].length).toBeLessThanOrEqual(2);
  });
  it("no selling point word → no keyword (caption asks for any comment)", () => {
    expect(pickKeyword("깔끔하고 조용한 곳이에요.")).toBe("");
  });
});

import { buildPinnedComment } from "@/lib/script/copy";
describe("any comment when there is no keyword", () => {
  it("pinned comment asks for any comment", () => {
    expect(buildPinnedComment("")).toContain("아무 댓글");
    expect(buildPinnedComment("온천")).toContain("'온천'");
  });
});

import { withoutPlaceTags } from "@/lib/script/copy";
describe("no place names in hashtags", () => {
  it("drops county and stay-name tags, keeps province tags", () => {
    const tags = ["경상북도숙소", "청송군리조트", "경상북도여행", "숙소추천", "감성숙소", "경북여행", "청송여행"];
    // Province-level tags stay (her own captions use #강원도여행); the county and the stay name go.
    expect(withoutPlaceTags(tags, { region: "경북 청송군", name: "소노벨 청송" })).toEqual(["경상북도숙소", "경상북도여행", "숙소추천", "감성숙소", "경북여행"]);
  });
});

import { effectivePeople, isSharedBath } from "@/lib/script/season-prompts";
describe("no family in shared baths", () => {
  it("blocks family in 온천·노천탕·사우나, allows pools and private baths", () => {
    expect(isSharedBath("야외 노천탕")).toBe(true);
    expect(isSharedBath("사우나")).toBe(true);
    expect(isSharedBath("스파")).toBe(true);
    expect(isSharedBath("실내 수영장")).toBe(false);
    expect(isSharedBath("객실 노천탕")).toBe(false);
    expect(isSharedBath("워터파크")).toBe(false);
    expect(effectivePeople("family", "야외 노천탕")).toBe("none");
    expect(effectivePeople("family", "수영장")).toBe("family");
  });
});

import { subtitleChunks } from "@/lib/script/subtitles";
describe("subtitle phrases keep word pairs together", () => {
  it("never splits 먹을 수 · 딱 좋은 · 좋은 거 · 가족 여행", () => {
    const joined = (t: string) => subtitleChunks(t, 9).map((c) => `[${c}]`).join("");
    expect(joined("조식도 먹을 수 있어 푹 쉬기 딱 좋으니까")).not.toMatch(/먹을\]\[수|딱\]\[좋/);
    expect(joined("다 같이 몸 녹이기도 정말 좋은 거 있죠?")).not.toMatch(/좋은\]\[거|정말\]\[/);
    expect(joined("이번 초겨울 가족 여행으로 완전 추천해요.")).not.toMatch(/가족\]\[여행/);
  });
  it("no lone short word on screen", () => {
    for (const c of subtitleChunks("바깥 공기 마시면서 뜨끈한 물에 들어가면 쌓인 피로가 싹 풀리실 거예요.", 9)) {
      expect(c.replace(/\s/g, "").length).toBeGreaterThanOrEqual(3);
    }
  });
});

import { undoubled } from "@/lib/settings-view";
describe("api key pasted twice", () => {
  it("keeps one copy", () => {
    const k = "sk_" + "a1b2c3d4e5".repeat(4);
    expect(undoubled(k + k)).toBe(k);
    expect(undoubled(k)).toBe(k);
  });
});

import { clipSecFromFile } from "@/lib/video/props";
describe("clip length from file name", () => {
  it("reads -d4.03", () => {
    expect(clipSecFromFile("assets/abc-clip-XYZ-d4.03.mp4")).toBe(4.03);
    expect(clipSecFromFile("assets/abc-clip-XYZ.mp4")).toBeUndefined();
  });
});
