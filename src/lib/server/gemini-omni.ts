/**
 * 메이 12/25 「이것도 모델로 하나 넣어줘 뒤에(제미나이 키)」: Gemini Omni 1.2 Flash image-to-video with the student's own Gemini key.
 * Interactions API only (generateContent answers 400). Paid-tier keys only. 720p 9:16, 3~15 whole seconds (min 3), sound included.
 * 12/25 test: 3s 720p = 17,376 video tokens (3 × 5,792) + ~1,200 input → about $0.22 (≈300원), answered in 23s.
 *
 * The call answers only when the clip is done (~20~60s), so it runs in the background and the usual poll picks it up
 * by its job id (「omni-…」). A server restart or closed page loses the running call → the poll says 「다시 만들어 주세요」.
 */
import type { Settings } from "../types";
import { BadRequestError } from "./http";

import { OMNI_MODEL_ID } from "../replicate-models";
export { OMNI_MODEL_ID };
const API_MODEL = "gemini-omni-1.2-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export function isOmniModel(model: string): boolean {
  return model === OMNI_MODEL_ID;
}

export function isOmniJob(jobId: string | undefined): boolean {
  return Boolean(jobId?.startsWith("omni-"));
}

type OmniJob = { status: "processing" } | { status: "succeeded"; buffer: Buffer } | { status: "failed"; error: string };
const JOBS = new Map<string, OmniJob>();

/** Omni makes 3~15s; the app asks 2~6s per shot → at least 3. */
export function omniSeconds(sec: number): number {
  return Math.min(15, Math.max(3, Math.round(sec)));
}

function errorText(status: number, body: string): string {
  let msg = body;
  try {
    msg = String((JSON.parse(body) as { error?: { message?: string } }).error?.message ?? body);
  } catch {
    /* keep raw */
  }
  if (status === 403 || status === 401) return "제미나이 키가 맞지 않거나 이 모델을 쓸 수 없어요. 결제가 연결된 Gemini 키인지 확인해 주세요.";
  if (status === 429) return "제미나이 사용량 한도에 걸렸어요. 잠시 뒤 다시 하거나, 결제가 연결된 키인지 확인해 주세요.";
  return `제미나이 영상 오류 (${status}): ${msg.slice(0, 240)}`;
}

type Content = { type?: string; data?: string; uri?: string; mime_type?: string };

function findVideo(body: unknown): Content | null {
  if (!body || typeof body !== "object") return null;
  if (Array.isArray(body)) {
    for (const item of body) {
      const hit = findVideo(item);
      if (hit) return hit;
    }
    return null;
  }
  const c = body as Content & Record<string, unknown>;
  if (c.type === "video" && (c.data || c.uri)) return c;
  for (const v of Object.values(c)) {
    if (v && typeof v === "object") {
      const hit = findVideo(v);
      if (hit) return hit;
    }
  }
  return null;
}

/** delivery "uri" (clips over 4MB): wait until the file is ACTIVE, then download it with the key. */
async function downloadUri(key: string, uri: string): Promise<Buffer> {
  const name = uri.split("/").pop()?.split("?")[0] ?? "";
  if (!/^[\w-]+$/.test(name)) throw new Error("제미나이가 준 영상 주소를 읽지 못했어요.");
  for (let i = 0; i < 90; i++) {
    const res = await fetch(`${BASE}/files/${name}`, { headers: { "x-goog-api-key": key } });
    const info = (await res.json().catch(() => ({}))) as { state?: string };
    if (info.state === "FAILED") throw new Error("제미나이가 영상 파일을 만들지 못했어요.");
    if (info.state === "ACTIVE" || !info.state) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const res = await fetch(`${BASE}/files/${name}:download?alt=media`, { headers: { "x-goog-api-key": key } });
  if (!res.ok) throw new Error(`제미나이 영상을 받지 못했어요 (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

async function generate(key: string, image: Buffer, mime: string, prompt: string, seconds: number): Promise<Buffer> {
  const res = await fetch(`${BASE}/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      model: API_MODEL,
      input: [
        { type: "image", data: image.toString("base64"), mime_type: mime },
        { type: "text", text: prompt },
      ],
      response_format: {
        type: "video",
        duration: `${seconds}s`,
        aspect_ratio: "9:16",
        resolution: "720p",
        // Inline answers stop at 4MB (~4s of 720p): longer clips come as a file to download.
        ...(seconds > 4 ? { delivery: "uri" } : {}),
      },
    }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(errorText(res.status, text));
  const video = findVideo(JSON.parse(text));
  if (video?.data) return Buffer.from(video.data, "base64");
  if (video?.uri) return downloadUri(key, video.uri);
  throw new Error("제미나이가 영상을 주지 않았어요. 프롬프트나 사진이 막혔을 수 있어요. 다시 만들어 주세요.");
}

/** Starts the clip in the background; returns the job id the poll uses. */
export function startOmniJob(settings: Pick<Settings, "geminiKey">, image: Buffer, mime: string, prompt: string, seconds: number): string {
  const key = settings.geminiKey.trim();
  if (!key) throw new BadRequestError("설정에서 Gemini 키를 넣어 주세요. (Gemini Omni는 제미나이 키로 만들어요)");
  const id = `omni-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  JOBS.set(id, { status: "processing" });
  generate(key, image, mime, prompt, omniSeconds(seconds)).then(
    (buffer) => JOBS.set(id, { status: "succeeded", buffer }),
    (error: unknown) => JOBS.set(id, { status: "failed", error: error instanceof Error ? error.message : String(error) }),
  );
  return id;
}

/** Undefined = this server/page no longer knows the job (restarted). */
export function omniJob(id: string): OmniJob | undefined {
  return JOBS.get(id);
}

export function forgetOmniJob(id: string): void {
  JOBS.delete(id);
}
