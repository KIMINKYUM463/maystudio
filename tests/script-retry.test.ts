import { afterEach, describe, expect, it, vi } from "vitest";
import { rewriteWithLlm } from "@/lib/server/llm";
import { generateScript } from "@/lib/script/generator";
import { settingsSchema } from "@/lib/types";
import { sampleProject } from "./fixtures";

// 메이 12/13 수강생: Gemini가 빈 답을 주면 「AI가 대본을 돌려주지 않았습니다」로 바로 끝났다 → 다시 시도해야 한다.
describe("review script retries an empty AI answer", () => {
  afterEach(() => vi.unstubAllGlobals());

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
