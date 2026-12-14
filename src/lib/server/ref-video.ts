import { refReelSchema, type Settings } from "../types";
import type { RefReel } from "../stay-ref";

/**
 * 수강생이 올린 레퍼런스 릴스(mp4)를 수강생 Gemini 키로 읽어 장면표를 만든다 (메이 12/14).
 * 시험(한옥스테이 잇 28초): 고화질·초당 2장·생각 낮춤으로 나레이션·첫 장면 손 동작·빛·소구점이 정확했고,
 * 컷 경계만 0.3~0.9초 밀렸다 → 경계는 브라우저가 화면 차이로 찾아(ref-cuts.ts) 여기 넘기고, 제미나이는 내용만 채운다.
 */
export const REF_VIDEO_MODEL = "gemini-3.5-flash";
export const REF_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

const BASE = "https://generativelanguage.googleapis.com";
export const UPLOAD_FAILED =
  "영상을 끝까지 보내지 못했어요(인터넷이 느리거나 끊겼어요). 요금은 나가지 않았어요. 와이파이를 확인하고 다시 올려 주세요.";

export type RefVideoResult = { reel: RefReel; transcript: string };

function promptFor(cuts: number[], durationSec: number): string {
  const segs = cuts.length
    ? [0, ...cuts]
        .map((s, i, all) => `${i + 1}. ${s.toFixed(1)}–${(all[i + 1] ?? durationSec).toFixed(1)}초`)
        .join("\n")
    : "";
  return `이 숙소 소개 릴스를 분석해. 답은 JSON 하나만.

${segs ? `컷 구간은 이미 정해져 있어(화면이 바뀌는 순간을 따로 잼). 이 구간마다 정확히 한 줄씩, 같은 순서·같은 개수로 써:\n${segs}\n` : "화면이 다른 장면으로 바뀔 때마다(컷 전환) 한 줄씩 써.\n"}
JSON 모양:
{
  "transcript": "나레이션 전문 받아쓰기(들리는 그대로)",
  "name": "숙소를 부르는 말(영상에 나오면, 없으면 빈칸)",
  "timeOfDay": "day | dusk | night | mixed  (컷 대부분의 시간대)",
  "tone": "전체 빛·색 한 줄 (예: 해 질 녘 파란 하늘 + 실내 따뜻한 조명)",
  "hookShot": "0~1.5초 첫 화면에 무엇을 보여 줬는지",
  "hookAction": "첫 화면의 사람·손 동작(어느 손, 손바닥/손가락, 무엇을 어떻게). 없으면 빈칸",
  "heroFeature": "가장 많이 반복된 핵심 소구점(반복 횟수 포함)",
  "shots": [
    { "t": "0.0–2.9", "scene": "장면", "camera": "카메라 무빙", "light": "빛·시간대", "caption": "화면 자막", "action": "사람·손 동작(없으면 빈칸)" }
  ]
}

규칙:
- camera: 컷 처음과 끝 화면을 비교해. 사물이 점점 커지면 전진, 작아지면 뒤로 빠지기, 옆으로 흐르면 옆으로 흐르기, 둘레를 돌면 돌기, 위로 오르며 드러나면 상승, 위아래로 기울면 기울이기, 제자리에서 돌리면 팬. 짐벌로 천천히 들어가는 미세한 움직임도 전진. 화면이 정말 하나도 안 움직일 때만 고정.
- light: 창밖·하늘 색으로 판단(파란 하늘+켜진 조명=해 질 녘, 검은 하늘=밤, 흰/밝은 하늘=낮).
- 모두 한국어.`;
}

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

/** Uploads the video to the Gemini File API (works from the student's browser: CORS allows the site), then reads it. */
export async function analyzeRefVideo(
  settings: Pick<Settings, "geminiKey">,
  video: Blob,
  cuts: number[],
  durationSec: number,
): Promise<RefVideoResult> {
  const key = settings.geminiKey.trim();
  if (!key) throw new Error("레퍼런스 영상 읽기는 Gemini 키가 있어야 해요. 설정에서 Gemini 키를 넣어 주세요.");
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
    body: JSON.stringify({ file: { display_name: "ref-reel" } }),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!start.ok || !uploadUrl) throw new Error(`제미나이에 영상을 올리지 못했어요 (${start.status}). Gemini 키를 확인해 주세요.`);

  // A dropped connection mid-upload costs nothing (Gemini bills only the reading step) — say so plainly.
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
    if (file.state === "FAILED") throw new Error("제미나이가 이 영상을 읽지 못했어요. 다른 mp4로 해 주세요.");

    const data = await geminiJson(`${BASE}/v1beta/models/${REF_VIDEO_MODEL}:generateContent`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              // 2 frames/s at high resolution caught the hand and the light; long videos drop to 1/s to keep the cost down.
              { file_data: { mime_type: "video/mp4", file_uri: file.uri }, video_metadata: { fps: durationSec > 45 ? 1 : 2 } },
              { text: promptFor(cuts, durationSec) },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          mediaResolution: "MEDIA_RESOLUTION_HIGH",
          thinkingConfig: { thinkingLevel: "low" },
        },
      }),
    });
    return parseRefVideoAnswer(data, cuts, durationSec);
  } finally {
    void fetch(`${BASE}/v1beta/${file.name}`, { method: "DELETE", headers: auth }).catch(() => {});
  }
}

type Candidate = { content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string };

/** Pulls the JSON answer out and pins each shot to the measured cut times. */
export function parseRefVideoAnswer(data: Record<string, unknown>, cuts: number[], durationSec: number): RefVideoResult {
  const cand = (data.candidates as Candidate[] | undefined)?.[0];
  const text = cand?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error(`제미나이 답을 읽지 못했어요 (${cand?.finishReason ?? "빈 답"}). 다시 한 번 눌러 주세요.`);
  }
  const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const tod = ["day", "dusk", "night", "mixed"].includes(String(raw.timeOfDay)) ? String(raw.timeOfDay) : "mixed";
  const bounds = [0, ...cuts, durationSec];
  const shots = (Array.isArray(raw.shots) ? raw.shots : []).slice(0, 60).map((s: Record<string, unknown>, i) => ({
    // Measured cut times win over the model's guesses (it drifted 0.3–0.9s in the test).
    t: cuts.length && i < bounds.length - 1 ? `${bounds[i].toFixed(1)}–${bounds[i + 1].toFixed(1)}` : clip(s.t, 20),
    scene: clip(s.scene, 200),
    camera: clip(s.camera, 60),
    light: clip(s.light, 60),
    caption: clip(s.caption, 120),
    action: clip(s.action, 120),
  }));
  if (!shots.length) throw new Error("제미나이가 장면을 하나도 찾지 못했어요. 숙소 영상이 맞는지 확인해 주세요.");
  const reel = refReelSchema.parse({
    name: clip(raw.name, 80),
    timeOfDay: tod,
    tone: clip(raw.tone, 200),
    hookShot: clip(raw.hookShot, 200),
    hookAction: clip(raw.hookAction, 200),
    heroFeature: clip(raw.heroFeature, 120),
    shots,
  });
  return { reel, transcript: clip(raw.transcript, 1500) };
}
