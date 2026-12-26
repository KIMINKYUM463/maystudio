import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

/**
 * 메이 12/26 「api 말고 이 클로드코드를 연동」→「내 설치판에만」: 대본은 이 컴퓨터의 Claude Code(메이 구독)로 쓴다.
 * .env.local 에 MAYSTUDIO_CLAUDE_CODE=1 이 있을 때만 켜진다 — 수강생 설치판·웹사이트판에는 이 값이 없다.
 * 도구·설정·MCP 없이 글만 받는다(메이의 다른 작업 규칙이 대본에 섞이지 않게). 실패하면 llm.ts 가 원래 AI(제미나이 등)로 넘어간다.
 */
const CLAUDE_BIN = process.env.MAYSTUDIO_CLAUDE_BIN || path.join(os.homedir(), ".local", "bin", "claude");
const MODEL = process.env.MAYSTUDIO_CLAUDE_CODE_MODEL || "opus";

export function callClaudeCode(system: string, user: string, timeoutMs = 180_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      CLAUDE_BIN,
      ["-p", "--model", MODEL, "--system-prompt", system, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "text"],
      { cwd: os.tmpdir(), env: { ...process.env, MAYSTUDIO_CLAUDE_CODE: "" }, stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Claude Code 시간 초과"));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Claude Code를 실행하지 못했어요: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = out.trim();
      // 로그인 만료 등은 0으로 끝나도 안내 문장만 온다
      if (code !== 0 || /^(Failed to authenticate|Not logged in|Invalid API key)/i.test(text)) {
        reject(new Error(`Claude Code 실패 (${code}): ${(text || err).slice(0, 300)}`));
        return;
      }
      resolve(text);
    });
    child.stdin.end(user);
  });
}
