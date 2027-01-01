import React, { useMemo } from "react";
import { Audio } from "@remotion/media";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { useLite } from "./lite";
import { timeChunks } from "../lib/script/subtitles";
import type { Style } from "../lib/types";
import type { VideoProduct, VideoScene } from "../lib/video/props";
import { useLayer } from "./layer";
import { Caption, Pill, PriceBadge, SAFE_BOTTOM, SAFE_TOP, SceneMedia, Subtitles, useEntrance } from "./components";
import { singleWeight, weightFile } from "./font-choices";
import { FONT, MAY_SUBTITLE, maySubtitleFont, ROUND_SUBTITLE, roundSubtitleFont, type Theme } from "./theme";

type SceneProps = {
  scene: VideoScene;
  style: Style;
  product: VideoProduct;
  theme: Theme;
};

const justifyFor: Record<Style["captionPosition"], React.CSSProperties["justifyContent"]> = {
  top: "flex-start",
  center: "center",
  bottom: "flex-end",
};

const TextScene: React.FC<SceneProps> = ({ scene, style, product, theme }) => {
  const isHook = scene.kind === "hook";
  const sub = useEntrance(8);
  // 메이 12/15 「자막 크기 바」: 큰 글자·작은 글자 모두 같은 배율로.
  const k = style.subtitleScale ?? 1;
  // 메이 12/16 「자막 위치 조정」: 바로 고른 높이(subtitleY)가 있으면 글자 덩어리 가운데를 그 높이에 둔다.
  const y = style.subtitleY;
  return (
    <AbsoluteFill
      style={
        y == null
          ? {
              padding: `${SAFE_TOP + 40}px 70px ${SAFE_BOTTOM}px`,
              justifyContent: justifyFor[style.captionPosition],
              alignItems: "center",
              gap: 36,
            }
          : { top: `${y * 100}%`, bottom: "auto", height: "auto", transform: "translateY(-50%)", padding: "0 70px", alignItems: "center", gap: 36 }
      }
    >
      {isHook && style.captionPosition === "bottom" && style.showPriceBadge ? (
        <PriceBadge product={product} accent={style.accentColor} />
      ) : null}
      <Caption
        text={scene.caption}
        theme={theme}
        size={Math.round((isHook ? theme.captionSize.hook : theme.captionSize.feature) * k)}
        accent={style.accentColor}
      />
      {scene.subCaption ? (
        <div style={{ opacity: sub.opacity, transform: `translateY(${sub.translateY}px)` }}>
          <Pill background="rgba(0,0,0,0.42)" size={Math.round((isHook ? 38 : 32) * k)}>
            {scene.subCaption}
          </Pill>
        </div>
      ) : null}
      {isHook && style.captionPosition !== "bottom" && style.showPriceBadge ? (
        <PriceBadge product={product} accent={style.accentColor} />
      ) : null}
    </AbsoluteFill>
  );
};

const InfoScene: React.FC<SceneProps> = ({ scene, style, product, theme }) => {
  const lite = useLite();
  const card = useEntrance(0);
  const chips = product.features.slice(0, 3);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: "0 64px" }}>
      <div
        style={{
          opacity: card.opacity,
          transform: `translateY(${card.translateY}px)`,
          width: "100%",
          borderRadius: 48,
          padding: "64px 56px",
          background: "rgba(12,14,24,0.62)",
          backdropFilter: lite ? undefined : "blur(18px)",
          border: "1.5px solid rgba(255,255,255,0.18)",
          color: "#fff",
          fontFamily: FONT.sans,
          display: "flex",
          flexDirection: "column",
          gap: 26,
          boxShadow: "0 30px 80px rgba(0,0,0,0.4)",
        }}
      >
        {product.region ? (
          <div style={{ fontSize: 36, fontWeight: 600, opacity: 0.8 }}>📍 {product.region}</div>
        ) : null}
        <div
          style={{
            fontFamily: theme.captionFont,
            fontWeight: theme.captionWeight,
            fontSize: 70,
            lineHeight: 1.18,
            wordBreak: "keep-all",
          }}
        >
          {scene.caption}
        </div>
        {product.priceText ? (
          <div style={{ display: "flex", alignItems: "baseline", gap: 20, flexWrap: "wrap" }}>
            <span style={{ fontSize: 68, fontWeight: 900, color: style.accentColor, letterSpacing: "-0.03em" }}>
              {product.priceText}
            </span>
            {product.originalPriceText ? (
              <span style={{ fontSize: 36, opacity: 0.6, textDecoration: "line-through" }}>
                {product.originalPriceText}
              </span>
            ) : null}
          </div>
        ) : null}
        {product.rating ? <div style={{ fontSize: 40, fontWeight: 700 }}>⭐ {product.rating}</div> : null}
        {chips.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {chips.map((chip) => (
              <span
                key={chip}
                style={{
                  fontSize: 32,
                  fontWeight: 600,
                  padding: "12px 24px",
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.14)",
                }}
              >
                {chip}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

const CtaScene: React.FC<SceneProps> = ({ scene, style, theme }) => {
  const frame = useCurrentFrame();
  const bubble = useEntrance(4, true);
  const bob = Math.sin(frame / 6) * 10;
  const keywordMatch = scene.caption.match(/'([^']+)'/);
  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        gap: 44,
        padding: `0 64px ${SAFE_BOTTOM / 2}px`,
        background: "rgba(0,0,0,0.35)",
      }}
    >
      <div
        style={{
          opacity: bubble.opacity,
          transform: `scale(${bubble.scale}) translateY(${bob}px)`,
          fontSize: 150,
          lineHeight: 1,
        }}
      >
        💬
      </div>
      <Caption text={scene.caption} theme={theme} size={theme.captionSize.feature + 6} accent={style.accentColor} />
      {keywordMatch ? (
        <div
          style={{
            opacity: bubble.opacity,
            padding: "22px 54px",
            borderRadius: 24,
            background: style.accentColor,
            color: "#fff",
            fontFamily: FONT.sans,
            fontWeight: 900,
            fontSize: 64,
            boxShadow: "0 16px 40px rgba(0,0,0,0.35)",
          }}
        >
          댓글: {keywordMatch[1]}
        </div>
      ) : null}
      {scene.subCaption ? (
        <div style={{ fontFamily: FONT.sans, fontSize: 34, fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>
          {scene.subCaption}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

/** Bold shorts: heavy gothic with a black outline, dead centre, 2~6 characters at a time. */
// 메이 12/10 「굵은 고딕 말자막은 사이즈를 좀 더 작게」: 120 → 90 (outline 18 → 14, phrases up to 8 letters).
// 메이 12/28 「테두리 자막도 기본 위치를 메이 스타일과 같게」: 0.5 → 메이 스타일 위치
export const BOLD_SUBTITLES = { font: FONT.display, size: 90, centerY: MAY_SUBTITLE.centerY, stroke: 14, maxChars: 8 };

/** 한 줄 최대 글자 수 (자막 모양마다) — 영상·타임라인이 같이 쓴다 */
export function subtitleMaxChars(subtitleStyle: Style["subtitleStyle"]): number | undefined {
  if (subtitleStyle === "bold") return BOLD_SUBTITLES.maxChars;
  if (subtitleStyle === "may") return MAY_SUBTITLE.maxChars;
  if (subtitleStyle === "round") return ROUND_SUBTITLE.maxChars;
  return undefined;
}

const SubtitleScene: React.FC<SceneProps> = ({ scene, theme, style }) => {
  const k = style.subtitleScale ?? 1; // 메이 12/15 자막 크기 바
  const bold = style.subtitleStyle === "bold";
  const may = style.subtitleStyle === "may";
  const maxChars = subtitleMaxChars(style.subtitleStyle);
  const { fps } = useVideoConfig();
  const chunks = useMemo(
    () =>
      scene.narration && scene.wordStarts
        ? timeChunks(scene.narration, scene.durationInFrames, maxChars, scene.wordStarts, fps, scene.subtitleSplits)
        : timeChunks(scene.narration || scene.caption.replace(/\n/g, " "), scene.durationInFrames, maxChars, undefined, fps, scene.subtitleSplits),
    [scene.narration, scene.caption, scene.durationInFrames, maxChars, scene.wordStarts, fps, scene.subtitleSplits],
  );
  if (!theme.subtitles) return null;
  // 두께 바 (메이 12/28): 다른 두께 파일이면 그 글꼴로, 프리텐다드(가변)는 두께 숫자만
  const w = style.subtitleAdjust?.weight;
  const weighted = weightFile(style.font, w);
  // 프리텐다드(가변)·파일 하나뿐인 글꼴은 두께 숫자로 (400 = 원래, 700 = 두껍게)
  const weightNum = w != null && (style.font === "pretendard" || singleWeight(style.font)) ? w : undefined;
  if (may) {
    const font = maySubtitleFont(style);
    return (
      <Subtitles
        chunks={chunks}
        font={weighted?.family ?? font.family}
        weight={weightNum}
        size={Math.round(font.size * k)}
        centerY={style.subtitleY ?? MAY_SUBTITLE.centerY}
        stroke={Math.round(MAY_SUBTITLE.stroke * k)}
        may={{ weight: font.weight, letterSpacing: font.letterSpacing ?? MAY_SUBTITLE.letterSpacing, shadow: MAY_SUBTITLE.shadow, strokeColor: MAY_SUBTITLE.strokeColor }}
        adjust={style.subtitleAdjust}
      />
    );
  }
  if (style.subtitleStyle === "round") {
    return (
      <Subtitles
        chunks={chunks}
        font={weighted?.family ?? roundSubtitleFont(style)}
        weight={weightNum}
        size={Math.round(ROUND_SUBTITLE.size * k)}
        centerY={style.subtitleY ?? ROUND_SUBTITLE.centerY}
        stroke={ROUND_SUBTITLE.stroke * k}
        may={{ weight: style.font === "pretendard" ? 800 : 400, letterSpacing: ROUND_SUBTITLE.letterSpacing, shadow: ROUND_SUBTITLE.shadow, strokeColor: ROUND_SUBTITLE.strokeColor }}
        adjust={style.subtitleAdjust}
      />
    );
  }
  // A picked font replaces the bold preset's font too; size and outline stay.
  const look = bold ? { ...BOLD_SUBTITLES, font: theme.subtitles.font === FONT.serif ? BOLD_SUBTITLES.font : theme.subtitles.font } : { ...theme.subtitles, stroke: 0 };
  return (
    <Subtitles
      chunks={chunks}
      font={weighted?.family ?? look.font}
      weight={weightNum}
      size={Math.round(look.size * k)}
      centerY={style.subtitleY ?? look.centerY}
      stroke={Math.round(look.stroke * k)}
      accent={style.motion ? style.accentColor : undefined}
      adjust={style.subtitleAdjust}
    />
  );
};

/**
 * Two independent stacks per scene:
 * 1) Footage — Replicate/Flow clip, or a still with Ken Burns
 * 2) Motion graphics — scrim + captions/subtitles/badges (always drawn on top of footage)
 * Global logo / (광고) / watermark sit above the whole series in TravelShort.
 */
export const SceneView: React.FC<SceneProps> = (props) => {
  const { scene, style, theme } = props;
  const frame = useCurrentFrame();
  const scrimOpacity = interpolate(frame, [0, 12], [0.6, 1], { extrapolateRight: "clamp" });
  const Graphics = theme.subtitles
    ? SubtitleScene
    : scene.kind === "info"
      ? InfoScene
      : scene.kind === "cta"
        ? CtaScene
        : TextScene;
  const { fps: videoFps } = useVideoConfig();
  const layer = useLayer();
  const cutFrames = useMemo(() => {
    if (!theme.subtitles || scene.shots.length < 2 || !scene.narration) return undefined;
    const maxChars = subtitleMaxChars(style.subtitleStyle);
    const chunks = timeChunks(scene.narration, scene.durationInFrames, maxChars, scene.wordStarts, videoFps, scene.subtitleSplits);
    // 쇼핑숏폼: 컷마다 시작 자막 줄이 정해져 있다.
    if (scene.cutChunks && scene.cutChunks.length === scene.shots.length) {
      return scene.cutChunks.map((c, i) => (i === 0 ? 0 : (chunks[Math.min(c, chunks.length - 1)]?.from ?? 0)));
    }
    if (chunks.length < scene.shots.length) return undefined;
    // Shot i starts with the phrase at an even share of the phrases (2 shots, 6 phrases → phrase 0 and 3).
    return scene.shots.map((_, i) => chunks[Math.round((i * chunks.length) / scene.shots.length)].from);
  }, [theme.subtitles, scene.shots, scene.narration, scene.durationInFrames, scene.wordStarts, scene.cutChunks, style.subtitleStyle, videoFps]);
  return (
    <AbsoluteFill>
      {layer !== "overlay" ? (
        <SceneMedia
          cutFrames={cutFrames}
          shots={scene.shots}
          camera={scene.camera}
          intensity={theme.cameraIntensity}
          accent={style.accentColor}
          durationInFrames={scene.durationInFrames}
        />
      ) : null}
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        {/* 4K: 화면을 어둡게 하는 막은 화면 쪽(footage)에 같이 굽고, 글자는 overlay 에서만 */}
        {layer !== "overlay" ? <AbsoluteFill style={{ background: theme.scrim, opacity: scrimOpacity }} /> : null}
        {layer !== "footage" ? <Graphics {...props} /> : null}
      </AbsoluteFill>
      {scene.audioSrc ? <Audio src={scene.audioSrc} /> : null}
    </AbsoluteFill>
  );
};
