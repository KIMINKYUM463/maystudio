// 12/28 다시 읽기
import { UPLOAD_FAILED } from "../ref-video";

/**
 * 쇼핑숏폼: 영상 한 편을 Gemini 파일 API로 올리고 JSON 답을 받는다 (레퍼 분석 · 소스 장면 나누기).
 * 수강생 Gemini 키로 브라우저(웹판)·서버(설치판) 어디서든 돈다 — CORS가 사이트를 허용한다 (ref-video.ts 와 같은 방식).
 */
const BASE = "https://generativelanguage.googleapis.com";
export const SHOP_VIDEO_MODEL = "gemini-3.5-flash";

async function geminiJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg;
    } catch {}
    throw new Error(`제미나이 오류 (${res.status}): ${msg}`);
  }
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

type Candidate = { content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string };

export function answerJson(data: Record<string, unknown>): Record<string, unknown> {
  const cand = (data.candidates as Candidate[] | undefined)?.[0];
  const text = cand?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
  // 제미나이가 { "scenes": [...] } 대신 목록 [...]만 보낼 때가 있다(12/27 더우인 소스 나누기) → list 로 받는다.
  const trimmed = text.trim();
  const arrayFirst = trimmed.indexOf("[") !== -1 && (trimmed.indexOf("{") === -1 || trimmed.indexOf("[") < trimmed.indexOf("{"));
  const json = arrayFirst ? trimmed.slice(trimmed.indexOf("["), trimmed.lastIndexOf("]") + 1) : trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1);
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? { list: parsed } : (parsed as Record<string, unknown>);
  } catch {
    console.error("[shop] unreadable gemini answer", cand?.finishReason, text.length, JSON.stringify(text.slice(0, 600)), "…", JSON.stringify(text.slice(-400)));
    throw new Error(`제미나이 답을 읽지 못했어요 (${cand?.finishReason ?? "빈 답"}). 다시 한 번 눌러 주세요.`);
  }
}

export async function askVideo(
  geminiKey: string,
  video: Blob,
  prompt: string,
  opts: { durationSec?: number; thinking?: "low" | "medium" | "high"; label?: string } = {},
): Promise<Record<string, unknown>> {
  const key = geminiKey.trim();
  if (!key) throw new Error("영상 읽기는 Gemini 키가 있어야 해요. 설정에서 Gemini 키를 넣어 주세요.");
  const auth = { "x-goog-api-key": key };
  const start = await fetch(`${BASE}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      ...auth,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(video.size),
      "X-Goog-Upload-Header-Content-Type": "video/mp4",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: opts.label ?? "shop-video" } }),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!start.ok || !uploadUrl) throw new Error(`제미나이에 영상을 올리지 못했어요 (${start.status}). Gemini 키를 확인해 주세요.`);
  const up = await geminiJson(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
    body: video,
    signal: AbortSignal.timeout(Math.max(120_000, (video.size / (256 * 1024)) * 1000)),
  }).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("제미나이 오류")) throw error;
    throw new Error(UPLOAD_FAILED);
  });
  let file = up.file as { name: string; uri: string; state?: string };
  try {
    for (let i = 0; file.state === "PROCESSING"; i++) {
      if (i > 90) throw new Error("제미나이가 영상을 준비하는 데 너무 오래 걸려요. 잠시 뒤 다시 해 주세요.");
      await new Promise((r) => setTimeout(r, 2000));
      file = (await geminiJson(`${BASE}/v1beta/${file.name}`, { headers: auth })) as typeof file;
    }
    if (file.state === "FAILED") throw new Error("제미나이가 이 영상을 읽지 못했어요. 다른 영상으로 해 주세요.");
    const long = (opts.durationSec ?? 30) > 45;
    const data = await geminiJson(`${BASE}/v1beta/models/${SHOP_VIDEO_MODEL}:generateContent`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { file_data: { mime_type: "video/mp4", file_uri: file.uri }, video_metadata: { fps: long ? 1 : 2 } },
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          mediaResolution: long ? "MEDIA_RESOLUTION_LOW" : "MEDIA_RESOLUTION_HIGH",
          thinkingConfig: { thinkingLevel: opts.thinking ?? "low" },
        },
      }),
    });
    return answerJson(data);
  } finally {
    void fetch(`${BASE}/v1beta/${file.name}`, { method: "DELETE", headers: auth }).catch(() => {});
  }
}

/** 사진 여러 장 + 글로 묻기 (소스 장면 조각 설명 — 조각마다 「장면 N」 글 뒤에 사진 3장). */
export async function askImages(
  geminiKey: string,
  parts: Array<{ text: string } | { jpeg: string } | { image: string; mime: string }>,
  prompt: string,
): Promise<Record<string, unknown>> {
  const key = geminiKey.trim();
  if (!key) throw new Error("Gemini 키가 있어야 해요. 설정에서 Gemini 키를 넣어 주세요.");
  const data = await geminiJson(`${BASE}/v1beta/models/${SHOP_VIDEO_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            ...parts.map((p) =>
              "jpeg" in p
                ? { inline_data: { mime_type: "image/jpeg", data: p.jpeg } }
                : "image" in p
                  ? { inline_data: { mime_type: p.mime, data: p.image } }
                  : { text: p.text },
            ),
            { text: prompt },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json", mediaResolution: "MEDIA_RESOLUTION_LOW", thinkingConfig: { thinkingLevel: "low" } },
    }),
  });
  return answerJson(data);
}

/** 글만 묻기 (검색어 다듬기 등 가벼운 일) — 대본은 llm.ts callProvider(최상급 모델)로 쓴다. */
export async function askText(geminiKey: string, prompt: string, model = SHOP_VIDEO_MODEL): Promise<Record<string, unknown>> {
  const key = geminiKey.trim();
  if (!key) throw new Error("Gemini 키가 있어야 해요. 설정에서 Gemini 키를 넣어 주세요.");
  const data = await geminiJson(`${BASE}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } },
    }),
  });
  return answerJson(data);
}

export const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
export const strs = (v: unknown, n: number, max: number) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, n)).filter(Boolean).slice(0, max);
