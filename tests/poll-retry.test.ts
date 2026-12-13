import { afterEach, describe, expect, it, vi } from "vitest";
import { getPrediction, missingOutputMessage } from "@/lib/server/replicate";
import { isPassingNetworkError, keepPolling } from "@/components/editor/AssetVideoClip";

const settings = { replicateKey: "test" } as Parameters<typeof getPrediction>[0];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Replicate 상태 확인 다시 시도", () => {
  it("시간 초과·연결 끊김 뒤에도 다시 물어서 받아 온다", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("signal timed out"), { name: "TimeoutError" });
      if (calls === 2) throw new TypeError("fetch failed");
      return Response.json({ id: "abc", status: "succeeded", output: "https://x/a.mp4" });
    });
    const p = await getPrediction(settings, "abc");
    expect(p.status).toBe("succeeded");
    expect(calls).toBe(3);
  }, 15_000);

  it("1시간 지나 지워진 영상은 쉬운 말로 알린다", () => {
    const old = new Date(Date.now() - 70 * 60_000).toISOString();
    expect(missingOutputMessage({ id: "a", status: "succeeded", completed_at: old })).toBe("리플리케이트 서버에서는 생성 후 1시간만 보관됩니다. 1시간이 지나 서버에서 받아올 수 없어요.");
    expect(missingOutputMessage({ id: "a", status: "succeeded", data_removed: true })).toContain("1시간");
    expect(missingOutputMessage({ id: "a", status: "succeeded", completed_at: new Date().toISOString() })).not.toContain("1시간");
  });
});

describe("화면의 기다리기", () => {
  it("한 번 끊겨도 멈추지 않고 끝까지 기다린다", async () => {
    vi.useFakeTimers();
    let n = 0;
    const done = keepPolling(async () => {
      n++;
      if (n === 2) throw new Error("signal timed out");
      if (n === 3) throw new Error("인터넷 연결이 잠깐 끊겼거나 접속이 막혔어요.");
      return { status: n >= 5 ? "succeeded" : "processing" };
    }, "실패");
    await vi.runAllTimersAsync();
    await expect(done).resolves.toEqual({ status: "succeeded" });
  });

  it("진짜 오류(키 틀림 등)는 바로 알린다", async () => {
    await expect(keepPolling(async () => { throw new Error("Replicate 오류 (401): bad key"); }, "실패")).rejects.toThrow("401");
    expect(isPassingNetworkError(new Error("Replicate 오류 (401)"))).toBe(false);
  });
});
