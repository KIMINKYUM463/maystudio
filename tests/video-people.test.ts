import { describe, expect, it } from "vitest";
import { buildVideoPrompt, finalVideoPrompt } from "@/lib/script/video-prompts";
import { i2vInput } from "@/lib/server/replicate";

// 메이 12/13: 자갈 마당 사진에 트럭이 지나감 / 영상에 사람 나오게 하기
describe("video people and vehicles", () => {
  it("an empty place bans vehicles and ends on the photo (wan, seedance)", () => {
    expect(buildVideoPrompt("still", "none")).toMatch(/stay empty and quiet/);
    // 메이 12/14: never name a vehicle (Seedance drew one) and turn the camera word "truck" into a glide
    expect(buildVideoPrompt("still", "none")).not.toMatch(/truck|cars/i);
    expect(finalVideoPrompt("Indoor view, slow truck sideways across the lobby for the whole 4 seconds.")).toMatch(/slow glide sideways across the lobby for the whole clip/);
    expect(i2vInput("wan-video/wan-2.2-i2v-fast", "IMG", "p", "IMG")).toMatchObject({ image: "IMG", last_image: "IMG" });
    expect(i2vInput("bytedance/seedance-1-lite", "IMG", "p", "IMG")).toMatchObject({ last_frame_image: "IMG" });
    expect(i2vInput("wan-video/wan-2.2-i2v-fast", "IMG", "p")).not.toHaveProperty("last_image");
  });

  it("family / couple let new people in, without the 'no added people' guard", () => {
    const p = finalVideoPrompt("Camera glides forward.", "family");
    expect(p).toMatch(/Korean \(East Asian\) travelers/);
    expect(p).not.toMatch(/no added people/);
    expect(p).not.toMatch(/No people appear/);
    expect(finalVideoPrompt("x", "couple")).toMatch(/couple/);
  });

  it("old boolean callers still work", () => {
    expect(buildVideoPrompt("still", true)).toMatch(/Same people/);
    expect(finalVideoPrompt("x", false)).toMatch(/No people appear/);
  });
});
