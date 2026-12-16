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

describe("청송 시험 고침 (메이 12/14)", () => {
  it("winter hot water steams, swimming pools do not", async () => {
    const { buildSeasonPrompt } = await import("@/lib/script/season-prompts");
    expect(buildSeasonPrompt("winter", "", { label: "설경노천탕" })).toMatch(/steam rises/);
    expect(buildSeasonPrompt("winter", "", { label: "야외수영장" })).not.toMatch(/steam rises/);
    expect(buildSeasonPrompt("summer", "", { label: "노천탕" })).not.toMatch(/steam rises/);
  });
  it("labels add steam / night hints, orbit becomes a glide", async () => {
    const { labelHints, cleanMotionLine } = await import("@/lib/script/video-prompts");
    expect(labelHints("야경노천탕")).toMatch(/steam[\s\S]*night/);
    expect(labelHints("침실")).toBe("");
    // 메이 12/16: 방 상품명의 「노천탕」은 그 사진 얘기가 아니다
    expect(labelHints("객실: (바다5초)노천탕 독채 감성 커플카라반6호")).toBe("");
    const { detectPromptType } = await import("@/lib/script/video-prompts");
    expect(detectPromptType("객실: (바다5초)노천탕 독채 감성 커플카라반6호", "room")).toBe("interior");
    expect(detectPromptType("객실: 노천탕 스위트", "water")).toBe("hotspring");
    expect(detectPromptType("노천탕")).toBe("hotspring");
    expect(cleanMotionLine("Aerial view, the camera performs a slow orbit over the grounds")).toBe("Aerial view, the camera slow glide sideways over the grounds");
  });
});

describe("Replicate 일시 오류 다시 만들기 (메이 12/16)", () => {
  it("internal error는 다시, 내용 검사는 그대로", async () => {
    const { isTransientFailure } = await import("@/lib/server/replicate");
    expect(isTransientFailure("The service encountered an unexpected internal error.")).toBe(true);
    expect(isTransientFailure("Prediction timed out")).toBe(true);
    expect(isTransientFailure("Input flagged as sensitive (E005)")).toBe(false);
    expect(isTransientFailure("")).toBe(false);
  });
});

describe("훅 장면 온천·수영장 사진만 Pro (메이 12/16)", () => {
  it("훅 장면 + 온천·수영장 → Pro, 아니면 기본", async () => {
    const { hookUsesPro } = await import("@/lib/server/season-asset");
    const p = { scenes: [{ assetId: "a", extraAssetIds: ["b"] }, { assetId: "c" }] } as never;
    expect(hookUsesPro(p, "a", "실내수영장")).toBe(true);
    expect(hookUsesPro(p, "b", "노천탕")).toBe(true);
    expect(hookUsesPro(p, "a", "외관")).toBe(false);
    expect(hookUsesPro(p, "c", "수영장")).toBe(false);
    expect(hookUsesPro(p, "a", "풀밭 정원")).toBe(false);
  });
});
