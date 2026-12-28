// 12/28 다시 읽기
/**
 * 키트 ⑧ 컷 짜기 규칙을 그대로 지키는 배정 (계산만, 화면·서버 공용):
 * - 컷은 자막이 바뀔 때만 바뀐다 · 한 컷 0.9초 이상(짧은 자막 줄은 다음 줄과 한 컷)
 * - 한 소스는 최대 3번 · 바로 옆 컷에 같은 소스 금지 · 같은 장면 두 번 금지
 * - 장면은 원본 장면 경계 안에서만 쓴다(장면이 바뀌는 순간이 컷 안에 들어오지 않게)
 * - 장면이 컷보다 짧으면 0.8배까지 느리게(메이 12/27 「0.8 이상 느리게 하지 않을 것」)(그보다 짧은 장면은 고르지 않는다)
 */
import type { Shop } from "./types";

export const MIN_CUT_SEC = 0.9;
export const MAX_CONTIGUOUS_SEC = 3; // 메이 12/28 「이어진 영상을 3초 이상 쓰지 않게」
export const MAX_SOURCE_USES = 3; // 메이 12/28 「한 영상은 3번까지로 해」
export const MIN_SLOW_RATE = 0.8;
export const LONG_CUT_WARN_SEC = 3;

export type CutLine = { sceneId: string; chunk: number; text: string; start: number; end: number };
export type CutClip = { sourceId: string; clipId: string; start: number; end: number; desc: string; /** 문제 장면용 — 제미나이가 그 줄에 고른 때만 */ problem?: boolean; /** 원본 영상 길이 — 짧은 장면을 앞뒤로 늘릴 때 */ srcDur?: number };

/** 장면이 자막보다 짧으면 원본에서 뒤(모자라면 앞)로 늘린 구간 (장면 바꾸기 setCut과 같은 방식, 메이 12/28 「늘려서」) */
/**
 * 메이 12/28 「늘려서」: 고른 행동 장면이 자막보다 조금 짧으면 다른 장면으로 바꾸지 않고 조금 더 느리게(0.7배까지) 쓴다.
 * 원본 앞뒤로 늘리면 바로 옆 다른 장면·튀는 곳이 컷 안에 섞여서(12/28 검사: 16컷 중 3컷) 늘리기는 장면 안에서만 = 느리게.
 */
export const ACTION_MIN_RATE = 0.7;
export type CutUnit = { sceneId: string; chunk: number; text: string; start: number; end: number };
export type PlannedCut = CutUnit & { sourceId: string; clipId: string; clipStart: number; clipEnd: number; rate: number };

/** 자막 줄 → 컷 단위: 0.9초 안 되는 줄은 다음 줄(같은 문장)과 합친다. 문장 끝 줄이 짧으면 앞 줄에 붙인다. */
export function cutUnits(lines: CutLine[]): CutUnit[] {
  const units: CutUnit[] = [];
  let cur: CutUnit | null = null;
  for (const line of lines) {
    if (cur && cur.sceneId === line.sceneId && cur.end - cur.start < MIN_CUT_SEC) {
      cur.end = line.end;
      cur.text = `${cur.text} ${line.text}`;
      continue;
    }
    if (cur) units.push(cur);
    cur = { ...line };
  }
  if (cur) units.push(cur);
  // 문장 마지막 조각이 여전히 짧으면 같은 문장 앞 컷에 붙인다.
  for (let i = units.length - 1; i > 0; i--) {
    const u = units[i];
    const prev = units[i - 1];
    if (u.end - u.start < MIN_CUT_SEC && prev.sceneId === u.sceneId) {
      prev.end = u.end;
      prev.text = `${prev.text} ${u.text}`;
      units.splice(i, 1);
    }
  }
  return units;
}

/**
 * 컷마다 후보(좋은 순서) 중 규칙에 맞는 첫 장면을 고른다. 후보가 다 걸리면 남은 장면 중 규칙에 맞는 가장 긴 것.
 * 맞는 게 하나도 없으면 같은 소스 2번 제한만 풀고 다시 찾는다(옆 컷 같은 소스는 끝까지 피한다).
 */
/** 장면 이름(s1, s2…)은 영상마다 다시 시작한다 → 「영상:장면」으로 구분 (12/27 영상 6개 담았는데 3개만 쓰인 원인). */
export const clipKey = (c: { sourceId: string; clipId: string }) => `${c.sourceId}:${c.clipId}`;

/** 튀는 곳으로 나눈 조각 id 는 「장면id~번호」 — 장면 정보(글자 상자 등)는 앞쪽 장면 id 로 찾는다. */
export const baseClipId = (id: string) => id.split("~")[0];
const JUMP_MARGIN = 0.05;
/** 장면을 튀는 곳에서 나눈 조각들 (튀는 곳 없으면 장면 하나 그대로, id 도 그대로) */
export function scenePieces(scene: { id: string; start: number; end: number; jumps?: number[] }): Array<{ id: string; start: number; end: number }> {
  const js = (scene.jumps ?? []).filter((t) => t > scene.start + 0.02 && t < scene.end - 0.02).sort((a, b) => a - b);
  const edges = [scene.start, ...js, scene.end];
  const pieces = js.length
    ? edges.slice(1).map((b, k) => ({
        id: `${scene.id}~${k + 1}`,
        start: Math.round((k ? edges[k] + JUMP_MARGIN : edges[k]) * 100) / 100,
        end: Math.round((k < edges.length - 2 ? b - JUMP_MARGIN : b) * 100) / 100,
      }))
    : [{ id: scene.id, start: scene.start, end: scene.end }];
  // 조각 처음·끝 0.2초 안의 튐은 그만큼 잘라 낸다(조각 번호는 그대로) — 메이 12/28 「14초에 튀는 장면」:
  // 장면 경계가 실제 전환보다 1프레임 빨라 컷 첫 프레임에 앞 장면이 번쩍였다
  const EDGE = 0.2;
  const all = scene.jumps ?? [];
  return pieces.map((pc) => {
    let a = pc.start;
    let b = pc.end;
    for (const t of all) if (t > pc.start - 0.05 && t <= pc.start + EDGE) a = Math.max(a, t + JUMP_MARGIN);
    for (const t of all) if (t < pc.end + 0.05 && t >= pc.end - EDGE) b = Math.min(b, t - JUMP_MARGIN);
    return b - a >= 0.3 ? { ...pc, start: Math.round(a * 100) / 100, end: Math.round(b * 100) / 100 } : pc;
  });
}
/** 컷이 쓰는 장면(또는 조각)의 처음·끝 */
export function clipBounds(scene: { id: string; start: number; end: number; jumps?: number[] }, clipId: string): { start: number; end: number } {
  return scenePieces(scene).find((p) => p.id === clipId) ?? { start: scene.start, end: scene.end };
}

/** ranked = 컷마다 clipKey 후보(좋은 순서). */
export function assignCuts(
  units: CutUnit[],
  clips: CutClip[],
  ranked: string[][],
  opts: {
    /** 거의 같아 보이는 장면 묶음 번호 (clipKey → 묶음) — 같은 묶음은 바로 옆 컷에 이어 붙이지 않는다 (메이 12/28 「1·2·3 같은 컷」) */
    lookalike?: (id: string) => number | undefined;
    /** 이 컷 수까지는 레퍼 그대로 여는 자리라 닮은 장면 규칙을 안 쓴다 (메이 12/28 「첫 1,2 장면은 레퍼와 같은 영상·행동」) */
    openCuts?: number;
  } = {},
): { cuts: PlannedCut[]; warnings: string[] } {
  const byId = new Map(clips.map((c) => [clipKey(c), c]));
  const uses = new Map<string, number>();
  const usedClips = new Set<string>();
  const cuts: PlannedCut[] = [];
  const warnings: string[] = [];
  // 메이 12/28 「영상이 적을 때는 한 영상에서 여러 번 찾게 되는데, 여러 번 쓰는 대신 이어진 영상을 3초 이상 쓰지만 않게」:
  // 같은 영상을 몇 번 쓰든 괜찮다. 다만 바로 앞 컷과 원본에서 이어지는 구간이면 이어진 길이가 3초를 넘지 않게.
  let runLen = 0; // 바로 앞 컷까지 원본에서 이어 쓴 길이(초)
  let prevEnd = -1; // 바로 앞 컷이 원본에서 끝난 시각
  const contiguous = (c: CutClip, prevSource: string | undefined) => c.sourceId === prevSource && Math.abs(c.start - prevEnd) < 0.35;
  const fits = (c: CutClip, need: number, prevSource: string | undefined, allowSame: boolean, minRate = MIN_SLOW_RATE) =>
    !usedClips.has(clipKey(c)) &&
    (allowSame || c.sourceId !== prevSource) &&
    !(contiguous(c, prevSource) && runLen + need * Math.min(1, (c.end - c.start) / need) > MAX_CONTIGUOUS_SEC) &&
    (c.end - c.start) / need >= minRate;
  units.forEach((u, i) => {
    const need = Math.max(0.1, u.end - u.start);
    const prev = cuts[i - 1]?.sourceId;
    const wanted = (ranked[i] ?? []).map((id) => byId.get(id)).filter((c): c is CutClip => Boolean(c));
    // 후보가 다 걸리면: 덜 쓴 영상부터(한 영상에 몰리지 않게), 같으면 긴 장면부터
    // 문제 장면은 제미나이가 그 줄에 고른 때만 쓴다 (모자라서 채울 때 아무 줄에나 들어가지 않게)
    const longest = clips.filter((c) => !c.problem).sort(
      (a, b) => (uses.get(a.sourceId) ?? 0) - (uses.get(b.sourceId) ?? 0) || b.end - b.start - (a.end - a.start),
    );
    const prevKey = cuts[i - 1] ? clipKey(cuts[i - 1]) : undefined;
    const prevGroup = prevKey && i >= (opts.openCuts ?? 0) ? opts.lookalike?.(prevKey) : undefined;
    // 같은 영상에서 앞 컷과 1초 안으로 붙어 있는 구간(앞뒤 어느 쪽이든)·같은 장면을 나눈 조각도 같은 화면으로 본다
    // (메이 12/29 「8,9컷은 또 같은 영상」: 40.9~42.8초 다음에 42.85초~ 를 순서만 뒤집어 넣었다)
    const prevClip = prevKey && i >= (opts.openCuts ?? 0) ? byId.get(prevKey) : undefined;
    const nearPrev = (c: CutClip) =>
      Boolean(prevClip) &&
      c.sourceId === prevClip!.sourceId &&
      (baseClipId(c.clipId) === baseClipId(prevClip!.clipId) || Math.abs(c.start - prevClip!.end) < 1 || Math.abs(prevClip!.start - c.end) < 1);
    const fresh = (c: CutClip) => !nearPrev(c) && (prevGroup === undefined || opts.lookalike?.(clipKey(c)) !== prevGroup);
    const pick =
      // 앞 컷과 거의 같아 보이는 장면은 뒤로 — 후보 안에서 다른 화면이 있으면 그걸 먼저
      wanted.find((c) => fresh(c) && fits(c, need, prev, false)) ??
      wanted.find((c) => fresh(c) && fits(c, need, prev, true)) ??
      wanted.find((c) => fresh(c) && fits(c, need, prev, true, ACTION_MIN_RATE)) ??
      // 고른 후보(레퍼 흐름·행동 장면 순)를 먼저 — 같은 영상이어도 이어진 3초만 안 넘으면 쓴다 (메이 12/28)
      // 단, 앞 컷과 원본에서 붙어 있는 구간(nearPrev)은 끝까지 피한다 — 같은 화면이 두 번 나온다 (메이 12/29)
      wanted.find((c) => !nearPrev(c) && fits(c, need, prev, false)) ??
      wanted.find((c) => !nearPrev(c) && fits(c, need, prev, true)) ??
      // 고른 후보가 자막보다 조금 짧으면 조금 더 느리게라도 쓴다 (다른 장면으로 아무거나 채우지 않게, 메이 12/28)
      wanted.find((c) => !nearPrev(c) && fits(c, need, prev, true, ACTION_MIN_RATE)) ??
      longest.find((c) => fresh(c) && fits(c, need, prev, false)) ??
      longest.find((c) => fresh(c) && fits(c, need, prev, true)) ??
      // 같은 장면 다시 쓰기보다 안 쓴 장면을 조금 느리게(0.7배까지) 쓰는 게 덜 티 난다 (12/28 검사: 같은 장면 2번)
      longest.find((c) => fresh(c) && fits(c, need, prev, true, ACTION_MIN_RATE)) ??
      wanted.find((c) => fits(c, need, prev, true)) ??
      longest.find((c) => fits(c, need, prev, true)) ??
      longest.find((c) => c.sourceId !== prev) ??
      longest.find((c) => !contiguous(c, prev)) ??
      longest[0];
    if (!pick) return;
    const pc = pick;
    const floor = (pick.end - pick.start) / need < MIN_SLOW_RATE && !usedClips.has(clipKey(pick)) ? ACTION_MIN_RATE : MIN_SLOW_RATE;
    // 같은 영상을 2번 넘게 쓴 건 checkCuts가 한 줄로 알린다(소스가 적을 때 컷마다 줄이 쌓여 화면을 덮었다, 메이 12/27 시험).
    if (usedClips.has(clipKey(pick))) warnings.push(`${i + 1}번 컷: 다른 컷과 같은 장면이에요. 다른 장면으로 바꿔 주세요.`);
    uses.set(pick.sourceId, (uses.get(pick.sourceId) ?? 0) + 1);
    usedClips.add(clipKey(pick));
    const len = pc.end - pc.start;
    const rate = Math.min(1, Math.max(floor, len / need));
    if (len / need < floor) warnings.push(`${i + 1}번 컷: 장면이 너무 짧아서 끝에서 멈춰 보여요. 다른 장면으로 바꿔 주세요.`);
    if (need > LONG_CUT_WARN_SEC) warnings.push(`${i + 1}번 컷이 ${need.toFixed(1)}초로 길어요`);
    // 장면 안에서 가운데쯤(동작이 진행 중인 곳)부터: 장면이 컷보다 충분히 길면 앞 10%를 건너뛴다.
    const slack = len - need * rate;
    const clipStart = Math.round((pc.start + Math.max(0, Math.min(slack, len * 0.1))) * 100) / 100;
    const usedEnd = clipStart + need * rate;
    runLen = contiguous(pc, prev) ? runLen + need * rate : need * rate;
    prevEnd = usedEnd;
    cuts.push({ ...u, sourceId: pick.sourceId, clipId: pick.clipId, clipStart, clipEnd: pc.end, rate });
  });
  return { cuts, warnings };
}

/** 규칙 검사 (초안·확정 전에 화면에 보여 줌). */
export function checkCuts(cuts: PlannedCut[]): string[] {
  const out: string[] = [];
  let run = 0;
  cuts.forEach((c, i) => {
    const len = c.end - c.start;
    if (len < MIN_CUT_SEC - 0.2) out.push(`${i + 1}번 컷이 ${len.toFixed(1)}초로 짧아요`);
    // 같은 영상을 여러 번 쓰는 건 괜찮다(메이 12/28). 원본에서 이어지는 구간을 3초 넘게 쓰면만 알린다.
    const p = cuts[i - 1];
    const used = len * c.rate;
    const joined = p && p.sourceId === c.sourceId && Math.abs(c.clipStart - (p.clipStart + (p.end - p.start) * p.rate)) < 0.35;
    run = joined ? run + used : used;
    if (joined && run > MAX_CONTIGUOUS_SEC + 0.05) out.push(`${i}·${i + 1}번 컷이 같은 영상을 이어서 ${run.toFixed(1)}초 써요`);
  });
  return [...new Set(out)];
}

/** 글자 지우기 대상: 쓰는 장면에 덧씌운 글자가 있는 컷 (키트 may_text_cuts 찾기) */
/**
 * 메이 12/28 「글자 있는 장면도 자동 컷 짜기에 넣고, 나중에 Vmake로 지우거나 그대로 두기」:
 * 「큰 글자 상자」처럼 글자 때문에만 뺀 장면은 쓸 수 있는 장면으로 본다(한국어 글자는 따로 korean으로 뺀다).
 */
export function textOnlyExclude(reason?: string): boolean {
  return Boolean(reason && /글자/.test(reason) && !/한국어|한글/.test(reason));
}
/** 컷에 쓸 수 있는 장면인가 (내가 끈 것·다른 상품 등으로 뺀 것·한국어 글자 제외) */
export function sceneUsable(c: { off?: boolean; excluded?: string; korean?: boolean }): boolean {
  // 메이 12/28 「마시거나 먹는 얼굴 왜 금지했어 나와도 되지」: 예전에 그 이유로만 뺀 장면도 쓸 수 있게
  const drinkOnly = Boolean(c.excluded && /마시|먹/.test(c.excluded) && !/다른 상품|글자|분할|정지|카메라/.test(c.excluded));
  return !c.off && !(c.excluded && !textOnlyExclude(c.excluded) && !drinkOnly) && !c.korean;
}

export function eraseTargets(shop: Pick<Shop, "cuts" | "sources">): Array<{ index: number; sec: number }> {
  return shop.cuts.flatMap((c, index) => {
    const scene = shop.sources.find((s) => s.id === c.sourceId)?.scenes.find((sc) => sc.id === baseClipId(c.clipId));
    return scene && (scene.hasText || scene.textBoxes?.length || textOnlyExclude(scene.excluded)) ? [{ index, sec: Math.max(0.3, c.clipEnd - c.clipStart + 0.2) }] : [];
  });
}

/**
 * 튀는 곳 피하기 (메이 12/27): 장면 [sceneStart, sceneEnd] 안에서 튀는 시각을 경계로 나눈 조각 중,
 * 지금 쓰는 구간과 가장 많이 겹치는 조각(모자라면 가장 긴 조각)으로 컷을 옮긴다. 컷이 쓰는 구간에 튐이 없으면 그대로.
 * 조각이 너무 짧아(컷 길이의 MIN_SLOW_RATE 미만) 못 옮기면 ok=false — 다른 장면으로 바꿔야 한다.
 */
export function avoidJumps<C extends { start: number; end: number; clipStart: number; clipEnd: number; rate: number }>(
  cut: C,
  scene: { start: number; end: number },
  jumps: number[],
): { cut: C; moved: boolean; ok: boolean } {
  const need = Math.max(0.1, cut.end - cut.start);
  const useEnd = Math.min(cut.clipEnd, cut.clipStart + need * cut.rate);
  const MARGIN = 0.05;
  // 컷 첫 프레임 바로 뒤(0.05초 앞~)의 튐도 잡는다 — 컷 시작에 앞 장면이 1프레임 번쩍이는 경우
  const inside = jumps.filter((t) => t > cut.clipStart - 0.05 && t < useEnd - 0.02);
  if (!inside.length) return { cut, moved: false, ok: true };
  // 처음·끝 0.2초 안의 튐뿐이면 그만큼만 잘라 낸다(장면은 그대로, 모자라면 살짝 느리게)
  {
    let a = cut.clipStart;
    let b = useEnd;
    const after = jumps.filter((t) => t > cut.clipStart - 0.05).sort((x, y) => x - y);
    for (const t of inside) if (t <= cut.clipStart + 0.2) a = Math.max(a, t + MARGIN);
    const next = after.find((t) => t > a + 0.02);
    const limit = Math.min(scene.end, next !== undefined ? next - MARGIN : scene.end);
    b = Math.min(limit, a + need);
    if (!inside.some((t) => t > a + 0.02 && t < b - 0.02) && (b - a) / need >= MIN_SLOW_RATE) {
      const rate = Math.min(1, Math.max(MIN_SLOW_RATE, (b - a) / need));
      return { cut: { ...cut, clipStart: Math.round(a * 100) / 100, clipEnd: Math.round(Math.max(b, Math.min(limit, cut.clipEnd)) * 100) / 100, rate }, moved: true, ok: true };
    }
  }
  const edges = [scene.start, ...jumps.filter((t) => t > scene.start && t < scene.end).sort((a, b) => a - b), scene.end];
  const pieces = edges.slice(1).map((b, i) => {
    const a = edges[i];
    return { a: i ? a + MARGIN : a, b: i < edges.length - 2 ? b - MARGIN : b };
  });
  const fits = pieces.filter((p) => (p.b - p.a) / need >= MIN_SLOW_RATE);
  if (!fits.length) return { cut, moved: false, ok: false };
  const overlap = (p: { a: number; b: number }) => Math.max(0, Math.min(p.b, useEnd) - Math.max(p.a, cut.clipStart));
  const best = [...fits].sort((x, y) => overlap(y) - overlap(x) || y.b - y.a - (x.b - x.a))[0];
  const len = best.b - best.a;
  const rate = Math.min(1, Math.max(MIN_SLOW_RATE, len / need));
  // 원래 시작이 그 조각 안이면 최대한 그대로(동작 자리 유지), 아니면 조각 처음부터
  const clipStart = Math.max(best.a, Math.min(cut.clipStart, best.b - need * rate));
  return {
    cut: { ...cut, clipStart: Math.round(clipStart * 100) / 100, clipEnd: Math.round(best.b * 100) / 100, rate },
    moved: true,
    ok: true,
  };
}
// 12/28 후보 순서
// 12/28 늘려서
