import type { Carousel, CarouselSlideData, Product, Project } from "./types";
import { wrapLines } from "./script/subtitles";

/** 캐러셀 탭 (메이 12/22, 황토방 테스트에서 옮김). 기본 3:4 (메이가 올리는 비율), 4:5 도 고를 수 있다. */
export const CAROUSEL_SIZES: Record<Carousel["ratio"], { width: number; height: number }> = {
  "4:5": { width: 1080, height: 1350 },
  "3:4": { width: 1080, height: 1440 },
};

/** 표지는 한 줄 12자, 나머지는 14자 안팎이 한 화면에 크게 들어간다. */
export const CAROUSEL_LINE_MAX = { cover: 12, body: 15 } as const;

let seq = 0;
export function newSlideId(): string {
  seq += 1;
  return `s${Date.now().toString(36)}${seq}`;
}

export function blankSlide(over: Partial<CarouselSlideData> = {}): CarouselSlideData {
  return {
    id: newSlideId(),
    assetId: null,
    media: "image",
    clipAt: 0,
    clipSec: 3,
    lines: [],
    options: [],
    textY: 0.2,
    focusY: 0.5,
    focusX: 0.5,
    zoom: 1,
    cover: false,
    ...over,
  };
}

/**
 * 문구를 카드 줄로 (2줄 목표, 많아야 3줄). 메이 12/22 「마지막 장은 말이 잘렸어」: 예전엔 3줄째부터 버려서
 * 「…가족들과 가기」에서 끊겼다 → 글자를 버리지 않고, 줄이 넘치면 한 줄을 조금씩 길게 해서 다시 나눈다.
 */
export function twoLines(text: string, max: number): string[] {
  if (text.includes("\n")) {
    const given = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (given.length <= 3) return given;
    text = given.join(" ");
  }
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  for (let width = max; width <= 30; width++) {
    const lines = wrapLines(clean, width).split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length <= 2 || (width >= max + 4 && lines.length <= 3)) return lines;
  }
  // 아주 긴 문장: 30자씩 3줄 (넘는 건 마지막 줄에 붙여 잘리지 않게, 스키마 한도 30자에 맞춰 자름은 없음)
  const lines = wrapLines(clean, 30).split("\n");
  return [...lines.slice(0, 2), lines.slice(2).join(" ")].filter(Boolean);
}

/**
 * 대본에서 처음 장 순서를 채운다: 표지(훅) → 소구점·로망 장면 → 마무리. 장마다 그 장면의 첫 사진(클립이 있으면 그 클립)을 쓴다.
 * 문구는 대본 자막을 2줄로 잘라 넣은 임시값 — 「AI 문구 후보」로 A·B·C를 받아 고른다.
 */
export function slidesFromScript(project: Project, max = 6): CarouselSlideData[] {
  const slides: CarouselSlideData[] = [];
  const used = new Set<string>();
  const hook = project.scenes.find((s) => s.kind === "hook") ?? project.scenes[0];
  if (hook) {
    slides.push(blankSlide({ assetId: hook.assetId, cover: true, lines: twoLines(hook.caption, CAROUSEL_LINE_MAX.cover), textY: project.carousel.coverTextY ?? 0.2 }));
    if (hook.assetId) used.add(hook.assetId);
  }
  for (const scene of project.scenes) {
    if (scene === hook || scene.kind === "cta") continue;
    if (slides.length >= max) break;
    const assetId = [scene.assetId, ...scene.extraAssetIds].find((id) => id && !used.has(id)) ?? null;
    if (assetId) used.add(assetId);
    slides.push(blankSlide({ assetId, lines: twoLines(scene.caption || scene.narration, CAROUSEL_LINE_MAX.body), textY: project.carousel.bodyTextY ?? 0.2 }));
  }
  return slides;
}

/**
 * 가격 후킹은 가장 싼 값으로 (메이 12/22: 112,000~185,000 → 「1박 10만원대」). generator.shortPrice는 큰 값을 써서
 * 캐러셀엔 맞지 않는다.
 */
export function lowestPriceHook(priceText: string): string | null {
  const values = (priceText.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replace(/,/g, ""))).filter((v) => v >= 10_000);
  if (!values.length) return null;
  const min = Math.min(...values);
  return `1박 ${Math.floor(min / 100_000) * 10 || Math.floor(min / 10_000)}만원대`;
}

/** 캡션 맨 아래 가격 줄: 조회 날짜와 「날짜별로 달라요」를 같이 (사실 확인값만). */
export function priceNoteLine(product: Pick<Product, "priceText">, today = new Date()): string | null {
  const hook = lowestPriceHook(product.priceText);
  if (!hook) return null;
  const date = `${today.getMonth() + 1}/${today.getDate()}`;
  return `※ ${hook}부터 (${date} 기준 ${product.priceText.trim()} · 날짜별로 달라요)`;
}

export function slideFileName(index: number, media: CarouselSlideData["media"]): string {
  return `${String(index + 1).padStart(2, "0")}.${media === "video" ? "mp4" : "jpg"}`;
}

/** 세로 클립(9:16)이 기본. 사진은 asset.width/height 로 비율을 안다. */
export const CLIP_ASPECT = 9 / 16;

/**
 * 사진을 W×H 칸에 꽉 채우고 zoom 만큼 키웠을 때의 크기와 남는 폭 (메이 12/22 「위 아래는 잘 되지가 않아」:
 * 가로 사진은 꽉 채우면 위아래로 남는 곳이 없어 object-position 만으론 안 움직였다 → 크기를 직접 계산해 옮긴다).
 */
export function coverBox(W: number, H: number, aspect: number, zoom: number) {
  const s = Math.max(W / aspect, H);
  const width = aspect * s * zoom;
  const height = s * zoom;
  return { width, height, overX: Math.max(0, width - W), overY: Math.max(0, height - H) };
}

/** 캐러셀 로고 자리 = 스타일 단계 설정 그대로 (릴스와 같은 자리·크기). */
export function logoPlaceFor(style: { logoPosition: "top-left" | "gemini"; logoOffsetX?: number; logoOffsetY?: number }, corner: boolean) {
  return {
    position: style.logoPosition,
    corner: corner ? ("left" as const) : ("right" as const),
    offsetX: style.logoOffsetX ?? 0,
    offsetY: style.logoOffsetY ?? 0,
  };
}

/** 표지 / 본문 묶음별 가장 긴 줄 글자 수 (글자 크기를 장마다 똑같이 맞추는 데 씀, 메이 12/22) */
export function fitCharsFor(slides: { cover: boolean; lines: string[] }[], cover: boolean): number {
  return Math.max(1, ...slides.filter((s) => s.cover === cover).flatMap((s) => s.lines.map((l) => l.trim().length)));
}

/** 저장 결과가 지금 설정과 같은지 비교하는 지문: 결과에 들어가는 값만 (캡션·후보·상태 제외). 키 순서와 상관없게 정렬. */
const SIG_SKIP = new Set(["status", "error", "files", "renderedAt", "renderedSig", "caption", "pinnedComment", "options"]);
export function carouselSig(c: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (!SIG_SKIP.has(k) && x !== undefined) out[k] = norm(x);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(c));
}

/**
 * 영상 장 실제 길이: 고른 길이와 「클립에서 시작점 뒤로 남은 길이」 중 짧은 쪽 (메이 12/22 「뒤가 멈춰」:
 * 1.97초 클립에 3초를 걸어 마지막 1초가 멈춘 화면이었다). 클립 길이를 모르면 고른 길이 그대로.
 */
export function videoSlideSec(clipSec: number, clipAt: number, clipLen: number | undefined): number {
  if (!clipLen) return clipSec;
  return Math.max(0.5, Math.min(clipSec, clipLen - clipAt - 0.05));
}
