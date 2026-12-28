import { parseBuffer } from "music-metadata";
import { ELEVENLABS_DEFAULT_VOICE, FISHAUDIO_VOICES, GEMINI_VOICES, TYPECAST_VOICES, type Project, type Settings, type Voice } from "../types";
import { cutAudio, detectSilences, joinRanges, trimSpeechSilence } from "@/lib/server/audio-trim"; // 웹사이트판은 브라우저 소리 도구로 바꿔 낌
import { deleteProjectFile, detectAudioExt, saveAudioFile } from "./assets";

async function fetchAudio(url: string, init: RequestInit): Promise<Buffer> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(ttsFailMessage(res.status, (await res.text()).slice(0, 300), url));
  return Buffer.from(await res.arrayBuffer());
}

/**
 * 메이 12/13 수강생 「샘플을 만들지 못했어요」 (키는 연결됨): the real reason was hidden. Plain Korean per cause.
 */
export function ttsFailMessage(status: number, detail: string, url = ""): string {
  const eleven = url.includes("elevenlabs");
  if (eleven && /unusual_activity|free tier usage disabled/i.test(detail))
    return "일레븐랩스가 무료 계정 사용을 막았어요(무료 계정에서 자주 생겨요). 일레븐랩스 유료 요금제(Starter 이상)로 바꾸거나 다른 목소리(Gemini 등)를 골라 주세요.";
  if (eleven && /missing_permissions/i.test(detail))
    return "일레븐랩스 키에 「음성 만들기(Text to Speech)」 권한이 꺼져 있어요. 일레븐랩스 → API Keys에서 그 권한을 켠 키를 새로 만들어 넣어 주세요.";
  if (eleven && /voice_not_found|voice_does_not_exist|does not exist|not found/i.test(detail))
    return "이 목소리는 지금 키의 일레븐랩스 계정에 없어요(다른 사람이 추가한 목소리예요). Rachel 같은 기본 목소리를 고르거나, 내 계정 목소리 ID를 넣어 주세요.";
  if (eleven && /paid_plan_required|library|free users cannot use/i.test(detail))
    return "일레븐랩스 무료 계정은 이 목소리(목소리 라이브러리)를 API로 쓸 수 없어요. 기본 목소리(Rachel 등)를 고르거나 유료 요금제로 바꿔 주세요.";
  if (/quota_exceeded|insufficient|credits|payment_required/i.test(detail) || status === 402)
    return "음성 크레딧이 다 떨어졌어요. 그 음성 서비스 사이트에서 크레딧을 충전하거나 다른 목소리를 골라 주세요.";
  if (status === 401 || status === 403 || /invalid_api_key|api key/i.test(detail))
    return "음성 API 키가 맞지 않아요. 설정에서 키를 다시 복사해 넣어 주세요(앞뒤 빈칸 없이).";
  if (status === 429) return "음성을 단시간 너무 많이 만들었어요. 1분쯤 기다렸다가 다시 눌러 주세요.";
  if (status >= 500) return "음성 서비스 서버에 지금 문제가 있어요. 우리 쪽이나 키 문제는 아니에요. 1~2분 뒤 다시 눌러 주세요.";
  return `음성을 만들지 못했어요 (${status}): ${detail}`;
}

export function ttsKeyFor(voice: Voice, settings: Settings): string {
  if (voice.provider === "openai") return settings.openaiKey;
  if (voice.provider === "elevenlabs") return settings.elevenlabsKey;
  if (voice.provider === "typecast") return settings.typecastKey;
  if (voice.provider === "fishaudio") return settings.fishaudioKey;
  if (voice.provider === "gemini") return settings.geminiKey;
  return "";
}

/** The lines around this one. ElevenLabs reads each line with its neighbours in mind, so the voice stays the same. */
export type SpeechContext = { previous?: string; next?: string };

export async function synthesize(text: string, voice: Voice, settings: Settings, context: SpeechContext = {}): Promise<Buffer> {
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
    const tuned = ELEVEN_TUNED[voice.voiceId] ? elevenRequest(voice, text) : null;
    const read = await fetchAudio(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      // One line only (e.g. 「목소리 다시 만들기」 for a scene): same model as the full take; v3 takes no previous/next text.
      body: JSON.stringify(tuned ? { ...tuned.body, seed: 1234 } : { text, model_id: elevenModel(voice), seed: 1234, voice_settings: { stability: 0.5 } }),
    });
    // 원래 목소리 빠르기에 맞추고 1.2를 넘는 만큼은 받은 뒤 맞춤 (높이는 그대로)
    return tuned && Math.abs(tuned.tempo - 1) > 0.01 ? joinRanges(read, [{ start: 0, end: await audioDurationSec(read) }], tuned.tempo) : read;
  }
  if (voice.provider === "fishaudio") {
    // Free developer tier model (s3-pro-free), as on the live site. 12/25 수강생: 무료 모델이 prosody.speed를 막음(400)
    // → 기본 속도로 읽게 하고 속도는 받은 뒤 ffmpeg atempo로 맞춘다 (volume만 보내면 통과).
    const read = await fetchAudio("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", model: "s3-pro-free" },
      body: JSON.stringify({
        text,
        reference_id: voice.voiceId || FISHAUDIO_VOICES[0].id,
        format: "mp3",
        mp3_bitrate: 128,
        latency: "normal",
        normalize: true,
        prosody: { volume: 0 },
      }),
    });
    const speed = voice.speed || 1;
    return Math.abs(speed - 1) > 0.01 ? joinRanges(read, [{ start: 0, end: await audioDurationSec(read) }], speed) : read;
  }
  if (voice.provider === "typecast") {
    return fetchAudio("https://api.typecast.ai/v1/text-to-speech", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_id: voice.voiceId || TYPECAST_VOICES[0].id,
        text,
        model: "ssfm-v31", // 최신 모델 (메이 12/28)
        language: "kor",
        // 감정: 앞뒤 문장을 보고 알아서 (smart, ssfm-v30·v31) — 문장마다 따로 녹음해서 억양이 끊겨 어색했다 (메이 12/28 「너무 어색한데」).
        // 예전: 「기쁨 최대」는 이상하게 들려서 보통(normal) 고정이었다. 되돌리려면 MAYSTUDIO_TYPECAST_EMOTION=normal
        prompt:
          process.env.MAYSTUDIO_TYPECAST_EMOTION === "normal"
            ? { emotion_type: "preset", emotion_preset: "normal", emotion_intensity: 1 }
            : { emotion_type: "smart", previous_text: (context.previous ?? "").slice(-2000), next_text: (context.next ?? "").slice(0, 2000) },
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

/** 무음 삭제: pauses inside a sentence longer than this are shortened to KEEP_PAUSE_SEC; sentence edges snap to real silence. */
const MAX_PAUSE_SEC = 0.25;
const KEEP_PAUSE_SEC = 0.12;

/**
 * 메이 12/28 「1228_4는 4번과 같은 설정으로」: 목소리마다 따로 맞춘 일레븐랩스 읽기 설정.
 * 여기 있는 목소리는 v3 대신 이 모델·설정으로 읽고, 속도도 일레븐랩스에서 바로 낸다(최대 1.2, 넘는 만큼만 나중에 맞춤).
 */
// base = 속도 1일 때 원래 목소리 주인의 빠르기 (메이 12/28 「속도는 원래 목소리 기준으로 높이거나 낮춰야」).
// 1228_4: 원본 영상에서 그 문장은 13.7초(받아쓰기 시간), 일레븐랩스 1.2로 읽으면 14.4초 → 원본 빠르기 = 1.2 × 14.4/13.7 ≈ 1.26 → 메이 12/28 「1.25로」→「너무 빠르다 1.15로」
const ELEVEN_TUNED: Record<string, { model: string; settings: Record<string, number | boolean>; base: number }> = {
  // 1228_4 (채투홈 클론2): 멀티링구얼 v2 · 닮음 1.0 · 안정 0.3 — 청음 4번
  q7rIzpzcDlyXDdaPK1mo: { model: "eleven_multilingual_v2", settings: { stability: 0.3, similarity_boost: 1, style: 0, use_speaker_boost: true }, base: 1.15 },
};

/** 고른 일레븐랩스 모델 (v3 기본, v4 선택) */
function elevenModel(voice: Pick<Project["voice"], "model">): string {
  return voice.model === "eleven_v4" ? "eleven_v4" : (process.env.MAYSTUDIO_ELEVENLABS_MODEL ?? "eleven_v3");
}

/** 일레븐랩스 요청 본문 + 받은 뒤 더 맞출 속도(tempo). */
function elevenRequest(voice: Project["voice"], text: string): { body: Record<string, unknown>; tempo: number } {
  const speed = voice.speed || 1;
  const tuned = ELEVEN_TUNED[voice.voiceId];
  if (!tuned) return { body: { text, model_id: elevenModel(voice) }, tempo: speed };
  const target = speed * tuned.base;
  const native = Math.min(1.2, Math.max(0.7, target));
  return { body: { text, model_id: tuned.model, voice_settings: { ...tuned.settings, speed: native } }, tempo: target / native };
}

type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };

/**
 * ElevenLabs: the whole script in ONE take (eleven_v3, the model our own reels use), then cut at the sentence
 * boundaries — reading line by line made every line sound different (메이 12/10 「한 줄씩 끊어 읽으면 연결했을 때 다 달라서
 * 이상해」). The character timings also give each word's start, so subtitles follow the voice.
 */
async function narrateElevenLabsOneTake(project: Project, settings: Settings): Promise<Project> {
  const lines = project.scenes.map((s) => s.narration.trim());
  const parts: Array<{ index: number; from: number; to: number }> = [];
  let full = "";
  lines.forEach((line, index) => {
    if (!line) return;
    if (full) full += " ";
    parts.push({ index, from: full.length, to: full.length + line.length });
    full += line;
  });
  const id = encodeURIComponent(project.voice.voiceId || ELEVENLABS_DEFAULT_VOICE);
  const eleven = elevenRequest(project.voice, full);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": settings.elevenlabsKey, "Content-Type": "application/json" },
    body: JSON.stringify(eleven.body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`음성 생성 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { audio_base64: string; alignment?: Alignment; normalized_alignment?: Alignment };
  const take = Buffer.from(data.audio_base64, "base64");
  const total = await audioDurationSec(take);
  const al = data.alignment;
  if (!al || al.characters.join("").length !== full.length) {
    throw new Error("음성 시간 정보가 대본과 맞지 않아요. 다시 눌러 주세요.");
  }
  const starts = al.character_start_times_seconds;
  const ends = al.character_end_times_seconds;
  const tempo = eleven.tempo;
  // Character timings are approximate (a syllable's tail often rings past its "end"), so every cut is moved onto
  // real silence found in the audio; without silence nearby, generous margins keep the word whole.
  const silences = await detectSilences(take, total);
  const snapEnd = (t: number) => {
    const s = silences.find((x) => x.start >= t - 0.05 && x.start <= t + 0.35);
    return s ? Math.min(s.end, s.start + 0.04) : t + 0.12;
  };
  const snapStart = (t: number) => {
    const s = [...silences].reverse().find((x) => x.end <= t + 0.05 && x.end >= t - 0.35);
    return s ? Math.max(s.start, s.end - 0.04) : Math.max(0, t - 0.08);
  };
  const scenes = project.scenes.map((s) => ({ ...s, audioFile: undefined as string | undefined, audioDurationSec: undefined as number | undefined, wordStarts: undefined as number[] | undefined }));
  // Only letters carry real timings: punctuation and spaces are often stamped at the NEXT word, so a sentence cut at
  // its "." swallowed the next sentence's first syllable (메이 12/10 「실내실내」).
  const isSpoken = (c: number) => /[가-힣A-Za-z0-9]/.test(full[c] ?? "");
  const firstSpoken = (from: number, to: number) => { for (let c = from; c < to; c++) if (isSpoken(c)) return c; return from; };
  const lastSpoken = (from: number, to: number) => { for (let c = to - 1; c >= from; c--) if (isSpoken(c)) return c; return to - 1; };
  for (const [k, part] of parts.entries()) {
    // 무음 삭제 (메이 12/10): drop the silence before and after the sentence, and shorten every pause inside it
    // longer than MAX_PAUSE to KEEP_PAUSE. Word timings are moved by what was removed before them.
    const first = firstSpoken(part.from, part.to);
    const last = lastSpoken(part.from, part.to);
    // Hard limits: never reach into the previous or next sentence's sound.
    const floor = k > 0 ? ends[lastSpoken(parts[k - 1].from, parts[k - 1].to)] + 0.01 : 0;
    const ceil = k < parts.length - 1 ? starts[firstSpoken(parts[k + 1].from, parts[k + 1].to)] - 0.01 : total;
    const ranges: Array<{ start: number; end: number }> = [];
    let rangeStart = Math.min(starts[first], Math.max(floor, snapStart(starts[first])));
    let prevSpoken = first;
    for (let c = first + 1; c <= last; c++) {
      if (!isSpoken(c)) continue;
      const gap = starts[c] - ends[prevSpoken];
      if (gap > MAX_PAUSE_SEC) {
        const end = Math.min(starts[c] - 0.04, Math.max(snapEnd(ends[prevSpoken]), ends[prevSpoken] + KEEP_PAUSE_SEC / 2));
        const next = Math.max(end, Math.min(snapStart(starts[c]), starts[c] - KEEP_PAUSE_SEC / 2));
        if (next - end >= 0.08) {
          ranges.push({ start: rangeStart, end });
          rangeStart = next;
        }
      }
      prevSpoken = c;
    }
    ranges.push({ start: rangeStart, end: Math.max(ends[last], Math.min(ceil, snapEnd(ends[last]))) });
    const shift = (t: number) => {
      let removed = ranges[0].start;
      for (let r = 1; r < ranges.length && ranges[r].start <= t; r++) removed += ranges[r].start - ranges[r - 1].end;
      return Math.max(0, (t - removed) / tempo);
    };
    const clip = await joinRanges(take, ranges, tempo);
    const scene = scenes[part.index];
    await deleteProjectFile(project.id, project.scenes[part.index].audioFile);
    const wordStarts: number[] = [];
    for (let c = part.from; c < part.to; c++) {
      if (c === part.from || (full[c - 1] === " " && full[c] !== " ")) wordStarts.push(shift(starts[c]));
    }
    Object.assign(scene, { audioFile: await saveAudioFile(project.id, clip, scene.id), audioDurationSec: await audioDurationSec(clip), wordStarts });
  }
  return { ...project, scenes };
}

/**
 * 컷 미세 조정 (메이 12/14): ElevenLabs' letter timings are ±0.1 s off, so a cut placed between them landed 0.15 s early on
 * one sentence and right on the first syllable on another. Each split is moved onto the REAL silence found in the voice:
 * the cut goes `lead` seconds before the next sentence actually starts (a picture change just before the words is what
 * editors do), and that sentence's word timings are moved by how far its real start was from the estimate.
 */
export function snapSentenceCuts(
  silences: Array<{ start: number; end: number }>,
  gaps: Array<{ prevEnd: number; onset: number }>,
  lead = 0.08,
): Array<{ cut: number; shift: number }> {
  return gaps.map(({ prevEnd, onset }) => {
    // The pause between two sentences is the longest quiet near the estimate; a short gap inside the next sentence's
    // first words ("이번 | 초겨울") must not win just because it sits closer to a late estimate.
    const near = silences
      .filter((x) => x.end >= prevEnd - 0.15 && x.start <= onset + 0.2 && x.end <= onset + 0.35)
      .sort((a, b) => b.end - b.start - (a.end - a.start) || Math.abs(a.end - onset) - Math.abs(b.end - onset))[0];
    if (!near) return { cut: (prevEnd + onset) / 2, shift: 0 };
    return { cut: Math.max(near.start + 0.02, near.end - lead), shift: Math.max(-0.2, Math.min(0.2, near.end - onset)) };
  });
}

/** 긴 쉼만 줄이기: a pause longer than this (between or inside sentences) is shortened to JOIN_KEEP_PAUSE_SEC. */
const JOIN_LONG_PAUSE_SEC = 0.4;
const JOIN_KEEP_PAUSE_SEC = 0.25;
/** 피시오디오: 실제 무음이 이보다 길면 FISH_KEEP_PAUSE_SEC만 남긴다 (문장 사이·문장 안 모두). */
const FISH_LONG_PAUSE_SEC = 0.2;
const FISH_KEEP_PAUSE_SEC = 0.12;

/**
 * 메이 12/13 「자르지 말고 끝까지 넣고 영상 컷만 조절」 + 「긴 쉼만 줄이기」: ONE eleven_v3 take of the whole script, only pauses
 * longer than 0.4 s shortened to 0.25 s, everything else exactly as read. The continuous voice is then split only in the
 * MIDDLE of the silence between sentences, so the scenes' clips played back to back are the same sound as the unsplit take
 * (no syllable can slip across, no click). Scenes get `voiceJoin`, which makes the video use each clip's exact length (and
 * covers transition overlaps) so the voice never jumps or overlaps.
 */
type TimedTake = { take: Buffer; starts: number[]; ends: number[]; tempo: number };

async function elevenTakeWithTimings(full: string, project: Project, settings: Settings): Promise<TimedTake> {
  const id = encodeURIComponent(project.voice.voiceId || ELEVENLABS_DEFAULT_VOICE);
  const eleven = elevenRequest(project.voice, full);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": settings.elevenlabsKey, "Content-Type": "application/json" },
    body: JSON.stringify(eleven.body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`음성 생성 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { audio_base64: string; alignment?: Alignment };
  const al = data.alignment;
  if (!al || al.characters.join("").length !== full.length) throw new Error("음성 시간 정보가 대본과 맞지 않아요. 다시 눌러 주세요.");
  // ElevenLabs reads at normal pace; the speed setting is applied afterwards (pitch kept).
  return { take: Buffer.from(data.audio_base64, "base64"), starts: al.character_start_times_seconds, ends: al.character_end_times_seconds, tempo: eleven.tempo };
}

const SPOKEN_CHAR = /[가-힣A-Za-z0-9]/;

/**
 * Maps word-piece timings onto every character of `full`. The pieces are matched to the script's letters by a small
 * edit-distance alignment, so a piece the voice normalised differently (numbers, symbols) only blurs its own letters;
 * letters with no match take the time between their matched neighbours.
 */
export function charTimesFromSegments(full: string, segments: Array<{ text: string; start: number; end: number }>): { starts: number[]; ends: number[] } | null {
  const a: number[] = [];
  for (let c = 0; c < full.length; c++) if (SPOKEN_CHAR.test(full[c])) a.push(c);
  const b: Array<{ ch: string; start: number; end: number }> = [];
  for (const seg of segments) {
    const letters = [...seg.text].filter((ch) => SPOKEN_CHAR.test(ch));
    letters.forEach((ch, i) => {
      const step = (seg.end - seg.start) / letters.length;
      b.push({ ch, start: seg.start + step * i, end: seg.start + step * (i + 1) });
    });
  }
  if (!a.length || !b.length) return null;
  const n = a.length;
  const m = b.length;
  const cost: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      cost[i][j] = Math.min(cost[i - 1][j - 1] + (full[a[i - 1]] === b[j - 1].ch ? 0 : 1), cost[i - 1][j] + 1, cost[i][j - 1] + 1);
  // Too different (another text was read): give up so the caller records line by line instead.
  if (cost[n][m] > Math.max(4, n * 0.25)) return null;
  const hit = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (cost[i][j] === cost[i - 1][j - 1] + (full[a[i - 1]] === b[j - 1].ch ? 0 : 1)) {
      hit[i - 1] = j - 1;
      i--;
      j--;
    } else if (cost[i][j] === cost[i - 1][j] + 1) i--;
    else j--;
  }
  const starts = new Array<number>(full.length).fill(0);
  const ends = new Array<number>(full.length).fill(0);
  for (let i = 0; i < n; i++) {
    if (hit[i] >= 0) {
      starts[a[i]] = b[hit[i]].start;
      ends[a[i]] = b[hit[i]].end;
      continue;
    }
    let p = i - 1;
    while (p >= 0 && hit[p] < 0) p--;
    let q = i + 1;
    while (q < n && hit[q] < 0) q++;
    const from = p >= 0 ? b[hit[p]].end : 0;
    const to = q < n ? b[hit[q]].start : b[m - 1].end;
    const k = (i - p) / (q - p);
    starts[a[i]] = from + (to - from) * k * 0.999;
    ends[a[i]] = Math.max(starts[a[i]], from + (to - from) * Math.min(1, (i - p + 1) / (q - p)));
  }
  // Spaces and punctuation sit at the end of the letter before them (they are never used to cut).
  let lastEnd = 0;
  for (let c = 0; c < full.length; c++) {
    if (SPOKEN_CHAR.test(full[c])) lastEnd = ends[c];
    else starts[c] = ends[c] = lastEnd;
  }
  return { starts, ends };
}

/** 메이 12/15 「피시오디오도 일레븐랩스처럼 한 번에」: the whole script in one take with word timings (stream/with-timestamp). */
async function fishTakeWithTimings(full: string, project: Project, settings: Settings): Promise<TimedTake> {
  const res = await fetch("https://api.fish.audio/v1/tts/stream/with-timestamp", {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.fishaudioKey}`, "Content-Type": "application/json", model: "s3-pro-free" },
    body: JSON.stringify({
      text: full,
      reference_id: project.voice.voiceId || FISHAUDIO_VOICES[0].id,
      format: "mp3",
      mp3_bitrate: 128,
      latency: "normal",
      normalize: true,
      prosody: { volume: 0 },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`음성 생성 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const chunks: Buffer[] = [];
  const byChunk = new Map<number, { offset: number; segments: Array<{ text: string; start: number; end: number }> }>();
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data:")) continue;
    let d: { audio_base64?: string; alignment?: { segments?: Array<{ text: string; start: number; end: number }> } | null; chunk_seq?: number; chunk_audio_offset_sec?: number };
    try {
      d = JSON.parse(line.slice(5));
    } catch {
      continue;
    }
    if (d.audio_base64) chunks.push(Buffer.from(d.audio_base64, "base64"));
    if (d.alignment?.segments) byChunk.set(d.chunk_seq ?? 0, { offset: d.chunk_audio_offset_sec ?? 0, segments: d.alignment.segments });
  }
  const segments = [...byChunk.entries()]
    .sort((x, y) => x[0] - y[0])
    .flatMap(([, c]) => c.segments.map((s) => ({ text: s.text, start: s.start + c.offset, end: s.end + c.offset })));
  const times = chunks.length ? charTimesFromSegments(full, segments) : null;
  if (!times) throw new Error("음성 시간 정보가 대본과 맞지 않아요.");
  // 무료 모델은 속도 지정이 안 돼서(12/25) 기본 속도로 읽힌다 → 자를 때 다른 공급자처럼 atempo로 맞춘다.
  return { take: Buffer.concat(chunks), ...times, tempo: project.voice.speed || 1 };
}

async function narrateElevenLabsJoined(project: Project, settings: Settings): Promise<Project> {
  const lines = project.scenes.map((s) => s.narration.trim());
  const parts: Array<{ index: number; from: number; to: number }> = [];
  let full = "";
  lines.forEach((line, index) => {
    if (!line) return;
    if (full) full += " ";
    parts.push({ index, from: full.length, to: full.length + line.length });
    full += line;
  });
  if (!parts.length) return project;
  const { take, starts, ends, tempo } =
    project.voice.provider === "fishaudio" ? await fishTakeWithTimings(full, project, settings) : await elevenTakeWithTimings(full, project, settings);
  const total = await audioDurationSec(take);
  const fish = project.voice.provider === "fishaudio";
  const silences = await detectSilences(take, total);
  const snapEnd = (t: number) => {
    const x = silences.find((q) => q.start >= t - 0.05 && q.start <= t + 0.35);
    return x ? Math.min(x.end, x.start + 0.04) : t + 0.12;
  };
  const snapStart = (t: number) => {
    const x = [...silences].reverse().find((q) => q.end <= t + 0.05 && q.end >= t - 0.35);
    return x ? Math.max(x.start, x.end - 0.04) : Math.max(0, t - 0.08);
  };
  const isSpoken = (c: number) => /[가-힣A-Za-z0-9]/.test(full[c] ?? "");
  const spoken: number[] = [];
  for (let c = 0; c < full.length; c++) if (isSpoken(c)) spoken.push(c);
  if (!spoken.length) throw new Error("읽을 글자가 없어요.");

  // Keep everything but the long pauses (each shortened to JOIN_KEEP_PAUSE_SEC, split evenly around the silence).
  const ranges: Array<{ start: number; end: number }> = [];
  let rangeStart = Math.min(starts[spoken[0]], snapStart(starts[spoken[0]]));
  for (let k = 1; k < spoken.length; k++) {
    const prev = spoken[k - 1];
    const c = spoken[k];
    const gap = starts[c] - ends[prev];
    if (fish) {
      // 메이 12/15 「쉼을 조금 더 잘라내야겠는데 (몸만 담가도 앞)」: 피시오디오 단어 시간은 쉼까지 단어에 붙여 줘서
      // 글자 간격으로는 쉼이 안 보인다 → 실제 무음을 찾아 FISH_LONG_PAUSE_SEC 넘으면 FISH_KEEP_PAUSE_SEC만 남긴다.
      const quiet = silences
        .filter((q) => q.end > ends[prev] - 0.5 && q.start < starts[c] + 0.15 && q.end - q.start > FISH_LONG_PAUSE_SEC)
        .sort((x, y) => y.end - y.start - (x.end - x.start))[0];
      if (!quiet) continue;
      const end = quiet.start + FISH_KEEP_PAUSE_SEC / 2;
      const next = quiet.end - FISH_KEEP_PAUSE_SEC / 2;
      if (next - end >= 0.05 && end > rangeStart) {
        ranges.push({ start: rangeStart, end });
        rangeStart = next;
      }
      continue;
    }
    if (gap <= JOIN_LONG_PAUSE_SEC) continue;
    const end = Math.min(starts[c] - JOIN_KEEP_PAUSE_SEC / 2, Math.max(snapEnd(ends[prev]), ends[prev] + JOIN_KEEP_PAUSE_SEC / 2));
    const next = Math.max(end, Math.min(snapStart(starts[c]), starts[c] - JOIN_KEEP_PAUSE_SEC / 2));
    if (next - end >= 0.08) {
      ranges.push({ start: rangeStart, end });
      rangeStart = next;
    }
  }
  const last = spoken[spoken.length - 1];
  ranges.push({ start: rangeStart, end: Math.min(total, Math.max(ends[last], snapEnd(ends[last])) + 0.1) });
  const shift = (t: number) => {
    let removed = ranges[0].start;
    for (let r = 1; r < ranges.length && ranges[r].start <= t; r++) removed += ranges[r].start - ranges[r - 1].end;
    return Math.max(0, (t - removed) / tempo);
  };
  const voice = await joinRanges(take, ranges, tempo);
  const voiceSec = await audioDurationSec(voice);

  // Split points: the middle of the (already shortened) silence between one sentence's last sound and the next one's first.
  const firstOf = (p: { from: number; to: number }) => spoken.find((c) => c >= p.from && c < p.to) ?? p.from;
  const lastOf = (p: { from: number; to: number }) => [...spoken].reverse().find((c) => c >= p.from && c < p.to) ?? p.to - 1;
  const gaps = parts.slice(1).map((p, i) => ({ prevEnd: shift(ends[lastOf(parts[i])]), onset: shift(starts[firstOf(p)]) }));
  const snapped = snapSentenceCuts(await detectSilences(voice, voiceSec, -38, 0.04), gaps);
  const cuts = [0, ...snapped.map((x) => x.cut), voiceSec];
  const wordShift = [0, ...snapped.map((x) => x.shift)];

  const scenes = project.scenes.map((s) => ({ ...s, audioFile: undefined as string | undefined, audioDurationSec: undefined as number | undefined, wordStarts: undefined as number[] | undefined, voiceJoin: undefined as boolean | undefined }));
  for (const [k, part] of parts.entries()) {
    const clip = await cutAudio(voice, cuts[k], cuts[k + 1], 1);
    const wordStarts: number[] = [];
    for (let c = part.from; c < part.to; c++) {
      if (c === part.from || (full[c - 1] === " " && full[c] !== " ")) wordStarts.push(Math.max(0, shift(starts[c]) + wordShift[k] - cuts[k]));
    }
    await deleteProjectFile(project.id, project.scenes[part.index].audioFile);
    Object.assign(scenes[part.index], {
      audioFile: await saveAudioFile(project.id, clip, scenes[part.index].id),
      audioDurationSec: Math.round((cuts[k + 1] - cuts[k]) * 1000) / 1000,
      wordStarts,
      voiceJoin: true,
    });
  }
  return { ...project, scenes };
}

/** Generates one narration clip per scene and returns the updated project. */
export async function generateNarration(project: Project, settings: Settings): Promise<Project> {
  if (project.voice.provider === "elevenlabs" && settings.elevenlabsKey) {
    for (const scene of project.scenes) if (!scene.narration.trim()) await deleteProjectFile(project.id, scene.audioFile);
    // 메이 12/13: 기본은 한 번 녹음 + 긴 쉼만 줄이기 + 쉼 한가운데서만 나누기. 예전 방식은 env 로만.
    if (process.env.MAYSTUDIO_ELEVENLABS_ONE_TAKE === "1") return narrateElevenLabsOneTake(project, settings);
    if (process.env.MAYSTUDIO_ELEVENLABS_PER_LINE !== "1") return narrateElevenLabsJoined(project, settings);
    // 메이 12/10 「그냥 다시 원래대로 따로따로 녹음해봐」: one v3 take per sentence (cutting one long take at sentence
    // edges let a syllable of the next sentence slip in). Each line still gets silence trimming and word timings.
    let done = project;
    for (const [index, scene] of project.scenes.entries()) {
      if (!scene.narration.trim()) continue;
      const one = { ...done, scenes: done.scenes.map((s, j) => (j === index ? s : { ...s, narration: "" })) };
      const result = await narrateElevenLabsOneTake(one, settings);
      done = { ...done, scenes: done.scenes.map((s, j) => (j === index ? { ...result.scenes[index], narration: s.narration } : s)) };
    }
    return done;
  }
  if (project.voice.provider === "fishaudio" && settings.fishaudioKey && process.env.MAYSTUDIO_FISH_PER_LINE !== "1") {
    // 메이 12/15: 피시오디오도 한 번에 녹음해 쉼 한가운데서 나눈다. 안 되면(시간 정보가 대본과 다름 등) 예전처럼 문장마다.
    try {
      for (const scene of project.scenes) if (!scene.narration.trim()) await deleteProjectFile(project.id, scene.audioFile);
      return await narrateElevenLabsJoined(project, settings);
    } catch (err) {
      console.warn("피시오디오 한 번 녹음 실패, 문장마다 녹음으로", err);
    }
  }
  const scenes = [];
  const lines = project.scenes.map((s) => s.narration.trim());
  for (const [index, scene] of project.scenes.entries()) {
    await deleteProjectFile(project.id, scene.audioFile);
    const text = scene.narration.trim();
    if (!text) {
      scenes.push({ ...scene, audioFile: undefined, audioDurationSec: undefined });
      continue;
    }
    const context = { previous: lines.slice(0, index).filter(Boolean).join(" "), next: lines.slice(index + 1).filter(Boolean).join(" ") };
    const raw = await synthesize(text, project.voice, settings, context);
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
    scenes: project.scenes.map((s) => ({ ...s, audioFile: undefined, audioDurationSec: undefined, wordStarts: undefined })),
  };
}
