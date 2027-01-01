import type { Style, TemplateId } from "../lib/types";
import { fontFamilyFor } from "./font-choices";

export const FONT = {
  sans: "Pretendard",
  display: "BlackHanSans",
  serif: "NanumMyeongjo",
} as const;

export type Theme = {
  label: string;
  description: string;
  captionFont: string;
  captionWeight: number;
  captionSize: { hook: number; feature: number };
  captionColor: string;
  /** Text outline drawn with paint-order stroke; 0 disables it. */
  strokeWidth: number;
  textShadow: string;
  letterSpacing: string;
  /** Full-frame gradient for legibility behind captions. */
  scrim: string;
  transition: "fade" | "slide" | "wipe" | "cut";
  /** How far (in scale units) the camera travels; bigger feels punchier. */
  cameraIntensity: number;
  highlightAccent: boolean;
  /** Set: the reel shows the narration as spoken subtitles instead of headline captions. */
  subtitles?: { font: string; size: number; centerY: number };
  /** "corner": a small "(광고)" top-right and a faint centred watermark, as on the benchmark channel. */
  overlay: "pill" | "corner";
};

export const THEMES: Record<TemplateId, Theme> = {
  review: {
    label: "기본 스타일",
    description: "말하듯 끊기는 자막 · 컷 편집 · 썸네일+캐러셀",
    captionFont: FONT.sans,
    captionWeight: 800,
    captionSize: { hook: 100, feature: 60 },
    captionColor: "#FFFFFF",
    strokeWidth: 0,
    textShadow: "0 0 10px rgba(0,0,0,0.5), 0 3px 14px rgba(0,0,0,0.45)",
    letterSpacing: "-0.02em",
    scrim: "linear-gradient(180deg, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0) 20%)",
    transition: "cut",
    cameraIntensity: 0.08,
    highlightAccent: false,
    // Measured on the benchmark reels: white 명조, soft black glow, centred at ~42% of the height.
    // Design review: 66px was lost on busy photos; 84px + thin outline + stronger glow reads on any background.
    subtitles: { font: FONT.serif, size: 84, centerY: 0.42 },
    overlay: "corner",
  },
  emotional: {
    label: "감성 스테이",
    description: "명조체 · 페이드 · 느린 카메라",
    captionFont: FONT.serif,
    captionWeight: 800,
    captionSize: { hook: 88, feature: 76 },
    captionColor: "#FFFFFF",
    strokeWidth: 0,
    textShadow: "0 4px 24px rgba(0,0,0,0.55), 0 1px 3px rgba(0,0,0,0.6)",
    letterSpacing: "-0.01em",
    scrim: "linear-gradient(180deg, rgba(0,0,0,0.25) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.55) 100%)",
    transition: "fade",
    cameraIntensity: 0.12,
    highlightAccent: false,
    overlay: "pill",
  },
  deal: {
    label: "가성비 특가",
    description: "굵은 고딕 · 외곽선 · 빠른 전환",
    captionFont: FONT.display,
    captionWeight: 400,
    captionSize: { hook: 104, feature: 92 },
    captionColor: "#FFFFFF",
    strokeWidth: 14,
    textShadow: "0 6px 0 rgba(0,0,0,0.35)",
    letterSpacing: "-0.02em",
    scrim: "linear-gradient(180deg, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0) 35%, rgba(0,0,0,0) 65%, rgba(0,0,0,0.35) 100%)",
    transition: "slide",
    cameraIntensity: 0.2,
    highlightAccent: true,
    overlay: "pill",
  },
  luxury: {
    label: "럭셔리 호캉스",
    description: "얇은 고딕 · 골드 포인트 · 와이프",
    captionFont: FONT.sans,
    captionWeight: 600,
    captionSize: { hook: 84, feature: 72 },
    captionColor: "#F6EBD9",
    strokeWidth: 0,
    textShadow: "0 2px 18px rgba(0,0,0,0.7)",
    letterSpacing: "0.02em",
    scrim: "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 28%, rgba(0,0,0,0) 50%, rgba(0,0,0,0.75) 100%)",
    transition: "wipe",
    cameraIntensity: 0.1,
    highlightAccent: false,
    overlay: "pill",
  },
};

/** The template's look with the user's picked font (if any) on captions and spoken subtitles. */
export function themeFor(style: Pick<Style, "template" | "font">): Theme {
  const base = THEMES[style.template];
  const family = fontFamilyFor(style.font);
  if (!family) return base;
  return {
    ...base,
    captionFont: family,
    captionWeight: 400,
    ...(base.subtitles ? { subtitles: { ...base.subtitles, font: family } } : {}),
  };
}

/**
 * 메이 강사님 스타일 (메이_썸네일_자막_스타일.css, 1080x1920): subtitle centred at y 561, KonKon 96px
 * (Gmarket 86px, Pretendard SemiBold 96px), letter-spacing 8px, 14px black outline + 16px black glow.
 */
/**
 * 메이 12/10 「테두리가 너무 진해 · 메이 대본에서 쓰는 그림자 스타일」: our preview subtitles are ASS outline 14 + \\blur16,
 * which reads as a soft black halo, not a hard outline. CSS: no stroke, stacked black glows.
 */
export const MAY_SUBTITLE = {
  centerY: 561 / 1920,
  letterSpacing: 8,
  stroke: 0,
  strokeColor: "transparent",
  // 메이 12/10 「뒤에 글로우가 더 들어가야지」: wider, fuller halo behind the letters.
  shadow: "0 0 3px #000, 0 0 8px rgba(0,0,0,0.95), 0 0 16px rgba(0,0,0,0.9), 0 0 26px rgba(0,0,0,0.85), 0 0 40px rgba(0,0,0,0.7), 0 0 56px rgba(0,0,0,0.5)",
  maxChars: 9,
};

/**
 * 얇은 테두리 (메이 1/1): 나눔스퀘어라운드 ExtraBold 64px 흰 글씨, 바깥 검은 테두리 3px(85%), 그림자 없음, 화면 한가운데 한 줄.
 * 테두리는 글자 선 가운데에 그려져 안쪽 절반이 가려지므로 6 = 바깥 3px.
 */
export const ROUND_SUBTITLE = { size: 64, centerY: 0.5, letterSpacing: 0, stroke: 6, strokeColor: "rgba(0,0,0,0.85)", shadow: "none", maxChars: 14 };

export function roundSubtitleFont(style: Pick<Style, "font">): string {
  return fontFamilyFor(style.font === "auto" ? "nanumround" : style.font) ?? "NanumSquareRoundEB";
}

export function maySubtitleFont(style: Pick<Style, "font">): { family: string; size: number; weight: number; letterSpacing?: number } {
  // 강원모두체 is already wide: 메이 12/10 「메이 스타일일 때 자간을 줄여줘」 (8 → 1).
  if (style.font === "gangwon") return { family: fontFamilyFor("gangwon") ?? "GangwonModuBold", size: 96, weight: 700, letterSpacing: 1 };
  // 고운돋움도 메이 스타일에선 자간을 줄인다 (메이 12/11)
  if (style.font === "gowun") return { family: fontFamilyFor("gowun") ?? "GowunDodum", size: 96, weight: 700, letterSpacing: 1 };
  if (style.font === "gmarket") return { family: "GmarketSansBold", size: 86, weight: 400 };
  if (style.font === "pretendard") return { family: FONT.sans, size: 96, weight: 600 };
  // 굵게(700)는 콘콘체만 (메이 12/10 「콘콘체는 두껍게」). 어그로·야체·페이퍼로지처럼 이미 굵은 글꼴 파일에 700 을 주면
  // 브라우저가 한 번 더 억지로 굵혀서 뭉개진다 (메이 12/28 「어그로체가 너무 두꺼워」) → 원래 두께(400) 그대로.
  const id = style.font === "auto" ? "konkon" : style.font;
  return { family: fontFamilyFor(id) ?? "OnglyphKonKon", size: 96, weight: id === "konkon" ? 700 : 400 };
}

/** Font choices a reel needs loaded: the subtitle pick, KonKon for the 메이 default, and the 메이 cover font. */
export function fontChoicesFor(style: Pick<Style, "font" | "subtitleStyle" | "coverTemplate" | "coverFont" | "subtitleAdjust" | "watermarkFont" | "watermark" | "coverBoldFont">): string[] {
  return [
    style.watermark && style.watermarkFont ? style.watermarkFont : "",
    style.font,
    style.subtitleAdjust?.weight != null ? `${style.font}@${style.subtitleAdjust.weight}` : "",
    style.subtitleStyle === "may" && style.font === "auto" ? "konkon" : "",
    style.subtitleStyle === "round" && style.font === "auto" ? "nanumround" : "",
    style.coverTemplate === "may" ? style.coverFont : "",
    style.coverTemplate === "bold" && style.coverBoldFont ? style.coverBoldFont : "",
  ].filter(Boolean);
}

/** 자막 위치 바의 처음 값 (메이 12/16): 지금 스타일에서 자막이 놓이는 높이(화면 위에서 0~1). */
export function defaultSubtitleY(style: Style): number {
  const subs = THEMES[style.template].subtitles;
  if (!subs) return style.captionPosition === "top" ? 0.25 : style.captionPosition === "bottom" ? 0.75 : 0.5;
  if (style.subtitleStyle === "may") return MAY_SUBTITLE.centerY;
  if (style.subtitleStyle === "bold") return MAY_SUBTITLE.centerY; // 메이 12/28 테두리 자막도 메이 스타일 위치
  if (style.subtitleStyle === "round") return ROUND_SUBTITLE.centerY;
  return subs.centerY;
}
