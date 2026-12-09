import { parseBuffer } from "music-metadata";
import { ELEVENLABS_DEFAULT_VOICE, FISHAUDIO_VOICES, GEMINI_VOICES, TYPECAST_VOICES, type Project, type Settings, type Voice } from "../types";
import { trimSpeechSilence } from "./audio-trim";
import { deleteProjectFile, detectAudioExt, saveAudioFile } from "./assets";

/** Turns the common voice-API refusals into a plain-Korean fix; anything else keeps the raw reply. */
export function ttsErrorMessage(status: number, body: string): string {
  if (/unusual_activity/i.test(body))
    return "일레븐랩스 무료 요금제가 이 요청을 막았어요(VPN·회사망 등). VPN을 끄거나 유료 요금제를 쓰세요.";
  if (status === 402 || /paid_plan_required|payment_required/i.test(body))
    return "이 목소리나 모델은 유료 요금제에서만 API로 쓸 수 있어요. 다른 목소리를 고르거나 요금제를 확인하세요.";
  if (/quota_exceeded|insufficient|credit/i.test(body)) return "음성 크레딧이 모자라요. 요금제·잔액을 확인하세요.";
  if (status === 401 || status === 403) return "음성 API 키가 맞지 않아요. 설정에서 키를 다시 넣어 주세요.";
  return `음성 생성 실패 (${status}): ${body.slice(0, 300)}`;
}

async function fetchAudio(url: string, init: RequestInit): Promise<Buffer> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(ttsErrorMessage(res.status, await res.text()));
  return Buffer.from(await res.arrayBuffer());
}

const ELEVENLABS_MODEL = "eleven_multilingual_v2";
const elevenlabsSettings = (voice: Voice) => ({ stability: 0.5, similarity_boost: 0.75, speed: voice.speed });
const ELEVENLABS_PCM_RATE = 24_000;

type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };

/**
 * Cuts one 16-bit mono PCM read of `lines.join(" ")` back into one clip per line, splitting halfway
 * through the pause between the last letter of a line and the first letter of the next.
 */
export function splitPcmByLines(pcm: Buffer, rate: number, alignment: Alignment, lines: string[]): Buffer[] {
  const starts = alignment.character_start_times_seconds;
  const ends = alignment.character_end_times_seconds;
  const total = pcm.length / 2 / rate;
  const cuts: number[] = [0];
  let offset = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const lastChar = Math.min(offset + lines[i].length - 1, ends.length - 1);
    const nextChar = Math.min(offset + lines[i].length + 1, starts.length - 1);
    cuts.push(Math.min(total, ((ends[lastChar] ?? total) + (starts[nextChar] ?? total)) / 2));
    offset += lines[i].length + 1;
  }
  cuts.push(total);
  return lines.map((_, i) => pcm.subarray(Math.round(cuts[i] * rate) * 2, Math.round(cuts[i + 1] * rate) * 2));
}

/** One ElevenLabs read of the whole script, so the voice keeps one tone instead of changing per line. */
async function synthesizeElevenLabsJoined(lines: string[], voice: Voice, key: string): Promise<Buffer[]> {
  const id = encodeURIComponent(voice.voiceId || ELEVENLABS_DEFAULT_VOICE);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}/with-timestamps?output_format=pcm_${ELEVENLABS_PCM_RATE}`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ text: lines.join(" "), model_id: ELEVENLABS_MODEL, voice_settings: elevenlabsSettings(voice) }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(ttsErrorMessage(res.status, await res.text()));
  const data = (await res.json()) as { audio_base64?: string; alignment?: Alignment };
  if (!data.audio_base64 || !data.alignment) throw new Error("일레븐랩스가 음성을 돌려주지 않았어요.");
  const pcm = Buffer.from(data.audio_base64, "base64");
  return splitPcmByLines(pcm, ELEVENLABS_PCM_RATE, data.alignment, lines).map((part) => pcmToWav(part, ELEVENLABS_PCM_RATE));
}

export function ttsKeyFor(voice: Voice, settings: Settings): string {
  if (voice.provider === "openai") return settings.openaiKey;
  if (voice.provider === "elevenlabs") return settings.elevenlabsKey;
  if (voice.provider === "fishaudio") return settings.fishaudioKey;
  if (voice.provider === "typecast") return settings.typecastKey;
  if (voice.provider === "gemini") return settings.geminiKey;
  return "";
}

function missingKey(): never {
  throw new Error("음성 API 키가 설정되지 않았습니다. 설정 화면에서 입력하세요.");
}

export async function synthesize(text: string, voice: Voice, settings: Settings): Promise<Buffer> {
  const key = ttsKeyFor(voice, settings);
  if (!key) throw new Error("음성 API 키가 설정되지 않았습니다. 설정 화면에서 입력하세요.");
  if (voice.provider === "openai") {
    return fetchAudio("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini-tts",
        voice: voice.voiceId || "nova",
        input: text,
        instructions: "밝고 자연스러운 한국어 여행 크리에이터 말투. 또박또박, 설레는 톤.",
        response_format: "mp3",
        speed: voice.speed,
      }),
    });
  }
  if (voice.provider === "elevenlabs") {
    const id = encodeURIComponent(voice.voiceId || ELEVENLABS_DEFAULT_VOICE);
    return fetchAudio(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL, voice_settings: elevenlabsSettings(voice) }),
    });
  }
  if (voice.provider === "fishaudio") {
    return fetchAudio("https://api.fish.audio/v1/tts", {
      method: "POST",
      // s3-pro-free: Fish Audio's free model (fair-use limits).
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", model: "s3-pro-free" },
      body: JSON.stringify({
        text,
        reference_id: voice.voiceId || FISHAUDIO_VOICES[0].id,
        format: "mp3",
        latency: "normal",
        prosody: { speed: voice.speed },
      }),
    });
  }
  if (voice.provider === "typecast") {
    return fetchAudio("https://api.typecast.ai/v1/text-to-speech", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_id: voice.voiceId || TYPECAST_VOICES[0].id,
        text,
        model: "ssfm-v30",
        language: "kor",
        prompt: { emotion_type: "preset", emotion_preset: "happy", emotion_intensity: 1 },
        output: { audio_format: "mp3", audio_tempo: voice.speed },
      }),
    });
  }
  if (voice.provider === "gemini") return synthesizeGemini(text, voice, key);
  throw new Error("음성 제공자가 '없음'으로 설정되어 있습니다.");
}

const GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts";
const GEMINI_SAMPLE_RATE = 24_000;

/** Gemini returns raw 16-bit mono PCM; wrap it in a WAV header so players and Remotion can read it. */
export function pcmToWav(pcm: Buffer, sampleRate = GEMINI_SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function synthesizeGemini(text: string, voice: Voice, key: string): Promise<Buffer> {
  // Gemini has no speed parameter; the pace is asked for in words.
  const pace = voice.speed >= 1.15 ? "조금 빠르게" : voice.speed <= 0.9 ? "천천히" : "자연스러운 속도로";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `설레는 여행 크리에이터가 친구에게 말하듯 밝게, ${pace} 읽어줘: ${text}` }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.voiceId || GEMINI_VOICES[0].id } } },
      },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`음성 생성 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
  };
  const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new Error("Gemini가 음성을 돌려주지 않았습니다.");
  const rate = Number(inline.mimeType?.match(/rate=(\d+)/)?.[1]) || GEMINI_SAMPLE_RATE;
  return pcmToWav(Buffer.from(inline.data, "base64"), rate);
}

export async function audioDurationSec(buffer: Buffer): Promise<number> {
  const isWav = buffer.subarray(0, 4).toString("ascii") === "RIFF";
  const meta = await parseBuffer(buffer, { mimeType: isWav ? "audio/wav" : "audio/mpeg" }, { duration: true });
  const duration = meta.format.duration;
  if (!duration || !Number.isFinite(duration)) throw new Error("음성 길이를 읽지 못했습니다.");
  return Math.round(duration * 100) / 100;
}

/** Generates one narration clip per scene and returns the updated project. */
export async function generateNarration(project: Project, settings: Settings): Promise<Project> {
  const lines = project.scenes.map((s) => s.narration.trim()).filter(Boolean);
  // ElevenLabs reads the whole script in one go: line by line its voice drifts between scenes.
  const joined =
    project.voice.provider === "elevenlabs" && lines.length > 1
      ? await synthesizeElevenLabsJoined(lines, project.voice, ttsKeyFor(project.voice, settings) || missingKey())
      : null;
  const scenes = [];
  for (const scene of project.scenes) {
    await deleteProjectFile(project.id, scene.audioFile);
    const text = scene.narration.trim();
    if (!text) {
      scenes.push({ ...scene, audioFile: undefined, audioDurationSec: undefined });
      continue;
    }
    const raw = joined ? joined.shift()! : await synthesize(text, project.voice, settings);
    // TTS pads every line with silence; cut it so subtitles follow each other without dead air.
    const buffer = await trimSpeechSilence(raw, detectAudioExt(raw), await audioDurationSec(raw));
    const audioFile = await saveAudioFile(project.id, buffer, scene.id);
    scenes.push({ ...scene, audioFile, audioDurationSec: await audioDurationSec(buffer) });
  }
  return { ...project, scenes };
}

export async function clearNarration(project: Project): Promise<Project> {
  for (const scene of project.scenes) await deleteProjectFile(project.id, scene.audioFile);
  return {
    ...project,
    scenes: project.scenes.map((s) => ({ ...s, audioFile: undefined, audioDurationSec: undefined })),
  };
}
