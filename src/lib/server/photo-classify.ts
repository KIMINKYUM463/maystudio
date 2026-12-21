import fs from "node:fs/promises";
import { classificationSchema, type PhotoClass } from "../photo-groups";
import type { Project, Settings } from "../types";
import { extractJson } from "./llm";
import { projectFilePath } from "./store";

/** Inline-image budget per photo; bigger files are skipped rather than blowing the request size. */
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const PROMPT = `너는 숙소 릴스 편집자다. 아래 사진들은 한 숙소의 공식 사진이고, 순서대로 index 0부터 번호가 붙어 있다.
각 사진마다 다음을 정해라.
- label: 사진에 보이는 것을 8자 이내 한국어로 구체적으로. 예: 야외수영장, 실내수영장, 노천탕, 객실 자쿠지, 히노끼 욕조, 침실, 거실, 오션뷰 객실, 외관, 야경, 로비, 조식, 정원, 바베큐장, 미디어아트
- group: water(수영장·스파·온천·노천탕·자쿠지·욕조 등 물이 보이는 시설) / signature(이 숙소에만 있는 볼거리: 뷰, 독특한 건축·인테리어, 정원, 야경, 체험 공간) / room(침실·거실·주방 등 객실 내부) / other(로비·입구, 주차장, 복도, 간판·표지판, 지도, 차량, 주류·브랜드 로고가 크게 보이는 사진, 사람 얼굴 클로즈업 등 숙소 영상에 쓰면 안 되거나 매력 없는 사진)
- 숙소 이름·로고 글자가 읽히는 사진(간판, 로고가 걸린 외관, 로고 벽, 로고 컵·어메니티)은 무조건 group other, score 1. 숏폼에는 상호를 보여 주지 않는다.
- place: indoor(지붕 아래 건물 안: 침실·거실·욕실·실내 욕조·실내수영장·로비·식당·복도) / outdoor(외관·전경·항공·마당·정원·테라스·발코니·노천탕·야외수영장·바다·산책로). 창밖이 보여도 방 안에서 찍었으면 indoor.
- people: 사진에 사람(멀리 있는 사람, 손·팔 포함)이 한 명이라도 보이면 true, 아무도 없으면 false.
- score: 1~5. 릴스 첫 화면에 나왔을 때 스크롤을 멈추게 할 정도. 선명하고 화려하고 사람이 가고 싶어지면 5, 흐리거나 평범하면 1.
사진에 없는 것을 지어내지 마라. 반드시 다음 JSON만 출력: {"photos":[{"index":0,"label":"...","group":"water","score":4,"place":"outdoor","people":false}]}`;

export type Photo = { index: number; mime: string; data: string };

const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Photos as inline images, indexed by their position in project.assets; `only` limits to some asset ids. */
export async function loadPhotos(project: Project, only?: Set<string>): Promise<Photo[]> {
  const photos: Photo[] = [];
  for (const [index, asset] of project.assets.entries()) {
    if (only && !only.has(asset.id)) continue;
    const mime = MIME[asset.file.split(".").pop()?.toLowerCase() ?? ""];
    if (!mime) continue;
    const buffer = await fs.readFile(projectFilePath(project.id, asset.file)).catch(() => null);
    if (!buffer || buffer.byteLength > MAX_PHOTO_BYTES) continue;
    photos.push({ index, mime, data: buffer.toString("base64") });
  }
  return photos;
}

async function postJson(url: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`사진 분류 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function askGemini(settings: Settings, photos: Photo[], prompt: string): Promise<string> {
  const parts = photos.flatMap((p) => [{ text: `index ${p.index}` }, { inlineData: { mimeType: p.mime, data: p.data } }]);
  const data = (await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.geminiModel)}:generateContent`,
    {
      contents: [{ role: "user", parts: [{ text: prompt }, ...parts] }],
      generationConfig: { responseMimeType: "application/json" },
    },
    { "x-goog-api-key": settings.geminiKey },
  )) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
}

async function askOpenAi(settings: Settings, photos: Photo[], prompt: string): Promise<string> {
  const content = [
    { type: "text", text: prompt },
    ...photos.flatMap((p) => [
      { type: "text", text: `index ${p.index}` },
      { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}`, detail: "low" } },
    ]),
  ];
  const data = (await postJson(
    "https://api.openai.com/v1/chat/completions",
    {
      model: settings.openaiModel,
      ...(/^(gpt-5|o\d)/.test(settings.openaiModel) ? { reasoning_effort: "low" } : {}),
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    },
    { Authorization: `Bearer ${settings.openaiKey}` },
  )) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? "";
}

/** Gemini first (cheap, many images per call), OpenAI as the fallback. */
export function askVision(settings: Settings, photos: Photo[], prompt: string): Promise<string> {
  return settings.geminiKey ? askGemini(settings, photos, prompt) : askOpenAi(settings, photos, prompt);
}

export function visionReady(settings: Settings): boolean {
  return Boolean(settings.geminiKey || settings.openaiKey);
}

export async function classifyPhotos(project: Project, settings: Settings): Promise<PhotoClass[]> {
  if (!visionReady(settings)) throw new Error("사진 분류에는 Gemini 또는 OpenAI 키가 필요해요. 설정에서 넣어주세요.");
  const photos = await loadPhotos(project);
  if (photos.length === 0) throw new Error("분류할 사진이 없어요.");
  const text = await askVision(settings, photos, PROMPT);
  return classificationSchema.parse(extractJson(text)).photos;
}
