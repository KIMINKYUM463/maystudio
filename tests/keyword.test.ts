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
  it("drops region and province tags", () => {
    const tags = ["경상북도숙소", "청송군리조트", "경상북도여행", "숙소추천", "감성숙소", "경북여행", "청송여행"];
    expect(withoutPlaceTags(tags, { region: "경북 청송군", name: "소노벨 청송" })).toEqual(["숙소추천", "감성숙소"]);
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
