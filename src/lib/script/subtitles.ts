/**
 * Spoken-style subtitles (benchmark reels): the narration is shown a few words at a
 * time ("사우나를 / 내 방처럼 쓸 수 있는 / 숙소가 있어요"), each chunk ~0.9s, synced to speech.
 */
const MAX_CHUNK_CHARS = 9;
const MIN_CHUNK_CHARS = 4;
/** Word endings (particles, connective endings) after which Korean subtitles naturally break. */
const BREAK_AFTER = /[를을는은가이도에서고데면게며니까서]$/;
const PUNCTUATION_END = /[,.!?~]$/;
/** A chunk's screen time grows with its length plus a fixed beat for the pause between chunks. */
const CHUNK_PAUSE_WEIGHT = 1.5;

/** Benchmark reels speak ~115 visible characters in 16.5s. */
const SPEECH_CHARS_PER_SEC = 7;

const visibleLength = (text: string) => text.replace(/\s/g, "").length;

/** Screen time a narration line needs at the benchmark's speaking pace (scene limits: 1.5~10s). */
export function speechSeconds(text: string): number {
  return Math.min(10, Math.max(1.5, Math.round((visibleLength(text) / SPEECH_CHARS_PER_SEC) * 10) / 10));
}

/** Words that lean on the next word: adverbs and determiners ("딱 좋은", "정말 넓은", "이번 겨울"). */
const LEANS_FORWARD = /^(딱|정말|진짜|완전|너무|엄청|워낙|푹|싹|꼭|다|더|덜|제일|가장|바로|그냥|좀|잘|안|못|아주|무려|이번|이번엔|그|이|저|한|두|세|네|매일|모든|온|새|첫)$/;
/** Bound nouns that must stay with the word before ("먹을 수", "좋은 거", "쉴 데"). */
const BOUND_NOUN = /^(수|거|것|게|데|줄|적|때|곳|분|만큼|정도|뿐|채|김|중|듯)/;
/** A word that ends like a noun with no particle or ending usually belongs to the next one ("가족 여행", "노천탕 객실"). */
const BARE_NOUN = /[가-힣]$/;
const ENDS_PHRASE = /([를을는은가이도에서고데면게며니까서요죠다랑와과로의]|[,.!?~])$/;

/**
 * Splits a narration line into on-screen phrases (메이 rule: 2~3 words, about 4~9 letters, one line, never a lone
 * 3-letter word). Chooses the break points with the lowest cost: never split "먹을 / 수", "딱 / 좋은", "가족 / 여행";
 * prefer breaks after particles, connective endings and punctuation (메이 12/10 「자막 끊어짐이 이상한데」).
 */
export function subtitleChunks(text: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const n = words.length;
  if (n === 0) return [];
  const len = (i: number, j: number) => visibleLength(words.slice(i, j).join(""));
  // Cost of ending a phrase after word i (break between words[i] and words[i + 1]).
  const breakCost = (i: number) => {
    if (i === n - 1) return 0;
    const w = words[i];
    const next = words[i + 1];
    if (BOUND_NOUN.test(next) && /[을를ㄹ은는던]$/.test(w.replace(/[,.!?~]+$/, "")) && !PUNCTUATION_END.test(w)) return 40;
    if (LEANS_FORWARD.test(w)) return 30;
    if (PUNCTUATION_END.test(w)) return -6;
    if (ENDS_PHRASE.test(w)) return BREAK_AFTER.test(w) ? -3 : 0;
    if (BARE_NOUN.test(w)) return 14;
    return 4;
  };
  const chunkCost = (i: number, j: number) => {
    const l = len(i, j);
    let c = 0;
    if (l > maxChars) c += (l - maxChars) * (l > maxChars + 2 ? 20 : 6);
    if (l < MIN_CHUNK_CHARS) c += (MIN_CHUNK_CHARS - l) * 8;
    if (j - i === 1 && l <= 3) c += 12;
    if (j - i > 3) c += (j - i - 3) * 6;
    return c + 2; // a small cost per phrase keeps them from getting too short
  };
  const best = new Array<number>(n + 1).fill(Infinity);
  const prev = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    for (let i = Math.max(0, j - 5); i < j; i++) {
      const cost = best[i] + chunkCost(i, j) + breakCost(j - 1);
      if (cost < best[j]) {
        best[j] = cost;
        prev[j] = i;
      }
    }
  }
  const chunks: string[] = [];
  for (let j = n; j > 0; j = prev[j]) chunks.unshift(words.slice(prev[j], j).join(" "));
  return chunks;
}

export type TimedChunk = { text: string; from: number; durationInFrames: number };

/** Subtitles show this much before the word is heard (our previews: 0.11s). */
const SUBTITLE_LEAD_SEC = 0.11;

/**
 * Times each phrase on screen. With the voice's word timings, a phrase appears 0.11s before its first word is
 * spoken (same as our previews); without them, phrases share the scene in proportion to their length.
 */
/**
 * 자막 나누기·합치기 (메이 2026-12-11): the user's own split, as words per subtitle ([3, 2, 4]). Used only while it still fits
 * the sentence (same word count); after the sentence is edited it falls back to the automatic split.
 */
export function chunksWithSplits(text: string, maxChars = MAX_CHUNK_CHARS, splits?: number[]): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (splits?.length && splits.every((n) => n >= 1) && splits.reduce((a, b) => a + b, 0) === words.length) {
    let at = 0;
    return splits.map((n) => {
      const chunk = words.slice(at, at + n).join(" ");
      at += n;
      return chunk;
    });
  }
  return subtitleChunks(text, maxChars);
}

/** Words per subtitle of what is shown now (the starting point for a manual split or merge). */
export function splitsOf(chunks: string[]): number[] {
  return chunks.map((c) => c.split(" ").filter(Boolean).length);
}

export function timeChunks(text: string, durationInFrames: number, maxChars = MAX_CHUNK_CHARS, wordStarts?: number[], fps = 30, splits?: number[]): TimedChunk[] {
  const chunks = chunksWithSplits(text, maxChars, splits);
  if (chunks.length === 0 || durationInFrames <= 0) return [];
  const wordCount = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).length;
  if (wordStarts && wordStarts.length === wordCount) {
    let w = 0;
    const froms = chunks.map((chunk, i) => {
      const at = i === 0 ? 0 : Math.max(0, Math.round((wordStarts[w] - SUBTITLE_LEAD_SEC) * fps));
      w += chunk.split(" ").length;
      return Math.min(at, durationInFrames - 1);
    });
    return chunks.map((chunk, i) => {
      const to = i === chunks.length - 1 ? durationInFrames : Math.max(froms[i] + 1, froms[i + 1]);
      return { text: chunk, from: froms[i], durationInFrames: Math.max(1, to - froms[i]) };
    });
  }
  const weights = chunks.map((c) => visibleLength(c) + CHUNK_PAUSE_WEIGHT);
  const total = weights.reduce((a, b) => a + b, 0);
  let elapsed = 0;
  return chunks.map((chunk, i) => {
    const from = Math.round((elapsed / total) * durationInFrames);
    elapsed += weights[i];
    const to = i === chunks.length - 1 ? durationInFrames : Math.round((elapsed / total) * durationInFrames);
    return { text: chunk, from, durationInFrames: Math.max(1, to - from) };
  });
}

/** Breaks a sentence into lines of about `maxChars` at word boundaries (carousel text, 2~3 lines). */
export function wrapLines(text: string, maxChars = 13): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > maxChars) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  // A lone short word on the last line ("좋아요.") reads as a mistake; pull it up.
  if (lines.length > 1 && visibleLength(lines[lines.length - 1]) <= MIN_CHUNK_CHARS) {
    const last = lines.pop();
    lines[lines.length - 1] += ` ${last}`;
  }
  return lines.join("\n");
}
