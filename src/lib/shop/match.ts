/**
 * 레퍼 원본 찾기 (키트 tools/may_src_match.py 그대로): 아주 작은 색 그림(36×64)끼리 정규 상관을 잰다.
 * 레퍼 1초마다 소스에서 가장 비슷한 곳(좌우 반전 포함)을 찾고, 레퍼 자막·워터마크 띠는 가리고 잰다.
 * 진짜 원본 88~94점 · 같은 상품 다른 영상도 70점대(가리지 않으면 80점대)까지 나와서 80↑ = 원본, 65~79 = 눈으로 확인.
 */
export const MATCH_W = 36;
export const MATCH_H = 64;
export const ORIGINAL_SCORE = 80;
export const MAYBE_SCORE = 65;

/** RGB 0~255, 길이 W*H*3 */
export type TinyFrame = Float32Array;

export function bandMask(bands: Array<[number, number]>): Float32Array {
  const m = new Float32Array(MATCH_W * MATCH_H * 3).fill(1);
  for (const [a, b] of bands) {
    for (let y = Math.floor(a * MATCH_H); y < Math.min(MATCH_H, Math.ceil(b * MATCH_H)); y++) {
      m.fill(0, y * MATCH_W * 3, (y + 1) * MATCH_W * 3);
    }
  }
  return m;
}

function flipX(f: TinyFrame): TinyFrame {
  const out = new Float32Array(f.length);
  for (let y = 0; y < MATCH_H; y++)
    for (let x = 0; x < MATCH_W; x++)
      for (let c = 0; c < 3; c++) out[(y * MATCH_W + x) * 3 + c] = f[(y * MATCH_W + (MATCH_W - 1 - x)) * 3 + c];
  return out;
}

/** 가린 칸을 뺀 평균 0 · 크기 1 로 (두 그림의 점곱 = 상관계수). */
export function normFrame(f: TinyFrame, mask: Float32Array): Float32Array {
  let k = 0;
  let sum = 0;
  for (let i = 0; i < f.length; i++) if (mask[i]) (sum += f[i]), k++;
  const mu = k ? sum / k : 0;
  const out = new Float32Array(f.length);
  let sq = 0;
  for (let i = 0; i < f.length; i++) if (mask[i]) (out[i] = f[i] - mu), (sq += out[i] * out[i]);
  const sd = Math.sqrt(sq) + 1e-6;
  for (let i = 0; i < f.length; i++) out[i] /= sd;
  return out;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** 레퍼 장면마다 [점수 0~100, 소스 초, 반전 0|1]. srcTimes[j] = 소스 그림 j 의 초. */
export function matchFrames(ref: TinyFrame[], src: TinyFrame[], srcTimes: number[], bands: Array<[number, number]>): Array<[number, number, number]> {
  const mask = bandMask(bands);
  const R = ref.map((f) => normFrame(f, mask));
  const S = src.map((f) => normFrame(f, mask));
  const SF = src.map((f) => normFrame(flipX(f), mask));
  return R.map((r) => {
    let best: [number, number, number] = [0, 0, 0];
    for (let j = 0; j < S.length; j++) {
      const a = dot(r, S[j]);
      const b = dot(r, SF[j]);
      const s = Math.max(a, b);
      if (s * 100 > best[0]) best = [Math.round(s * 1000) / 10, srcTimes[j], b > a ? 1 : 0];
    }
    return best;
  });
}

/**
 * 원본 판정: 같은 상품의 다른 영상도 한 장면은 80점대가 나온다(12/27 커피 블록 시험, 가짜 최고 84).
 * 진짜 원본은 레퍼가 이어지는 동안 소스 시간도 같이 흐른다 → 88점↑ 이거나, 80점↑ + 이어진 짝 3개↑.
 */
export function originalVerdict(hits: Array<[number, number, number]>): { best: number; run: number; level: "original" | "maybe" | "no" } {
  const best = hits.reduce((m, h) => Math.max(m, h[0]), 0);
  let run = 0;
  for (let i = 0; i + 1 < hits.length; i++) {
    const [a, b] = [hits[i], hits[i + 1]];
    if (a[0] >= 75 && b[0] >= 75 && b[1] - a[1] >= 0.5 && b[1] - a[1] <= 1.6) run++;
  }
  const level = best >= 88 || (best >= ORIGINAL_SCORE && run >= 3) ? "original" : best >= MAYBE_SCORE && run >= 1 ? "maybe" : "no";
  return { best, run, level };
}
