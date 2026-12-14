import { describe, expect, it } from "vitest";
import { i2vInput } from "@/lib/server/replicate";
import { clipSecondsFor, wantsFixedCamera } from "@/lib/server/animate-asset";
import { buildVideoPrompt, finalVideoPrompt } from "@/lib/script/video-prompts";
import type { Project } from "@/lib/types";

describe("Seedance 1 Pro Fast (메이 12/14)", () => {
  it("sends 720p 9:16 with the clip length and the camera lock", () => {
    expect(i2vInput("bytedance/seedance-1-pro-fast", "img", "p", "img", { durationSec: 3, cameraFixed: true })).toEqual({
      image: "img",
      prompt: "p",
      duration: 3,
      resolution: "720p",
      aspect_ratio: "9:16",
      camera_fixed: true,
    });
    expect(i2vInput("bytedance/seedance-1-pro-fast", "img", "p")).toMatchObject({ duration: 2, camera_fixed: false });
  });

  it("picks 2s/3s from the real on-screen shot length (메이 12/14 멈춤)", () => {
    const project = {
      style: { sentenceGapSec: 0.1 },
      scenes: [
        { assetId: "a", extraAssetIds: ["b"], durationSec: 3.6 },
        { assetId: "c", extraAssetIds: [], durationSec: 2.6 },
        { assetId: "d", extraAssetIds: [], durationSec: 5.5 },
        { assetId: "e", extraAssetIds: [], durationSec: 2.0 },
        { assetId: "f", extraAssetIds: ["g", "h"], durationSec: 3.6 },
      ],
    } as unknown as Project;
    expect(clipSecondsFor(project, "b")).toBe(3); // 1.8 even share, cuts follow subtitles → ~2.3s
    expect(clipSecondsFor(project, "c")).toBe(3);
    expect(clipSecondsFor(project, "d")).toBe(6);
    expect(clipSecondsFor(project, "e")).toBe(2);
    expect(clipSecondsFor(project, "g")).toBe(2);
    expect(clipSecondsFor(project, "zz")).toBe(2);
  });

  it("never locks the camera (메이 12/14 다 무빙)", () => {
    for (const t of ["pool", "hotspring", "night", "fire", "food", "interior", "still"] as const) expect(wantsFixedCamera(buildVideoPrompt(t, false))).toBe(false);
    expect(finalVideoPrompt("Locked-off tripod shot, camera does not move; steam rises.")).toMatch(/^The camera glides slowly sideways; steam rises\./);
  });
});
