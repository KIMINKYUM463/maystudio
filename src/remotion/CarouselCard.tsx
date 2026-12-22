import React, { useEffect, useState } from "react";
import { Video } from "@remotion/media";
import { AbsoluteFill, Img, useDelayRender, useVideoConfig } from "remotion";
import { CHANNEL_LOGO_OPACITY, GeminiSpotLogo, Logo, MayAdLabel } from "./components";
import { ensureFonts } from "./fonts";
import { FONT } from "./theme";
import { fontFamilyFor } from "./font-choices";
import { CLIP_ASPECT, coverBox } from "../lib/carousel";

/**
 * 캐러셀 탭의 한 장 (메이 12/22, 황토방 테스트 카드 모양): 사진·클립 한 개 위에 2줄 큰 글씨.
 * 탭의 미리보기(Player)와 저장 렌더(scripts/render-carousel.ts)가 같은 컴포넌트를 써서 보이는 대로 저장된다.
 */
export type CarouselCardProps = {
  imageSrc: string | null;
  videoSrc: string | null;
  media: "image" | "frame" | "video";
  clipAt: number;
  lines: string[];
  textY: number;
  focusY: number;
  focusX?: number;
  zoom?: number;
  /** 사진 가로/세로 비율 (모르면 예전처럼 object-fit 으로) */
  imageAspect?: number;
  cover: boolean;
  accent: string;
  logoSrc: string | null;
  logoScale?: number;
  /**
   * 스타일 단계에서 정한 로고 자리 (메이 12/22 「스타일에서 설정한 위치와 크기」): 릴스(1080×1920)와 같은 자리·크기.
   * 가로는 같은 px, 세로 옮김은 캐러셀 높이 비율로 줄인다.
   */
  /** 캐러셀 전용 로고 자리 (있으면 이것만 씀) */
  logoBox?: { x: number; y: number; scale: number };
  logoPlace?: { position: "top-left" | "gemini"; corner: "left" | "right"; offsetX: number; offsetY: number };
  showAdLabel: boolean;
  /** 글자 모양 (없으면 기본) */
  font?: string;
  textScale?: number;
  textWidth?: number;
  tracking?: number;
  leading?: number;
  /** 글로우 세기 (0 = 없음) · 색 */
  glow?: number;
  /** 같은 묶음(표지 / 본문 전체)에서 가장 긴 줄의 글자 수: 이 길이가 한 줄에 들어가는 크기로 모든 장을 똑같이 맞춘다 */
  fitChars?: number;
  glowColor?: string;
  /** 글자 테두리 두께(px, 0 = 없음) · 색 */
  stroke?: number;
  strokeColor?: string;
};

/** 글자가 못 들어가는 위·아래 여백 비율 */
export const TEXT_SAFE = 0.15;

export const CAROUSEL_CARD_FPS = 30;

function useFontsReady(font: string): boolean {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading fonts"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    ensureFonts(font)
      .then(() => setReady(true))
      .catch((err) => cancelRender(err));
  }, [cancelRender, font]);
  // 글자가 실제로 그려진 뒤에 「준비됨」을 알린다. 같이 부르면 웹판 브라우저 렌더가 글자 없는 화면을 찍었다(메이 12/22 웹판 표지 글자 빠짐).
  useEffect(() => {
    if (ready) continueRender(handle);
  }, [ready, handle, continueRender]);
  return ready;
}

function rgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, alpha))})`;
}

/**
 * 글씨 뒤 그림자: 얇은 테두리(늘 있음) + 글로우(퍼지는 빛, 세기 0이면 없음). 메이 12/22 「뒤에 글로우도 조절」.
 * 세기 1 = 예전 기본(진한 검은 그림자)과 비슷하게.
 */
export function textShadowFor(glow: number, color: string): string {
  // 테두리는 따로(-webkit-text-stroke) 그린다 (메이 12/22 「테두리도 넣고」). 글로우 색은 검정 고정(메이 12/22).
  if (glow <= 0) return "none";
  // 메이 12/22 「제일 진하게 해도 연해 보여」: 흐린 그림자 하나로는 퍼질수록 옅어진다 → 같은 그림자를 겹겹이 쌓아 진하게.
  // 세기가 클수록 겹 수(진하기)와 퍼짐(크기)이 같이 커진다. 300% = 거의 꽉 찬 덩어리.
  const g = glow;
  const spread = 0.8 + g * 0.5;
  const repeats = Math.max(1, Math.round(g * 3));
  const layers: string[] = [];
  for (let k = 0; k < repeats; k++) {
    for (const r of [4, 10, 20]) layers.push(`0 0 ${Math.round(r * spread)}px ${rgba(color, 0.9)}`);
  }
  layers.push(`0 4px ${Math.round(16 * spread)}px ${rgba(color, 0.8)}`);
  return layers.join(", ");
}

export const CarouselCard: React.FC<CarouselCardProps> = (props) => {
  const fontId = props.font ?? "paperlogy";
  const ready = useFontsReady(fontId);
  const textWidth = props.textWidth ?? 1;
  const { width, height } = useVideoConfig();
  const { imageSrc, videoSrc, media, clipAt, lines, textY, focusY, cover, accent } = props;
  const textYIn = Math.min(1 - TEXT_SAFE, Math.max(TEXT_SAFE, textY));
  const fit: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    objectPosition: `${Math.round((props.focusX ?? 0.5) * 100)}% ${Math.round(focusY * 100)}%`,
  };
  const useClip = media !== "image" && videoSrc;
  const aspect = useClip ? CLIP_ASPECT : props.imageAspect;
  const fx = props.focusX ?? 0.5;
  const zoom = Math.max(1, props.zoom ?? 1);
  // 비율을 알면 꽉 채운 크기에 확대를 곱하고, 남는 폭 안에서 위아래·좌우로 옮긴다
  const placed: React.CSSProperties | null = aspect
    ? (() => {
        const box = coverBox(width, height, aspect, zoom);
        return { position: "absolute", width: box.width, height: box.height, left: -box.overX * fx, top: -box.overY * focusY, maxWidth: "none", objectFit: "cover" };
      })()
    : null;
  // 확대는 고른 위치를 기준으로: 위아래·좌우 위치를 옮기면 확대된 사진 안에서 보이는 곳이 움직인다
  const zoomWrap: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    overflow: "hidden",
    transform: `scale(${Math.max(1, props.zoom ?? 1)})`,
    transformOrigin: `${Math.round((props.focusX ?? 0.5) * 100)}% ${Math.round(focusY * 100)}%`,
  };
  const shown = lines.map((l) => l.trim()).filter(Boolean);
  // 메이 12/22 「3장은 왜 글자 수에 따라 글자 크기가 달라져?」: 글자 수로 줄이지 않고 장마다 같은 크기(표지 96px·본문 80px × 크기 막대).
  // 화면 밖으로 나갈 만큼 긴 줄일 때만 그 장을 줄인다 (본문 80% 크기면 15자까지 그대로).
  // 메이 12/22 「본문 크기를 조정해도 반영이 안 돼」: 가장 긴 줄에 맞춰 자동으로 줄이던 걸 없앤다. 크기 막대 값 그대로,
  // 모든 장 같은 크기. 화면보다 긴 줄만 다음 줄로 넘어간다 (넘어가면 크기를 조금 내리거나 문구를 줄이면 됨).
  const size = Math.floor((cover ? 96 : 80) * (props.textScale ?? 1));
  const lineBox = Math.round((width * 0.92) / textWidth);
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <div style={placed ? { position: "absolute", inset: 0, overflow: "hidden" } : zoomWrap}>
        {useClip ? (
          <Video src={videoSrc} trimBefore={Math.round(clipAt * CAROUSEL_CARD_FPS)} muted objectFit="cover" style={placed ?? fit} />
        ) : imageSrc ? (
          <Img src={imageSrc} style={placed ?? fit} />
        ) : null}
      </div>
      {props.logoSrc && props.logoBox ? (
        <Logo src={props.logoSrc} height={180} top={props.logoBox.y} left={props.logoBox.x} opacity={CHANNEL_LOGO_OPACITY} scale={props.logoBox.scale} />
      ) : props.logoSrc ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            transform: `translate(${props.logoPlace?.offsetX ?? 0}px, ${Math.round(((props.logoPlace?.offsetY ?? 0) * height) / 1920)}px)`,
          }}
        >
          {props.logoPlace?.position === "gemini" ? (
            <GeminiSpotLogo src={props.logoSrc} scale={props.logoScale} />
          ) : props.logoPlace?.corner === "right" ? (
            <Logo src={props.logoSrc} height={110} top={110} right={56} opacity={CHANNEL_LOGO_OPACITY} scale={props.logoScale} />
          ) : (
            <Logo src={props.logoSrc} height={180} top={100} left={80} opacity={CHANNEL_LOGO_OPACITY} scale={props.logoScale} />
          )}
        </div>
      ) : null}
      {/* 메이 12/22 「광고 표시는 메이 기본 스타일로」: 릴스와 같은 [광고] (얇은 글씨·반투명, 오른쪽 위) */}
      {props.showAdLabel ? <MayAdLabel /> : null}
      {ready && shown.length ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            // 메이 12/22 「글자 높이는 상하 15%까지 움직이지 않도록」: 글자 덩어리 위·아래 끝이 15%~85% 안에만 있게.
            // 맨 위(0.15)면 위 끝이 15%, 맨 아래(0.85)면 아래 끝이 85%에 붙는다.
            top: `${Math.round(textYIn * 1000) / 10}%`,
            transform: `translateY(-${Math.round(((textYIn - TEXT_SAFE) / (1 - 2 * TEXT_SAFE)) * 1000) / 10}%)`,
            padding: "0 50px",
            textAlign: "center",
            fontFamily: fontFamilyFor(fontId) ?? FONT.sans,
            fontWeight: 800,
            fontSize: size,
            lineHeight: props.leading ?? 1.28,
            letterSpacing: `${props.tracking ?? -0.03}em`,
            wordBreak: "keep-all",
            color: "#fff",
            textShadow: textShadowFor(props.glow ?? 1, props.glowColor ?? "#000000"),
            // 테두리: 두께의 2배로 그리고 글자를 위에 칠해 바깥쪽만 보이게
            WebkitTextStroke: (props.stroke ?? 4) > 0 ? `${(props.stroke ?? 4) * 2}px ${props.strokeColor ?? "#000000"}` : undefined,
            paintOrder: "stroke fill",
          }}
        >
          {shown.map((line, i) => (
            // 표지는 마지막 줄을 채널색으로 (황토방 표지 「1박 10만원대 황토방」)
            <div key={i} style={{ color: cover && i === shown.length - 1 && shown.length > 1 ? accent : "#fff" }}>
              <span
                style={{
                  display: "inline-block",
                  maxWidth: lineBox,
                  transform: `scaleX(${textWidth})`,
                  whiteSpace: "normal",
                  wordBreak: "keep-all",
                }}
              >
                {line}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
