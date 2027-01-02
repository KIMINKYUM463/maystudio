import React from "react";
import { Video } from "@remotion/media";
import { AbsoluteFill, Freeze, Img, interpolate, Sequence, spring, useCurrentFrame, useRemotionEnvironment, useVideoConfig } from "remotion";
import type { TimedChunk } from "../lib/script/subtitles";
import type { CameraMove, Style, TextAdjust } from "../lib/types";
import type { VideoProduct, VideoShot } from "../lib/video/props";
import { cameraTransform } from "./camera";
import { useLite } from "./lite";
import { fontFamilyFor } from "./font-choices";
import { glowShadow } from "./text-adjust";
import { FONT, themeFor, type Theme } from "./theme";

/** Instagram Reels overlays its UI here; keep text out of these bands. */
export const SAFE_TOP = 230;
export const SAFE_BOTTOM = 430;

/**
 * One look across mixed footage: listing photos come in flat and bright, AI clips come in punchier,
 * so photos are lifted and clips pulled back a little toward the same middle; a soft vignette ties both.
 */
export const GRADE = {
  photo: "saturate(1.12) contrast(1.06) brightness(1.01)",
  clip: "saturate(0.94) contrast(1.02) brightness(1.02)",
  vignette: "radial-gradient(ellipse 85% 70% at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.22) 100%)",
} as const;

export const CameraImage: React.FC<{
  src: string | null;
  camera: CameraMove;
  intensity: number;
  accent: string;
  durationInFrames: number;
  crop?: { x: number; ratio: number };
}> = ({ src, camera, intensity, accent, durationInFrames, crop }) => {
  const frame = useCurrentFrame();
  const lite = useLite();
  if (!src) {
    return (
      <AbsoluteFill
        style={{ background: `radial-gradient(circle at 30% 20%, ${accent} 0%, #1B2140 55%, #0B0E1C 100%)` }}
      />
    );
  }
  const { scale, x, y } = cameraTransform(camera, frame / Math.max(1, durationInFrames - 1), intensity);
  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#000" }}>
      {lite ? null : (
        <Img
          src={src}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            filter: "blur(40px) brightness(0.7)",
            transform: "scale(1.25)",
          }}
        />
      )}
      {/* 움직임은 화면 크기 칸에 주고, 사진은 그 안에서 자를 위치대로 놓는다 (넓힌 사진에 translate %를 주면 더 많이 흘러 가장자리가 보임) */}
      <AbsoluteFill style={{ transform: `scale(${scale}) translate(${x}%, ${y}%)`, willChange: "transform" }}>
        <Img
          src={src}
          style={{
            position: "absolute",
            ...cropBox(crop),
            filter: lite ? undefined : GRADE.photo,
          }}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/**
 * 가로 사진을 세로 화면에 놓는 자리 (메이 12/27: 장면 사진 칸에서 민 위치대로).
 * 웹 버전 렌더러는 objectPosition을 무시하므로(12/20 로고) 사진 폭을 키우고 left로 옮긴다. 위치가 없으면 예전처럼 가운데 cover.
 */
function cropBox(crop?: { x: number; ratio: number }): React.CSSProperties {
  const frame = 9 / 16;
  if (!crop || !(crop.ratio > frame + 0.02)) return { inset: 0, width: "100%", height: "100%", objectFit: "cover" };
  const k = crop.ratio / frame; // 사진 폭 ÷ 화면 폭
  const c = Math.min(1 - 0.5 / k, Math.max(0.5 / k, crop.x));
  return { top: 0, height: "100%", width: `${k * 100}%`, maxWidth: "none", left: `${(0.5 - c * k) * 100}%` };
}

/** Each quick cut moves differently so a run of photos doesn't feel like a slideshow. */
const CUT_CAMERAS: CameraMove[] = ["push-in", "pan-right", "pull-out", "pan-left", "drift", "tilt-up"];

type MediaProps = { camera: CameraMove; intensity: number; accent: string; durationInFrames: number };

/**
 * Footage only (layer 1). Replicate/Flow mp4 plays as the cut; without a clip the still
 * gets Ken Burns. Captions, badges, logo — motion graphics — live in SceneView above this
 * and are never turned off just because a clip exists.
 */
/** AI clips open on a still frame for ~0.5s, which reads as a stutter at every cut: start past it. */
export const CLIP_LEAD_TRIM_SEC = 0.5;
export const SEEDANCE_LEAD_TRIM_SEC = 0.2;

/**
 * Preview player: mount the next cut ~1s early so its clip/photo is loaded before it shows (else it stalls at every cut).
 * Rendering waits for each frame anyway, and premounting there only doubles the decoding work.
 */
export function usePremountFrames(): number {
  return useRemotionEnvironment().isPlayer ? 30 : 0;
}

/** Clips we make are 4s unless the file says otherwise; never play faster than this (메이 12/10: 최대 2배속). */
const DEFAULT_CLIP_SEC = 4;
const MAX_CLIP_SPEED = 2;
// 메이 12/16 「쓰는 구간이 대본 길이보다 짧으면 속도를 늦춰서 빈 칸이 없게」: 컷 길이에 맞춰 느리게 튼다(예전 1배 아래로는
// 안 늦추고 마지막 화면에서 멈췄다). 0.3배보다 더 늦춰야 할 만큼 짧으면 그때만 마지막 화면에서 멈춘다.
const MIN_CLIP_SPEED = 0.3;

const Shot: React.FC<MediaProps & { shot: VideoShot }> = ({ shot, ...media }) => {
  const { fps } = useVideoConfig();
  const lite = useLite();
  // Show the whole camera move: speed the clip up so what's left after the lead trim fits the cut (1x~2x).
  // 「여기까지만 쓰기」 (메이 12/11): a clip that warps halfway is used only up to endSec. Too short for the cut → it plays slower to
  // fill the cut (메이 12/16 「속도를 늦춰서 빈 칸이 없게」, down to 0.3x), never into the broken part.
  const clipSec = shot.videoSec ?? DEFAULT_CLIP_SEC;
  const endSec = shot.endSec ? Math.min(shot.endSec, clipSec) : clipSec;
  // Seedance clips: the first ~5 frames melt from the sharp photo into the video's own look (메이 12/14 「앞부분을 안
  // 자르니까 이상하게 변환」, measured on 20 clips) → skip 0.2s instead of Flow's 0.5s.
  const lead = shot.startSec
    ? Math.min(shot.startSec, endSec - 0.2)
    : shot.full
      ? SEEDANCE_LEAD_TRIM_SEC
      : shot.endSec && endSec < CLIP_LEAD_TRIM_SEC + 1
        ? 0
        : CLIP_LEAD_TRIM_SEC;
  const usable = Math.max(0.2, endSec - lead);
  const cutSec = media.durationInFrames / fps;
  // Seedance clips (2~3s, made to the cut's length) play at real speed (메이 12/14 「씨댄스가 너무 빠른 컷이 있네」): a longer
  // clip is just cut off at the shot's end instead of sped up to show the whole move.
  // 메이 12/14 「온천 리조트인데요 하고 왜 멈추지」 · 12/16: a shot longer than its clip plays it slower (down to 0.3x)
  // instead of stopping on the last frame.
  // 쇼핑숏폼: 끝 0.1초를 안 쓰느라 클립이 컷보다 살짝 짧아 매 컷 끝에 「마지막 화면 멈춤」(Freeze)이 들어갔고, 미리보기에선
  // 멈춤 화면용 영상을 새로 불러오느라 컷이 바뀔 때마다 깜박였다 (메이 12/28 「장면 전환마다 깜박거려」) → 모자란 만큼 살짝 느리게 틀어 채운다.
  const rate = shot.rate
    ? Math.min(shot.rate, Math.max(MIN_CLIP_SPEED, usable / Math.max(0.1, cutSec)))
    : shot.full
    ? Math.min(1, Math.max(MIN_CLIP_SPEED, usable / Math.max(0.1, cutSec)))
    : Math.min(MAX_CLIP_SPEED, Math.max(MIN_CLIP_SPEED, usable / Math.max(0.1, cutSec)));
  const playFrames = Math.max(1, Math.floor((usable / rate) * fps));
  // 0.3배로도 못 채우면 마지막 화면에서 멈춘다 (사진으로 돌아가거나 비지 않게)
  // 1프레임 모자란 건 반올림 차이라 멈춤을 넣지 않는다(넣으면 미리보기가 깜박인다)
  const hold = playFrames < media.durationInFrames - 1;
  const video = (
    <Video
      src={shot.videoSrc ?? ""}
      trimBefore={Math.round(lead * fps)}
      playbackRate={rate}
      muted
      // @remotion/media 의 <Video>는 style 의 objectFit 을 무시하고 기본 contain 으로 그린다 → 3:4 영상이 위아래 검은 띠로 나왔다
      // (메이 12/30 「앞에 두 개가 화면에 꽉 차지 않음」, 양 파우치 7·9번 컷). 꽉 채우기는 objectFit prop 으로 넘긴다.
      objectFit="cover"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        filter: lite || shot.rate ? undefined : GRADE.clip,
        transform: shotTransform(shot),
      }}
    />
  );
  return (
    <AbsoluteFill style={shot.frame ? { overflow: "hidden" } : undefined}>
      {/* 쇼핑숏폼 영상 컷은 밑그림(원본 표지)을 깔지 않는다: 다음 영상이 1~2프레임 늦게 뜰 때 엉뚱한 표지가 번쩍였다 → 앞 컷이 비쳐 보이게 */}
      {shot.rate && shot.videoSrc ? null : <CameraImage src={shot.imageSrc} {...media} intensity={shot.videoSrc ? 0 : media.intensity} crop={shot.crop} />}
      {shot.videoSrc ? (
        hold ? (
          <>
            <Sequence durationInFrames={playFrames} layout="none">
              {video}
            </Sequence>
            <Sequence from={playFrames} layout="none">
              <Freeze frame={playFrames - 1}>{video}</Freeze>
            </Sequence>
          </>
        ) : (
          video
        )
      ) : null}
      {shot.blurBoxes?.map(([x, y, w, h], i) => (
        // 무료 모자이크: 원본 글자 자리만 흐리게 (반전이면 자리도 뒤집는다)
        <div
          key={i}
          style={{
            position: "absolute",
            left: `${(shot.flip ? 1 - x - w : x) * 100}%`,
            top: `${y * 100}%`,
            width: `${w * 100}%`,
            height: `${h * 100}%`,
            backdropFilter: "blur(18px)",
            WebkitBackdropFilter: "blur(18px)",
            background: "rgba(0,0,0,0.08)",
            borderRadius: 8,
          }}
        />
      ))}
      {shot.rate ? null : <AbsoluteFill style={{ background: GRADE.vignette }} />}
    </AbsoluteFill>
  );
};

/** 쇼핑숏폼 컷 확대·위치 + 좌우 반전 (웹 렌더러는 objectPosition 을 무시하므로 transform 으로) */
export function shotTransform(shot: { flip?: boolean; frame?: { zoom: number; x: number; y: number } }): string | undefined {
  const parts: string[] = [];
  if (shot.frame) {
    const lim = (shot.frame.zoom - 1) / 2;
    const x = Math.min(lim, Math.max(-lim, shot.frame.x));
    const y = Math.min(lim, Math.max(-lim, shot.frame.y));
    parts.push(`translate(${(x * 100).toFixed(2)}%, ${(y * 100).toFixed(2)}%)`, `scale(${shot.frame.zoom})`);
  }
  if (shot.flip) parts.push("scaleX(-1)");
  return parts.length ? parts.join(" ") : undefined;
}

/**
 * Shots of one scene. With `cutFrames` (where each shot starts), cuts land where a subtitle phrase starts, so the
 * picture changes together with the subtitle (메이 12/10 「자막이랑 영상이랑 바뀌는 컷 전환이 안 맞는」); otherwise even split.
 */
export const SceneMedia: React.FC<MediaProps & { shots: VideoShot[]; cutFrames?: number[] }> = ({ shots, camera, durationInFrames, cutFrames, ...rest }) => {
  const premountFor = usePremountFrames();
  if (shots.length === 0) return <CameraImage src={null} camera={camera} durationInFrames={durationInFrames} {...rest} />;
  const per = Math.max(1, Math.floor(durationInFrames / shots.length));
  const starts = cutFrames && cutFrames.length === shots.length ? cutFrames : shots.map((_, i) => i * per);
  const start = Math.max(0, CUT_CAMERAS.indexOf(camera));
  return (
    <>
      {shots.map((shot, i) => {
        const from = starts[i];
        const length = Math.max(1, (i === shots.length - 1 ? durationInFrames : starts[i + 1]) - from);
        return (
          // 메이 12/17 「영상이 뚝뚝 끊겨」: 컷이 바뀔 때마다 다음 클립을 그제야 불러와 미리보기가 잠깐 멈췄다 → 1초 먼저 불러 둔다
          // 쇼핑숏폼: 앞 컷을 3프레임 더 남겨 둔다(밑에 깔림) — 다음 영상이 늦게 떠도 빈 화면 대신 앞 컷이 보이게 (메이 12/28 깜박임)
          <Sequence key={i} from={from} durationInFrames={length + (shot.rate && i < shots.length - 1 ? 3 : 0)} premountFor={premountFor}>
            <Shot
              shot={shot}
              camera={i === 0 ? camera : CUT_CAMERAS[(start + i) % CUT_CAMERAS.length]}
              durationInFrames={length}
              {...rest}
            />
          </Sequence>
        );
      })}
    </>
  );
};

export function useEntrance(delay = 0, bouncy = false): { opacity: number; translateY: number; scale: number } {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({
    frame: frame - delay,
    fps,
    config: bouncy ? { damping: 11, stiffness: 160, mass: 0.7 } : { damping: 200 },
    durationInFrames: bouncy ? undefined : 18,
  });
  return {
    opacity: interpolate(s, [0, 1], [0, 1], { extrapolateRight: "clamp" }),
    translateY: interpolate(s, [0, 1], [48, 0]),
    scale: bouncy ? interpolate(s, [0, 1], [0.7, 1]) : 1,
  };
}

const STATIC_ENTRANCE = { opacity: 1, translateY: 0, scale: 1 };

export const Caption: React.FC<{
  text: string;
  theme: Theme;
  size: number;
  accent: string;
  animate?: boolean;
  delay?: number;
  lineHeight?: number;
}> = ({ text, theme, size, accent, animate = true, delay = 0, lineHeight = 1.22 }) => {
  const animated = useEntrance(delay, theme.highlightAccent);
  const { opacity, translateY, scale } = animate ? animated : STATIC_ENTRANCE;
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  return (
    <div
      style={{
        opacity,
        transform: `translateY(${translateY}px) scale(${scale}) scaleX(var(--cw, 1)) skewX(var(--ck2, 0deg))`,
        fontFamily: theme.captionFont,
        fontWeight: theme.captionWeight,
        // 썸네일 글자 조절(--c? 변수, 메이 12/28)은 썸네일 안에서만 걸린다. 영상 장면에선 변수가 없어 원래 값.
        fontSize: `calc(${size}px * var(--cs, 1))`,
        lineHeight: `var(--cl, ${lineHeight})`,
        letterSpacing: `var(--ct, ${theme.letterSpacing ?? "normal"})`,
        color: theme.captionColor,
        textAlign: "center",
        textShadow: `var(--cg, ${theme.textShadow ?? "none"})`,
        wordBreak: "keep-all",
        overflowWrap: "break-word",
      }}
    >
      {lines.map((line, i) => {
        const highlight = theme.highlightAccent && lines.length > 1 && i === lines.length - 1;
        return (
          <div
            key={i}
            style={{
              color: highlight ? accent : undefined,
              WebkitTextStroke: `var(--ck, ${theme.strokeWidth ? `${theme.strokeWidth}px #111` : "0px transparent"})`,
              paintOrder: "stroke fill",
            }}
          >
            {line}
          </div>
        );
      })}
    </div>
  );
};

export const Pill: React.FC<{ children: React.ReactNode; background: string; color?: string; size?: number }> = ({
  children,
  background,
  color = "#fff",
  size = 36,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      padding: `${size * 0.35}px ${size * 0.8}px`,
      borderRadius: 999,
      background,
      color,
      fontFamily: FONT.sans,
      fontWeight: 700,
      fontSize: size,
      letterSpacing: "-0.01em",
      boxShadow: "0 8px 30px rgba(0,0,0,0.25)",
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </div>
);

export const PriceBadge: React.FC<{ product: VideoProduct; accent: string; animate?: boolean }> = ({
  product,
  accent,
  animate = true,
}) => {
  const animated = useEntrance(10, true);
  const { opacity, scale } = animate ? animated : STATIC_ENTRANCE;
  if (!product.priceText) return null;
  return (
    <div
      style={{
        opacity,
        transform: `rotate(-6deg) scale(${scale})`,
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "22px 40px",
        borderRadius: 28,
        background: accent,
        color: "#fff",
        fontFamily: FONT.sans,
        boxShadow: "0 18px 50px rgba(0,0,0,0.35)",
      }}
    >
      {product.originalPriceText ? (
        <div style={{ fontSize: 34, fontWeight: 600, opacity: 0.85, textDecoration: "line-through" }}>
          {product.originalPriceText}
        </div>
      ) : null}
      <div style={{ fontSize: 60, fontWeight: 900, letterSpacing: "-0.03em" }}>{product.priceText}</div>
    </div>
  );
};

const SOFT_SHADOW = "0 1px 6px rgba(0,0,0,0.55)";

/** 메이 12/15 「채널 로고는 올리면 불투명도 70%」→「90」: 영상 안 채널 로고(상단·하단). 커버 로고는 그대로 100%. */
export const CHANNEL_LOGO_OPACITY = 0.9;

export const Logo: React.FC<{ src: string | null; height?: number; top?: number; left?: number; right?: number; opacity?: number; scale?: number }> = ({
  src,
  height = 140,
  top = 70,
  left,
  right,
  opacity,
  scale = 1,
}) => {
  if (!src) return null;
  // 메이 12/17 수강생 「로고가 너무 크게 나와요」: 높이만 맞추면 가로로 긴 로고는 화면 반을 덮었다 → 크기 배율(style.logoScale) +
  // 가로는 높이의 2.5배 안(그 안에서 비율 그대로 줄임)
  const h = Math.round(height * scale);
  const onRight = right !== undefined;
  return (
    <Img
      src={src}
      style={{
        position: "absolute",
        top,
        left: left ?? (onRight ? undefined : 48),
        right,
        height: h,
        // 메이 12/20 수강생 「렌더링하니까 로고 위치가 달라졌대」: 가로 2.5h 칸에 objectPosition 「왼쪽 위」로 붙였는데,
        // 웹 버전 렌더러(@remotion/web-renderer)는 objectPosition을 무시하고 칸 가운데에 그린다 → 네모난 로고가 0.75h만큼
        // 오른쪽으로 밀렸다. 칸을 로고 크기 그대로(width auto) 두면 가운데·왼쪽 위가 같은 자리라 미리보기와 결과가 같다.
        width: "auto",
        maxWidth: Math.round(h * 2.5),
        objectFit: "contain",
        opacity,
        filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.35))",
      }}
    />
  );
};

/**
 * 오른쪽 아래 로고 (메이 12/15 「하단도 우 80 아래 100」): 높이 180이면 가운데가 약 (890, 1730)이라
 * Flow(제미나이) 무료 계정 결과의 ✦ 워터마크(가운데 약 897, 1736 · 72×77)를 덮는다.
 */
export const GeminiSpotLogo: React.FC<{ src: string | null; height?: number; scale?: number }> = ({ src, height = 180, scale = 1 }) =>
  src ? (
    <Img
      src={src}
      style={{
        position: "absolute",
        right: 80,
        bottom: 100,
        height,
        width: "auto",
        maxWidth: height * 2.5,
        objectFit: "contain",
        // 크기를 바꿔도 로고 가운데는 워터마크 자리에 그대로 (메이 12/17)
        transform: `scale(${Math.max(0.6, scale)})`,
        transformOrigin: "center",
        opacity: CHANNEL_LOGO_OPACITY,
        filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.35))",
      }}
    />
  ) : null;

/** 영상 안 채널 로고 (상단 = 테마에 따라 왼쪽 위 또는 오른쪽 위, 하단 = 워터마크 자리) + 위치 슬라이더. */
export const VideoChannelLogo: React.FC<{ style: Style; theme: Theme; src: string | null }> = ({ style, theme, src }) => (
  <ChannelLogo
    style={style}
    src={src}
    corner={
      theme.overlay === "corner" ? (
        <Logo src={src} height={180} top={100} left={80} opacity={CHANNEL_LOGO_OPACITY} scale={style.logoScale} />
      ) : (
        <Logo src={src} height={110} top={110} right={56} opacity={CHANNEL_LOGO_OPACITY} scale={style.logoScale} />
      )
    }
  />
);

/**
 * 커버(썸네일) 로고. 메이 12/18 「상단에 있다가 몇 초 후 설정한 위치로 이동해」: 영상 첫 프레임이 커버라 커버 자리(위 290)에
 * 로고가 있다가 영상이 시작되면 옮긴 자리로 튀었다 → 위치를 옮겼으면 커버도 영상과 같은 자리·크기로 그린다.
 */
export const CoverLogo: React.FC<{ style: Style; src: string | null; children: React.ReactNode }> = ({ style, src, children }) =>
  style.logoOffCover ? null : style.logoOffsetX || style.logoOffsetY ? <VideoChannelLogo style={style} theme={themeFor(style)} src={src} /> : <>{children}</>;

const ChannelLogo: React.FC<{ style: Style; src: string | null; corner: React.ReactNode }> = ({ style, src, corner }) => {
  const logo = style.logoPosition === "gemini" ? <GeminiSpotLogo src={src} scale={style.logoScale} /> : <>{corner}</>;
  // 메이 12/18 「위아래·좌우 슬라이더」: 고른 자리(상단·하단)에서 슬라이더만큼 옮긴다.
  const x = style.logoOffsetX ?? 0;
  const y = style.logoOffsetY ?? 0;
  if (!x && !y) return logo;
  return <div style={{ position: "absolute", inset: 0, transform: `translate(${x}px, ${y}px)` }}>{logo}</div>;
};

/** 메이 스타일 "[광고]": Pretendard Light 53px, 50% white, centred at (980, 87); never on the cover frame. */
export const MayAdLabel: React.FC<{ left?: boolean }> = ({ left }) => (
  <div
    style={{
      position: "absolute",
      // 왼쪽 위는 오른쪽 위와 좌우 대칭 (1080 − 980 = 100)
      left: left ? 100 : 980,
      top: 87,
      transform: "translate(-50%, -50%)",
      fontFamily: FONT.sans,
      fontWeight: 300,
      fontSize: 53,
      color: "rgba(255,255,255,0.5)",
      whiteSpace: "nowrap",
    }}
  >
    [광고]
  </div>
);

/** Benchmark-style small "(광고)" in the top-right corner. */
/** Design review: at 86px it sat under the Reels camera icon and vanished on bright photos. */
export const CornerAdLabel: React.FC<{ top?: number; size?: number }> = ({ top = 200, size = 36 }) => (
  <div
    style={{
      position: "absolute",
      top,
      right: 56,
      fontFamily: FONT.sans,
      fontWeight: 700,
      fontSize: size,
      color: "#fff",
      background: "rgba(0,0,0,0.35)",
      padding: "4px 12px",
      borderRadius: 8,
      textShadow: SOFT_SHADOW,
    }}
  >
    (광고)
  </div>
);

/** One spoken phrase at a time, hard-switched like the benchmark (no entrance animation). */
/** "1인당 3만원대" → ["1인당 ", "3만원대"]: numbers with their unit, for the accent highlight. */
const NUMBER = /(\d[\d.,]*\s?(?:만원대|만원|천원|원|점|분|시간|km|개|박|인|%)?)/;

export const Subtitles: React.FC<{
  chunks: TimedChunk[];
  font: string;
  size: number;
  centerY: number;
  stroke?: number;
  /** Motion graphics on: numbers in the accent colour and a quick pop as each phrase appears. */
  accent?: string;
  /** 메이 스타일: exact CSS values (weight, letter-spacing, black outline + glow, no band, one line). */
  may?: { weight: number; letterSpacing: number; shadow: string; strokeColor?: string };
  /** 자막 글자 조절 (메이 12/28): 비어 있는 값은 원래 모양 */
  adjust?: TextAdjust;
  /** 두께 숫자 (가변 글꼴만, 메이 12/28) */
  weight?: number;
}> = ({ chunks, font, size, centerY, stroke = 0, accent, may, adjust, weight }) => {
  const frame = useCurrentFrame();
  const current = chunks.find((c) => frame >= c.from && frame < c.from + c.durationInFrames);
  if (!current) return null;
  // Benchmark subtitles carry no punctuation ("경남 남해," → "경남 남해").
  const text = current.text.replace(/[,.]+$/, "");
  const pop = accent ? interpolate(frame - current.from, [0, 4], [0.9, 1], { extrapolateRight: "clamp" }) : 1;
  return (
    <AbsoluteFill style={{ alignItems: "center", pointerEvents: "none" }}>
      {/* Soft band behind the subtitle line so it reads over bright skies and busy foliage.
          테두리 자막은 테두리로 충분해서 띠를 뺀다 (메이 12/28 「배경에 글로우가 들어가 있는 거 같아」). */}
      {may || stroke ? null : (
        <AbsoluteFill
          style={{
            background: `linear-gradient(180deg, transparent ${(centerY - 0.12) * 100}%, rgba(0,0,0,0.22) ${centerY * 100}%, transparent ${(centerY + 0.12) * 100}%)`,
          }}
        />
      )}
      <div
        style={{
          position: "absolute",
          top: `${centerY * 100}%`,
          transform: `translateY(-50%) scale(${pop}) scaleX(${adjust?.textWidth ?? 1}) skewX(${-(adjust?.slant ?? 0)}deg)`,
          padding: "0 60px",
          fontFamily: font,
          fontWeight: weight ?? (may ? may.weight : stroke ? 400 : 800),
          fontSize: Math.round(size * (adjust?.textScale ?? 1)),
          lineHeight: adjust?.leading ?? 1.25,
          letterSpacing: adjust?.tracking != null ? `${adjust.tracking}em` : may ? may.letterSpacing : undefined,
          whiteSpace: may ? "nowrap" : undefined,
          color: "#fff",
          textAlign: "center",
          wordBreak: "keep-all",
          // Stroke is centred on the outline, so 28px draws 14px outside once paint-order puts it behind the fill.
          WebkitTextStroke:
            adjust?.stroke != null
              ? adjust.stroke > 0
                ? // 메이 스타일은 원래 테두리 색이 투명이라, 테두리 바를 올리면 검정으로 (메이 12/28 「테두리가 적용이 안 돼」)
                  `${adjust.stroke * 2}px ${may?.strokeColor && may.strokeColor !== "transparent" ? may.strokeColor : "#000"}`
                : undefined
              : may
                ? `${stroke}px ${may.strokeColor ?? "#000"}`
                : stroke
                  ? `${stroke}px #111`
                  : "3px rgba(0,0,0,0.55)",
          paintOrder: "stroke fill",
          textShadow:
            adjust?.glow != null
              ? glowShadow(adjust.glow)
              : may
                ? may.shadow
                : stroke
                  ? "0 6px 0 rgba(0,0,0,0.5)"
                  : "0 2px 3px rgba(0,0,0,0.95), 0 0 14px rgba(0,0,0,0.75), 0 0 36px rgba(0,0,0,0.45)",
        }}
      >
        {accent
          ? text.split(NUMBER).map((part, i) => (i % 2 ? <span key={i} style={{ color: accent }}>{part}</span> : part))
          : text}
      </div>
    </AbsoluteFill>
  );
};

/** 워터마크 「가로 가득」 (메이 12/28): 글꼴로 글자 폭을 재서 화면 폭(양옆 40px 남김)에 맞는 크기. */
function watermarkFitSize(text: string, family: string, weight: number): number | null {
  if (typeof document === "undefined") return null;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  ctx.font = `${weight} 100px "${family}"`;
  const w = ctx.measureText(text).width;
  return w > 0 ? Math.min(600, Math.floor((100 * 1000) / w)) : null;
}

export const Overlay: React.FC<{ style: Style; theme: Theme; logoSrc: string | null }> = ({ style, theme, logoSrc }) =>
  theme.overlay === "corner" ? (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {/* 메이 12/15 「원래 자리도 다시」: 허지니 영상처럼 왼쪽 위, 화면 폭 약 20% (1080 기준 x 80 · y 100), 크기는 오른쪽 아래와 같은 높이 180 (메이 12/15 「높이를 180으로」). */}
      <ChannelLogo style={style} src={logoSrc} corner={<Logo src={logoSrc} height={180} top={100} left={80} opacity={CHANNEL_LOGO_OPACITY} scale={style.logoScale} />} />
      {/* 메이 12/15 「광고는 모두 메이스타일 광고 위치·크기·글자체로 통일」: 자막 스타일과 상관없이 [광고]. */}
      {style.showAdLabel ? <MayAdLabel /> : null}
      {style.showAdLabelLeft ? <MayAdLabel left /> : null}
      {style.watermark ? (
        <div
          style={{
            // 메이 12/10 「더 아래로 · 조금 더 크게」: 58% → 70%, 40 → 56px.
            position: "absolute",
            top: `${(style.watermarkY ?? 0.7) * 100}%`,
            width: "100%",
            textAlign: "center",
            // 메이 12/28 「워터마크도 위치·글자체·불투명도」
            fontFamily: (style.watermarkFont && fontFamilyFor(style.watermarkFont)) || FONT.sans,
            fontWeight: style.watermarkFont && style.watermarkFont !== "pretendard" ? 400 : 600,
            fontSize:
              (style.watermarkFit &&
                watermarkFitSize(
                  style.watermark,
                  (style.watermarkFont && fontFamilyFor(style.watermarkFont)) || FONT.sans,
                  style.watermarkFont && style.watermarkFont !== "pretendard" ? 400 : 600,
                )) ||
              (style.watermarkSize ?? 56),
            // 가로 가득일 때만 글자 가운데를 위치에 맞춤 (아니면 예전 자리 그대로)
            ...(style.watermarkFit ? { lineHeight: 1, transform: "translateY(-50%)", whiteSpace: "nowrap" as const } : {}),
            color: `rgba(255,255,255,${style.watermarkOpacity ?? 0.3})`,
          }}
        >
          {style.watermark}
        </div>
      ) : null}
    </AbsoluteFill>
  ) : (
    <PillOverlay style={style} logoSrc={logoSrc} />
  );

const PillOverlay: React.FC<{ style: Style; logoSrc: string | null }> = ({ style, logoSrc }) => (
  <AbsoluteFill style={{ pointerEvents: "none" }}>
    <ChannelLogo style={style} src={logoSrc} corner={<Logo src={logoSrc} height={110} top={110} right={56} opacity={CHANNEL_LOGO_OPACITY} scale={style.logoScale} />} />
    {style.showAdLabel ? <MayAdLabel /> : null}
      {style.showAdLabelLeft ? <MayAdLabel left /> : null}
    {style.watermark ? (
      <div
        style={{
          position: "absolute",
          right: 56,
          ...(style.watermarkY != null ? { top: `${style.watermarkY * 100}%` } : { bottom: SAFE_BOTTOM - 70 }),
          fontFamily: (style.watermarkFont && fontFamilyFor(style.watermarkFont)) || FONT.sans,
          fontWeight: style.watermarkFont && style.watermarkFont !== "pretendard" ? 400 : 700,
          fontSize: Math.round(((style.watermarkSize ?? 56) * 34) / 56),
          color: `rgba(255,255,255,${style.watermarkOpacity ?? 0.75})`,
          textShadow: "0 2px 10px rgba(0,0,0,0.6)",
        }}
      >
        {style.watermark}
      </div>
    ) : null}
  </AbsoluteFill>
);
