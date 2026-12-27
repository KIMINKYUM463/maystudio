import { NEGATIVE_PROMPT } from "../script/video-prompts";
import { extname } from "node:path";
import { DEFAULT_REPLICATE_MODEL, REPLICATE_I2V_MODELS, RETIRED_REPLICATE_MODELS } from "../replicate-models";
import type { Settings } from "../types";
import { BadRequestError } from "./http";

export { DEFAULT_REPLICATE_MODEL, REPLICATE_I2V_MODELS } from "../replicate-models";
export type { ReplicateModelId } from "../replicate-models";
export type PredictionStatus = "starting" | "processing" | "succeeded" | "failed" | "canceled";
export type Prediction = {
  id: string;
  status: PredictionStatus;
  output?: unknown;
  error?: string | null;
  completed_at?: string | null;
  /** Replicate deletes API outputs an hour after they finish. */
  data_removed?: boolean;
  /** "owner/name" of the model that ran it. */
  model?: string;
  /** What it was asked (Replicate returns it), to run the same job again. */
  input?: Record<string, unknown>;
};

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export function imageDataUri(buffer: Buffer, file: string): string {
  const mime = MIME[extname(file).toLowerCase()];
  if (!mime) throw new BadRequestError("Replicate는 JPG·PNG·WEBP만 영상으로 바꿀 수 있어요.");
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

/** Official I2V models each name the still differently. */
/**
 * `lastImage`: the clip must END on this picture. For an empty place we pass the photo itself — then nothing (a truck
 * driving through the yard, 메이 12/13) can come in and stay, because the last frame has to look like the photo again.
 */
export type I2vOptions = {
  /** Seedance 1 Pro Fast only: clip length in whole seconds (2~12). */
  durationSec?: number;
  /** Seedance only: lock the camera (water, steam, fire shots) instead of asking for it in words. */
  cameraFixed?: boolean;
};

export function i2vInput(model: string, image: string, prompt: string, lastImage?: string, options: I2vOptions = {}): Record<string, unknown> {
  if (model.includes("seedance-1-pro-fast"))
    // No last_frame_image on this model; the "no people / no vehicles" line in the prompt and the short clip keep the place empty.
    return {
      image,
      prompt,
      duration: Math.min(12, Math.max(2, Math.round(options.durationSec ?? 2))),
      resolution: "720p",
      aspect_ratio: "9:16",
      camera_fixed: Boolean(options.cameraFixed),
    };
  if (model.includes("kling")) return { start_image: image, prompt, duration: 5, negative_prompt: NEGATIVE_PROMPT };
  if (model.includes("seedance"))
    return { image, prompt, duration: 5, resolution: "720p", aspect_ratio: "9:16", ...(lastImage ? { last_frame_image: lastImage } : {}) };
  return { image, prompt, ...(lastImage && model.includes("wan") ? { last_image: lastImage } : {}) };
}

export function outputFileUrl(output: unknown): string | null {
  if (typeof output === "string" && /^https?:\/\//i.test(output)) return output;
  if (Array.isArray(output)) {
    for (const item of output) {
      const url = outputFileUrl(item);
      if (url) return url;
    }
  }
  if (output && typeof output === "object" && "href" in output && typeof (output as { href: unknown }).href === "string") {
    return (output as { href: string }).href;
  }
  return null;
}

/** Network hiccup or a busy gateway: safe to ask again when nothing is created by the request. */
function passing(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /timed out|TimeoutError|AbortError|fetch failed|Failed to fetch|NetworkError|Load failed|ECONNRESET|ETIMEDOUT/i.test(text);
}

/** GETs only (checks, downloads): a slow or dropped connection tries again with a fresh time limit. */
async function fetchWithRetry(url: string, init: RequestInit, timeoutMs: number, tries = 3): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if ([502, 503, 504].includes(res.status) && attempt < tries) throw new Error(`fetch failed (${res.status})`);
      return res;
    } catch (error) {
      if (attempt >= tries || !passing(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
}

/**
 * 메이 12/15 학생 화면 「Replicate 오류 (429): … reduced to 6 requests per minute with a burst of 1 requests while you have
 * less than $5.0 in credit」: 크레딧이 $5 미만인 계정은 1분에 6번·한 번에 1개만 받아 줘서, 여러 컷을 한꺼번에 누르면 2번째부터 막혔다.
 * 429는 아무것도 만들지 않으므로(요금 없음) 만들기 요청을 한 줄로 세워 보내고, 막히면 알려 준 시간(없으면 10초)만큼 기다렸다 다시 보낸다.
 */
let postQueue: Promise<unknown> = Promise.resolve();
const THROTTLE_TRIES = 12;

function throttleWaitMs(res: Response, body: string): number {
  const header = Number(res.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header, 60) * 1000 + 500;
  const m = /resets in ~?(\d+)\s*s/i.exec(body);
  return m ? Math.min(Number(m[1]), 60) * 1000 + 1000 : 10_000;
}

function postWithThrottleWait(url: string, init: RequestInit): Promise<Response> {
  const run = async (): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (res.status !== 429 || attempt >= THROTTLE_TRIES) return res;
      const body = await res.text();
      // 「6 requests per minute」 계정은 넉넉히 10초 간격이 안전하다.
      await new Promise((resolve) => setTimeout(resolve, Math.max(throttleWaitMs(res, body), /per minute/i.test(body) ? 10_000 : 0)));
    }
  };
  const next = postQueue.then(run, run);
  postQueue = next.catch(() => undefined);
  return next;
}

async function replicateJson(key: string, url: string, init?: RequestInit): Promise<unknown> {
  const reqInit: RequestInit = {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  };
  // A POST creates a paid prediction, so it is sent once; status checks are retried. A 429 creates nothing, so a POST
  // that was throttled waits and tries again (see postWithThrottleWait).
  const res =
    (init?.method ?? "GET").toUpperCase() === "GET"
      ? await fetchWithRetry(url, reqInit, 30_000)
      : await postWithThrottleWait(url, reqInit);
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* keep raw text */
  }
  if (!res.ok) {
    const detail = typeof data === "object" && data && "detail" in data ? String((data as { detail: unknown }).detail) : text;
    if (res.status === 429 && /less than \$5/i.test(detail)) {
      throw new BadRequestError("리플리케이트 크레딧이 5달러보다 적어서 1분에 6개까지만 만들 수 있어요. 잠시 뒤 다시 누르거나, 크레딧을 5달러 이상 충전하면 한꺼번에 돼요.");
    }
    throw new BadRequestError(`Replicate 오류 (${res.status}): ${detail.slice(0, 240)}`);
  }
  return data;
}

export function modelIdFor(settings: Pick<Settings, "replicateModel">): string {
  const saved = settings.replicateModel.trim();
  const wanted = saved && !RETIRED_REPLICATE_MODELS.includes(saved) ? saved : DEFAULT_REPLICATE_MODEL;
  return REPLICATE_I2V_MODELS.some((m) => m.id === wanted) ? wanted : DEFAULT_REPLICATE_MODEL;
}

export async function createI2vPrediction(settings: Settings, image: string, prompt: string, lastImage?: string, options: I2vOptions = {}): Promise<Prediction> {
  if (!settings.replicateKey.trim()) throw new BadRequestError("설정에서 Replicate API 토큰을 입력하세요.");
  const model = modelIdFor(settings);
  const data = (await replicateJson(
    settings.replicateKey,
    `https://api.replicate.com/v1/models/${model}/predictions`,
    { method: "POST", body: JSON.stringify({ input: i2vInput(model, image, prompt, lastImage, options) }) },
  )) as Prediction;
  if (!data?.id) throw new BadRequestError("Replicate가 작업 ID를 주지 않았어요.");
  return data;
}

/** Image-edit model for season images: keeps the place, repaints the season, outputs 9:16 (~$0.039 per image). */
export const SEASON_IMAGE_MODEL = "google/nano-banana";

export async function createSeasonImagePrediction(settings: Settings, image: string, prompt: string, extra: string[] = []): Promise<Prediction> {
  if (!settings.replicateKey.trim()) throw new BadRequestError("설정에서 Replicate API 토큰을 입력하세요.");
  const data = (await replicateJson(
    settings.replicateKey,
    `https://api.replicate.com/v1/models/${SEASON_IMAGE_MODEL}/predictions`,
    {
      method: "POST",
      body: JSON.stringify({ input: { prompt, image_input: [image, ...extra], aspect_ratio: "9:16", output_format: "jpg" } }),
    },
  )) as Prediction;
  if (!data?.id) throw new BadRequestError("Replicate가 작업 ID를 주지 않았어요.");
  return data;
}

/**
 * Replicate·모델 쪽 일시 오류인지 (메이 12/16 Seedance 「The service encountered an unexpected internal error」).
 * 내용 검사에 걸린 것(민감·정책)은 다시 해도 같으니 아니다.
 */
export function isTransientFailure(error: string | null | undefined): boolean {
  const e = error ?? "";
  if (/sensitive|flagged|nsfw|moderat|policy|safety|content/i.test(e)) return false;
  return /internal error|unexpected|timed? ?out|temporar|unavailable|overloaded|try again|E\d{4}|5\d\d/i.test(e);
}

/** 실패한 작업을 같은 모델·같은 입력으로 다시 시작한다. */
export async function rerunPrediction(settings: Settings, failed: Prediction): Promise<Prediction | null> {
  if (!failed.model || !failed.input || !/^[\w.-]+\/[\w.-]+$/.test(failed.model)) return null;
  const data = (await replicateJson(settings.replicateKey, `https://api.replicate.com/v1/models/${failed.model}/predictions`, {
    method: "POST",
    body: JSON.stringify({ input: failed.input }),
  })) as Prediction;
  return data?.id ? data : null;
}

export async function getPrediction(settings: Settings, id: string): Promise<Prediction> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new BadRequestError("잘못된 작업 ID예요.");
  return (await replicateJson(settings.replicateKey, `https://api.replicate.com/v1/predictions/${id}`)) as Prediction;
}

/** Stops a running job on Replicate (free). Errors are ignored by callers: the job may already be over. */
export async function cancelPrediction(settings: Settings, id: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return;
  await replicateJson(settings.replicateKey, `https://api.replicate.com/v1/predictions/${id}/cancel`, { method: "POST" });
}

/**
 * 메이 12/13 「10개 중 2번째가 만드는 중으로 멈춰 있어」 · 「리플리케이트가 또 저장 주소를 바꾸면?」: the website edition runs in
 * the browser, which can only read replicate.delivery (through the relay). For any other file host the site's own server
 * (/media/replicate-file, outside /api so the page service worker never takes it) asks Replicate for this job's file by
 * its job id and streams it back — so a new storage address from Replicate keeps working without a code change.
 */
function browserFetch(url: string, job?: { settings: Settings; id: string }): Promise<Response> | null {
  if (typeof window === "undefined") return null;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (host === "replicate.delivery") return null;
  if (job && /^[A-Za-z0-9_-]{1,64}$/.test(job.id)) {
    return fetchWithRetry(`/media/replicate-file?id=${job.id}`, { headers: { "x-replicate-key": job.settings.replicateKey } }, 90_000);
  }
  return fetchWithRetry(`/media/replicate-file?url=${encodeURIComponent(url)}`, {}, 90_000);
}

/** 12/28 폰 진단: 「연결 중」 → 「받는 중 3.2/10.2MB」로 어디서 멈추는지 화면에 보이게 알린다. */
export type DownloadProgress = (text: string) => void;

async function readWithProgress(res: Response, onProgress?: DownloadProgress, onBytes?: () => void): Promise<ArrayBuffer> {
  const total = Number(res.headers.get("content-length")) || 0;
  if ((!onProgress && !onBytes) || !res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  const mb = (n: number) => (n / 1e6).toFixed(1);
  onProgress?.(`받는 중 0${total ? `/${mb(total)}` : ""}MB`);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    onBytes?.();
    onProgress?.(`받는 중 ${mb(got)}${total ? `/${mb(total)}` : ""}MB`);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out.buffer;
}

/**
 * 메이 12/28 폰(가게 와이파이) 「받는 중 3.7/10.2MB · 165초」: 초당 20KB로 느리게 받히는데 90초 제한에 끊겨 처음부터 다시 받았다.
 * 전체 시간 제한 대신 「45초 동안 한 바이트도 안 오면」 끊고, 그때만 2번 더 다시 받는다.
 */
const IDLE_MS = 45_000;
async function fetchWhileMoving(url: string, onProgress?: DownloadProgress, tries = 3): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(new Error("45초 동안 영상이 한 조각도 안 왔어요")), IDLE_MS);
    };
    kick();
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new BadRequestError(`영상을 받지 못했어요 (${res.status}).`);
      return await readWithProgress(res, onProgress, kick);
    } catch (error) {
      if (attempt >= tries || error instanceof BadRequestError) throw error;
      onProgress?.(`다시 연결 중 (${attempt + 1}번째)`);
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * 메이 12/28 「폰 속도 측정 11~12Mbps」인데 이 파일만 초당 30KB: 같은 와이파이의 맥은 10MB를 1초에 받았다.
 * 연결 하나가 유난히 느린 경우라, 파일을 4조각으로 나눠 동시에 받는다(파일 서버가 조각 받기를 허용: 206).
 * 조각 받기를 안 해 주면 처음 요청 하나로 통째로 받는다.
 */
const PIECES = 4;
async function fetchPiece(url: string, start: number, end: number, onBytes: (n: number) => void, tries = 3): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(new Error("45초 동안 영상이 한 조각도 안 왔어요")), IDLE_MS);
    };
    kick();
    let got = 0;
    try {
      const res = await fetch(url, { headers: { range: `bytes=${start}-${end}` }, signal: ctrl.signal });
      if (res.status !== 206 || !res.body) throw new BadRequestError(`영상을 받지 못했어요 (${res.status}).`);
      const reader = res.body.getReader();
      const out = new Uint8Array(end - start + 1);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out.set(value, got);
        got += value.byteLength;
        onBytes(value.byteLength);
        kick();
      }
      if (got !== out.byteLength) throw new Error("영상 조각이 덜 왔어요");
      return out;
    } catch (error) {
      onBytes(-got);
      if (attempt >= tries || error instanceof BadRequestError) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function fetchInPieces(url: string, onProgress?: DownloadProgress): Promise<ArrayBuffer> {
  // 브라우저에선 content-range 머리글을 못 읽어서(CORS) 전체 크기는 HEAD의 content-length로 안다.
  const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const total = head?.ok ? Number(head.headers.get("content-length")) || 0 : 0;
  if (total < 2_000_000) return fetchWhileMoving(url, onProgress);
  const size = Math.ceil(total / PIECES);
  let got = 0;
  const mb = (n: number) => (n / 1e6).toFixed(1);
  onProgress?.(`받는 중 0/${mb(total)}MB`);
  // 12/28 아이폰 사파리 「확인 실패: Load failed」: 사파리는 조각 받기(range) 전에 허락을 먼저 묻는데(preflight)
  // 이 파일 서버가 허락 답을 안 줘서 조각 받기가 전부 실패했다 → 실패하면 바로 통째로 받는다.
  const pieces = await Promise.all(
    Array.from({ length: PIECES }, (_, i) => {
      const start = i * size;
      const end = Math.min(total, start + size) - 1;
      return fetchPiece(url, start, end, (n) => {
        got += n;
        onProgress?.(`받는 중 ${mb(got)}/${mb(total)}MB`);
      }, 1);
    }),
  ).catch(() => null);
  if (!pieces) return fetchWhileMoving(url, onProgress);
  const out = new Uint8Array(total);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.byteLength;
  }
  return out.buffer;
}

export async function downloadPredictionFile(url: string, job?: { settings: Settings; id: string }, onProgress?: DownloadProgress): Promise<Buffer> {
  onProgress?.("연결 중");
  const relayed = browserFetch(url, job);
  let buffer: Buffer;
  if (relayed) {
    const res = await relayed;
    if (!res.ok) throw new BadRequestError(`영상을 받지 못했어요 (${res.status}).`);
    buffer = Buffer.from(await readWithProgress(res, onProgress));
  } else {
    buffer = Buffer.from(await fetchInPieces(url, onProgress));
  }
  if (buffer.byteLength < 32) throw new BadRequestError("받은 영상 파일이 비어 있어요.");
  return buffer;
}

/** Why a finished prediction has no file, in plain words (메이 12/13 문구). */
export function missingOutputMessage(prediction: Prediction, now = Date.now()): string {
  const done = prediction.completed_at ? Date.parse(prediction.completed_at) : NaN;
  if (prediction.data_removed || (Number.isFinite(done) && now - done > 55 * 60_000)) {
    return "리플리케이트 서버에서는 생성 후 1시간만 보관됩니다. 1시간이 지나 서버에서 받아올 수 없어요.";
  }
  return "Replicate가 다 만들었다고 했는데 파일이 없어요. 다시 만들어 주세요.";
}
