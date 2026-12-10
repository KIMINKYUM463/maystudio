/**
 * 사용량 기록 (메이 12/10 「전체 한 번 돌릴 때 각 얼마」): in development, every paid API call the server makes is
 * appended to data/usage.jsonl (service, model, tokens/characters/units, a short step hint). No keys are written.
 * Turn on in production with MAYSTUDIO_USAGE_LOG=1.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  startReelCollector();
  if (process.env.NODE_ENV === "production" && process.env.MAYSTUDIO_USAGE_LOG !== "1") return;
  const { appendFile, mkdir } = await import("node:fs/promises");
  const path = await import("node:path");
  const file = path.join(process.env.MAYSTUDIO_DATA_DIR ?? path.join(process.cwd(), "data"), "usage.jsonl");
  await mkdir(path.dirname(file), { recursive: true }).catch(() => {});
  const write = (row: Record<string, unknown>) => appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`).catch(() => {});
  const original = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const res = await original(input, init);
    try {
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("generativelanguage.googleapis.com") && /:generateContent/.test(url)) {
        const model = /models\/([^:]+):/.exec(url)?.[1] ?? "?";
        const j = await res.clone().json().catch(() => null);
        const u = j?.usageMetadata ?? {};
        const kind = /"IMAGE"/.test(body) ? "image" : /"AUDIO"/.test(body) ? "tts" : "text";
        void write({ service: "gemini", model: decodeURIComponent(model), kind, input: u.promptTokenCount ?? 0, output: u.candidatesTokenCount ?? 0, thinking: u.thoughtsTokenCount ?? 0, ok: res.ok });
      } else if (url.includes("api.elevenlabs.io") && url.includes("/text-to-speech/")) {
        const parsed = body ? JSON.parse(body) : {};
        void write({ service: "elevenlabs", model: parsed.model_id ?? "?", characters: String(parsed.text ?? "").length, ok: res.ok });
      } else if (url.includes("api.fish.audio")) {
        const parsed = body ? JSON.parse(body) : {};
        void write({ service: "fishaudio", characters: String(parsed.text ?? "").length, ok: res.ok });
      } else if (url.includes("api.replicate.com") && /\/predictions$/.test(url) && init?.method === "POST") {
        void write({ service: "replicate", model: /models\/([^/]+\/[^/]+)\/predictions/.exec(url)?.[1] ?? "?", units: 1, ok: res.ok });
      } else if (url.includes("api.anthropic.com") || url.includes("api.openai.com")) {
        const j = await res.clone().json().catch(() => null);
        void write({ service: url.includes("anthropic") ? "anthropic" : "openai", model: j?.model ?? "?", input: j?.usage?.input_tokens ?? j?.usage?.prompt_tokens ?? 0, output: j?.usage?.output_tokens ?? j?.usage?.completion_tokens ?? 0, ok: res.ok });
      }
    } catch {
      /* logging never breaks a request */
    }
    return res;
  };
}

/** Starts the reel collector loop with the server: checks hourly, collects at the interval set in settings. */
function startReelCollector() {
  // The dev server (start-dev.bat) works on a data copy; only the live server talks to Meta.
  if (process.env.MAYSTUDIO_NO_JOBS) return;
  void import("./lib/server/reel-collector").then(({ collectIfDue }) => {
    const tick = () => void collectIfDue().catch((error) => console.error("[reels]", error));
    setTimeout(tick, 30_000);
    setInterval(tick, 3_600_000);
  });
}
