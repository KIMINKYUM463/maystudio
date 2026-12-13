import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { llmRetry, rewriteWithLlm } from "@/lib/server/llm";
import { generateScript } from "@/lib/script/generator";
import { settingsSchema } from "@/lib/types";
import { sampleProject } from "./fixtures";

// 메이 12/13 수강생: Gemini가 빈 답을 주면 「AI가 대본을 돌려주지 않았습니다」로 바로 끝났다 → 다시 시도해야 한다.
describe("review script retries an empty AI answer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    llmRetry.waitsMs = [5_000, 15_000];
  });
  beforeEach(() => {
    llmRetry.waitsMs = [0, 0];
  });

  it("keeps going after two empty answers", async () => {
    const answers = [
      { candidates: [{ finishReason: "OTHER", content: { parts: [] } }] },
      { candidates: [] },
      { candidates: [{ content: { parts: [{ text: "여기는 인당 3만 원대인데요. 온천이 무료예요. 몸만 가서 쉬다 오기 딱이에요." }] } }] },
    ];
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      const body = answers[Math.min(calls++, answers.length - 1)];
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const project = sampleProject();
    project.style.template = "review";
    project.product.name = "테스트숙소";
    const settings = settingsSchema.parse({ llmProvider: "gemini", geminiKey: "k" });
    const scenes = generateScript(project).scenes;
    const result = await rewriteWithLlm(project, scenes, settings);
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(Object.values(result.overrides).map((o) => o.narration).join(" ")).toContain("온천이 무료");
  });
});

// 메이 12/13 「주말에 대본이 안 돼요」: busy Gemini → wait between tries; no access to the top model → settings model right away.
describe("review script waits between busy tries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    llmRetry.waitsMs = [5_000, 15_000];
  });

  const run = async (responses: Array<() => Response>) => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return responses[Math.min(seen.length - 1, responses.length - 1)]();
    });
    const project = sampleProject();
    project.style.template = "review";
    project.product.name = "테스트숙소";
    const settings = settingsSchema.parse({ llmProvider: "gemini", geminiKey: "k" });
    const result = await rewriteWithLlm(project, generateScript(project).scenes, settings);
    return { seen, result };
  };
  const ok = () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "여기는 인당 3만 원대인데요. 온천이 무료예요." }] } }] }), { status: 200 });

  it("waits before trying a busy model again", async () => {
    llmRetry.waitsMs = [40, 40];
    const busy = () => new Response("overloaded", { status: 503 });
    const t0 = Date.now();
    const { seen, result } = await run([busy, busy, ok]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(75);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(Object.values(result.overrides).map((o) => o.narration).join(" ")).toContain("온천이 무료");
  });

  it("goes straight to the settings model when the top model is not available", async () => {
    llmRetry.waitsMs = [10_000, 10_000];
    const missing = () => new Response("model not found", { status: 404 });
    const t0 = Date.now();
    const { seen } = await run([missing, ok]);
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(seen[0]).toContain("gemini-3.1-pro-preview");
    expect(seen[1]).not.toContain("gemini-3.1-pro-preview");
  });
});

describe("plain Korean failure message", () => {
  it("names the cause in easy words", async () => {
    const { aiScriptFailMessage } = await import("@/lib/server/llm");
    expect(aiScriptFailMessage("AI가 대본을 돌려주지 않았습니다. (빈 답 (SAFETY))")).toContain("민감한 내용");
    expect(aiScriptFailMessage("AI가 대본을 돌려주지 않았습니다. (AI 호출 실패 (503): overloaded)")).toContain("제미나이(구글 AI) 서버");
    expect(aiScriptFailMessage("AI가 대본을 돌려주지 않았습니다. (AI 호출 실패 (429): too many)")).toContain("1분쯤");
    expect(aiScriptFailMessage("AI가 대본을 돌려주지 않았습니다. (AI 호출 실패 (400): API key not valid)")).toContain("AI 키");
    expect(aiScriptFailMessage("AI가 대본을 돌려주지 않았습니다. (빈 답 (OTHER))")).toContain("세 번 다 빈 답");
    for (const m of ["빈 답 (OTHER)", "AI 호출 실패 (503): x"]) expect(aiScriptFailMessage(m)).not.toMatch(/OTHER|503/);
  });
});
