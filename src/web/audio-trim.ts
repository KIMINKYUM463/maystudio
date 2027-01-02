// 웹사이트판: ffmpeg 대신 브라우저(Web Audio)로 같은 소리 다듬기를 한다 (메이 12/12 「일레븐랩스 목소리 넣으니까
// 웹사이트판에서는 사용할 수 없는 기능이라고 나와」). 일레븐랩스 문장마다 앞뒤 무음 자르기·긴 쉼 줄이기·빠르기 맞추기.
// 결과는 WAV(16bit 모노) — 브라우저에는 mp3 인코더가 없고, 영상 만들기·재생은 WAV도 그대로 된다.
import { Buffer } from "buffer";

export type Silence = { start: number; end: number };

/** Silence kept at each edge so words don't start or stop abruptly. */
const KEEP_SEC = 0.05;
/** Below this level counts as silence (TTS breaths and room tone sit around -50dB). */
const NOISE_DB = -40;

export const FFMPEG = "";
export const FFMPEG_ENV = {};
export const FFMPEG_FULL = false;

export function parseSilences(): Silence[] {
  return [];
}

/** The part worth keeping: drop leading and trailing silence, keep pauses inside the sentence. */
export function speechWindow(silences: Silence[], duration: number): { start: number; end: number } | null {
  const lead = silences.find((s) => s.start <= 0.01);
  const tail = silences.find((s) => s.end >= duration - 0.01 && s.start > 0.01);
  const start = lead ? Math.max(0, lead.end - KEEP_SEC) : 0;
  const end = tail ? Math.min(duration, tail.start + KEEP_SEC) : duration;
  if (end - start < 0.3 || (start < 0.02 && end > duration - 0.02)) return null;
  return { start, end };
}

type Pcm = { data: Float32Array; rate: number };

async function decode(buffer: Uint8Array): Promise<Pcm> {
  // A real copy: Buffer.slice() shares memory, and decodeAudioData empties what it gets — the second read of the same
  // voice then failed with 「Cannot perform Construct on a detached ArrayBuffer」 (메이 12/13 수강생, 일레븐랩스).
  const copy = Uint8Array.prototype.slice.call(buffer).buffer as ArrayBuffer;
  const ctx = new OfflineAudioContext(1, 1, 44100);
  const audio = await ctx.decodeAudioData(copy);
  const data = new Float32Array(audio.length);
  // mix down to mono
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const src = audio.getChannelData(ch);
    for (let i = 0; i < src.length; i++) data[i] += src[i] / audio.numberOfChannels;
  }
  return { data, rate: audio.sampleRate };
}

function wav({ data, rate }: Pcm): Buffer {
  const out = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(out);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + data.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  return Buffer.from(new Uint8Array(out));
}

/** Like ffmpeg silencedetect: stretches quieter than noiseDb lasting at least minSec. */
function silencesOf({ data, rate }: Pcm, noiseDb: number, minSec: number): Silence[] {
  const win = Math.max(1, Math.round(rate * 0.005));
  const limit = Math.pow(10, noiseDb / 20);
  const out: Silence[] = [];
  let open: number | null = null;
  for (let i = 0; i < data.length; i += win) {
    let peak = 0;
    for (let j = i; j < Math.min(data.length, i + win); j++) peak = Math.max(peak, Math.abs(data[j]));
    const t = i / rate;
    if (peak < limit) {
      if (open === null) open = t;
    } else if (open !== null) {
      if (t - open >= minSec) out.push({ start: open, end: t });
      open = null;
    }
  }
  const total = data.length / rate;
  if (open !== null && total - open >= minSec) out.push({ start: open, end: total });
  return out;
}

/** Pitch-keeping speed change (WSOLA), like ffmpeg atempo. */
function stretch(input: Float32Array, rate: number, tempo: number): Float32Array {
  if (Math.abs(tempo - 1) <= 0.01) return input;
  const frame = Math.round(rate * 0.03);
  const hop = Math.round(frame / 2);
  const search = Math.round(rate * 0.008);
  const window = new Float32Array(frame).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame));
  const outLen = Math.ceil(input.length / tempo) + frame;
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);
  let prev = 0;
  for (let o = 0; o + frame < outLen; o += hop) {
    const ideal = Math.round(o * tempo);
    if (ideal + frame >= input.length) break;
    let best = ideal;
    if (o > 0) {
      let bestScore = -Infinity;
      const target = prev + hop; // natural continuation of the last frame
      for (let k = Math.max(0, ideal - search); k <= Math.min(input.length - frame - 1, ideal + search); k += 2) {
        let score = 0;
        for (let j = 0; j < hop; j += 4) score += input[k + j] * (input[target + j] ?? 0);
        if (score > bestScore) {
          bestScore = score;
          best = k;
        }
      }
    }
    for (let j = 0; j < frame; j++) {
      out[o + j] += input[best + j] * window[j];
      norm[o + j] += window[j];
    }
    prev = best;
  }
  const len = Math.ceil(input.length / tempo);
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) result[i] = norm[i] > 1e-3 ? out[i] / norm[i] : 0;
  return result;
}

function joinPcm(pcm: Pcm, ranges: Silence[], tempo: number): Pcm {
  const ramp = Math.round(pcm.rate * 0.012);
  const pieces = ranges.map((r) => {
    const a = Math.max(0, Math.round(r.start * pcm.rate));
    const b = Math.min(pcm.data.length, Math.max(a + 1, Math.round(r.end * pcm.rate)));
    const piece = pcm.data.slice(a, b);
    for (let i = 0; i < piece.length; i++) piece[i] *= Math.min(1, i / ramp, (piece.length - 1 - i) / ramp);
    return piece;
  });
  const joined = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    joined.set(p, at);
    at += p.length;
  }
  return { data: stretch(joined, pcm.rate, Math.min(2, Math.max(0.5, tempo))), rate: pcm.rate };
}

export async function detectSilences(buffer: Buffer, _duration: number, noiseDb = -38, minSec = 0.04): Promise<Silence[]> {
  try {
    return silencesOf(await decode(buffer), noiseDb, minSec);
  } catch {
    return [];
  }
}

export async function trimSpeechSilence(buffer: Buffer, _ext: string, duration: number): Promise<Buffer> {
  try {
    const pcm = await decode(buffer);
    const window = speechWindow(silencesOf(pcm, NOISE_DB, 0.08), duration);
    return window ? wav(joinPcm(pcm, [window], 1)) : buffer;
  } catch {
    return buffer;
  }
}

export async function cutAudio(buffer: Buffer, start: number, end: number, tempo = 1): Promise<Buffer> {
  return wav(joinPcm(await decode(buffer), [{ start, end }], tempo));
}

export async function joinRanges(buffer: Buffer, ranges: Array<{ start: number; end: number }>, tempo = 1): Promise<Buffer> {
  return wav(joinPcm(await decode(buffer), ranges, tempo));
}
