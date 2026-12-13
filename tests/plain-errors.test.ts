import { describe, expect, it } from "vitest";
import { plainBrowserError } from "@/lib/client/api";
import { ttsFailMessage } from "@/lib/server/tts";

const EL = "https://api.elevenlabs.io/v1/text-to-speech/x";

describe("voice errors in plain Korean (메이 12/13)", () => {
  it("names the ElevenLabs cause", () => {
    expect(ttsFailMessage(401, '{"detail":{"status":"detected_unusual_activity"}}', EL)).toContain("무료 계정 사용을 막았어요");
    expect(ttsFailMessage(401, '{"detail":{"status":"missing_permissions"}}', EL)).toContain("권한");
    expect(ttsFailMessage(404, '{"detail":{"status":"voice_not_found"}}', EL)).toContain("계정에 없어요");
    expect(ttsFailMessage(402, '{"detail":{"status":"paid_plan_required","message":"Free users cannot use library voices via the API"}}', EL)).toContain("라이브러리");
    expect(ttsFailMessage(401, '{"detail":{"status":"quota_exceeded"}}', EL)).toContain("크레딧");
    expect(ttsFailMessage(401, '{"detail":{"status":"invalid_api_key"}}', EL)).toContain("키가 맞지 않아요");
    expect(ttsFailMessage(503, "busy", EL)).toContain("서버");
  });
});

describe("browser errors in plain Korean", () => {
  it("explains unreadable files and network drops", () => {
    const notReadable = Object.assign(new Error("The requested file could not be read, typically due to permission problems"), { name: "NotReadableError" });
    expect(plainBrowserError(notReadable)).toContain("동기화 폴더");
    expect(plainBrowserError(new TypeError("Failed to fetch"))).toContain("인터넷");
    expect(plainBrowserError(new Error("영상은 100MB 이하만 가능합니다."))).toBeNull();
  });
});
