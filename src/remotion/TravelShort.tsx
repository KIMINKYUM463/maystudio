import {
  linearTiming,
  TransitionSeries,
  type TransitionPresentation,
} from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import { LiteContext } from "./lite";
import { coverVars } from "./text-adjust";
import React, { useEffect, useState } from "react";
import { Video } from "@remotion/media";
import { AbsoluteFill, Img, Sequence, Series, useDelayRender } from "remotion";
import { LayerContext } from "./layer";
import {
  carouselSlides,
  TRANSITION_FRAMES,
  type CarouselProps,
  type VideoProps,
} from "../lib/video/props";
import { CoverLogo,
  Caption,
  CameraImage,
  CornerAdLabel,
  Logo,
  Overlay,
  Pill,
  usePremountFrames,
  PriceBadge,
  SAFE_TOP,
} from "./components";
import { COVERS } from "./covers";
import { MotionLayer, MusicLayer, ReviewQuoteLayer, SoundEffects } from "./motion";
import { ensureFonts } from "./fonts";
import { SceneView } from "./SceneView";
import { FONT, fontChoicesFor, themeFor, type Theme } from "./theme";

type AnyPresentation = TransitionPresentation<Record<string, unknown>>;

function presentationFor(theme: Theme): AnyPresentation {
  if (theme.transition === "slide")
    return slide({ direction: "from-right" }) as AnyPresentation;
  if (theme.transition === "wipe")
    return wipe({ direction: "from-left" }) as AnyPresentation;
  return fade() as AnyPresentation;
}

function useFonts(style: VideoProps["style"]): boolean {
  const key = fontChoicesFor(style).join("|");
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading fonts"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    ensureFonts(...key.split("|"))
      .then(() => {
        setReady(true);
        continueRender(handle);
      })
      .catch((err) => cancelRender(err));
  }, [handle, continueRender, cancelRender, key]);
  return ready;
}

const Blank: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "#000" }} />
);

/** 휴대폰 미리보기(lite)에서는 무거운 효과를 빼도록 아래 컴포넌트들에 알린다 (메이 12/13 아이폰 미리보기 재생 시 탭 꺼짐). */
export const TravelShort: React.FC<VideoProps> = (props) => (
  <LiteContext.Provider value={Boolean(props.lite)}>
    <LayerContext.Provider value={props.layer ?? "all"}>
      <TravelShortBody {...props} />
    </LayerContext.Provider>
  </LiteContext.Provider>
);

const TravelShortBody: React.FC<VideoProps> = (props) => {
  const { scenes, style, product, bgmSrc, logoSrc } = props;
  const fontsReady = useFonts(props.style);
  const premountFor = usePremountFrames();
  const theme = themeFor(style);
  if (!fontsReady) return <Blank />;
  const views = scenes.map((scene) => (
    <SceneView
      key={scene.id}
      scene={scene}
      style={style}
      product={product}
      theme={theme}
    />
  ));
  // Footage + per-scene graphics live inside each SceneView; Overlay is global motion graphics on top.
  const layer = props.layer ?? "all";
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {/* 4K overlay: Vmake 로 키운 4K 화면을 밑에 깔고(소리 없음) 그 위에 자막·글자만 그린다 */}
      {layer === "overlay" && props.bgVideoSrc ? <Video src={props.bgVideoSrc} muted style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover" }} /> : null}
      {theme.transition === "cut" ? (
        <Series>
          {scenes.map((scene, i) => (
            <Series.Sequence
              key={scene.id}
              durationInFrames={scene.durationInFrames}
              premountFor={premountFor}
            >
              {views[i]}
            </Series.Sequence>
          ))}
        </Series>
      ) : (
        <TransitionSeries>
          {scenes.map((scene, i) => (
            <React.Fragment key={scene.id}>
              {i > 0 ? (
                <TransitionSeries.Transition
                  presentation={presentationFor(theme)}
                  timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
                />
              ) : null}
              <TransitionSeries.Sequence
                durationInFrames={scene.durationInFrames}
                premountFor={premountFor}
              >
                {views[i]}
              </TransitionSeries.Sequence>
            </React.Fragment>
          ))}
        </TransitionSeries>
      )}
      <MusicLayer style={style} bgmSrc={bgmSrc} scenes={scenes} />
      <SoundEffects style={style} scenes={scenes} />
      {layer !== "footage" ? (
        <>
          <MotionLayer style={style} scenes={scenes} product={product} />
          <ReviewQuoteLayer style={style} scenes={scenes} product={product} />
          <Overlay style={style} theme={theme} logoSrc={logoSrc} />
        </>
      ) : null}
      {style.coverInVideo && layer !== "footage" ? (
        <Sequence durationInFrames={1}>
          <Thumbnail {...props} />
        </Sequence>
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * Measured on the benchmark reels' grid: heavy gothic, white with a thick black outline, two lines
 * that lead with a number ("맨몸으로 가는 4만원대 캠핑장"), so it reads at grid-thumbnail size.
 */
const coverTheme = (theme: Theme): Theme => ({
  ...theme,
  captionFont: FONT.display,
  captionWeight: 400,
  strokeWidth: 14,
  letterSpacing: "-0.01em",
  textShadow: "0 6px 18px rgba(0,0,0,0.35)",
});

/** Benchmark reel cover: logo top-left, a bold two-line hook at ~36% height (inside the 3:4 grid crop). */
const ReviewCover: React.FC<{
  imageSrc: string | null;
  text: string;
  props: VideoProps;
  theme: Theme;
}> = ({ imageSrc, text, props, theme }) => {
  // Covers carry no punctuation ("남해 호텔, 해외 아니에요" → "남해 호텔 해외 아니에요").
  const coverText = text.replace(/,|\.(?!\d)/g, ""); // keeps "9.5점"
  const longest = Math.max(
    ...coverText.split("\n").map((l) => l.replace(/\s/g, "").length),
  );
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <CameraImage
        src={imageSrc}
        camera="push-in"
        intensity={0}
        accent={props.style.accentColor}
        durationInFrames={1}
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0) 45%)",
        }}
      />
      <CoverLogo style={props.style} src={props.logoSrc}><Logo src={props.logoSrc} top={290} scale={props.style.logoScale} /></CoverLogo>
      <div
        style={{
          position: "absolute",
          top: "36%",
          width: "100%",
          padding: "0 56px",
          transform: "translateY(-50%)",
        }}
      >
        {/* Two lines of up to 8 characters fit the 3:4 grid crop at 128px; longer lines step down to 104px. */}
        <Caption
          text={coverText}
          theme={coverTheme(theme)}
          size={longest > 8 ? 104 : 128}
          accent={props.style.accentColor}
          animate={false}
          // 메이 12/10 「자동은 줄간격 조금 줄여줘」: 1.22 → 1.08
          lineHeight={1.08}
        />
      </div>
    </AbsoluteFill>
  );
};

/** Reels cover image: first scene, static caption, price badge. */
export const Thumbnail: React.FC<VideoProps> = (props) => (
  // 썸네일 글자 조절 (메이 12/28): 템플릿 글자가 var(--c?) 로 읽는다
  <AbsoluteFill style={coverVars(props.style.coverAdjust)}>
    <ThumbnailBody {...props} />
  </AbsoluteFill>
);

const ThumbnailBody: React.FC<VideoProps> = (props) => {
  const { scenes, style, product } = props;
  const fontsReady = useFonts(props.style);
  const theme = themeFor(style);
  const hook = scenes.find((s) => s.kind === "hook") ?? scenes[0];
  if (!fontsReady || !hook) return <Blank />;
  const imageSrc = props.coverSrc ?? hook.shots[0]?.imageSrc ?? null;
  // 정보 카드·가격 강조·감성 프레임·위아래 분할 were removed from the picker (메이 12/10); old projects show 자동.
  const template = ["card", "price", "frame", "split"].includes(style.coverTemplate) ? "auto" : style.coverTemplate;
  if (template !== "auto") {
    const Cover = COVERS[template];
    return <Cover imageSrc={imageSrc} text={hook.caption} props={props} />;
  }
  if (theme.overlay === "corner")
    return (
      <ReviewCover
        imageSrc={imageSrc}
        text={hook.caption}
        props={props}
        theme={theme}
      />
    );
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <CameraImage
        src={imageSrc}
        camera="push-in"
        intensity={0}
        accent={style.accentColor}
        durationInFrames={1}
      />
      <AbsoluteFill style={{ background: theme.scrim }} />
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 80% 40% at 50% 50%, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          gap: 40,
          padding: `${SAFE_TOP}px 70px`,
        }}
      >
        <Caption
          text={hook.caption}
          theme={theme}
          size={theme.captionSize.hook + 8}
          accent={style.accentColor}
          animate={false}
        />
        {product.region ? (
          <Pill background="rgba(0,0,0,0.45)" size={40}>
            📍 {product.region}
          </Pill>
        ) : null}
        {style.showPriceBadge ? (
          <PriceBadge
            product={product}
            accent={style.accentColor}
            animate={false}
          />
        ) : null}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const SLIDE_SHADOW = "0 0 8px rgba(0,0,0,0.45), 0 2px 10px rgba(0,0,0,0.5)";

/**
 * One 4:5 carousel slide, laid out like the benchmark: cover = dark bottom gradient, "*" and a bold
 * two-line hook; story slides = 2~3 lines of plain white text; the rest are photo-only.
 */
export const CarouselSlideStill: React.FC<CarouselProps> = (props) => {
  const fontsReady = useFonts(props.style);
  const slide = carouselSlides(props)[props.slideIndex];
  if (!fontsReady || !slide) return <Blank />;
  const { style } = props;
  const isCover = slide.variant === "cover";
  const textTop =
    style.captionPosition === "top"
      ? "14%"
      : style.captionPosition === "center"
        ? "50%"
        : "74%";
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {slide.imageSrc ? (
        <Img
          src={slide.imageSrc}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <CameraImage
          src={null}
          camera="push-in"
          intensity={0}
          accent={style.accentColor}
          durationInFrames={1}
        />
      )}
      {isCover ? (
        <AbsoluteFill
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(0,0,0,0.7) 100%)",
          }}
        />
      ) : null}
      <Logo src={props.logoSrc} height={120} top={40} left={40} scale={props.style.logoScale} />
      {style.showAdLabel ? <CornerAdLabel top={48} size={26} /> : null}
      {slide.text ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            padding: "0 70px",
            ...(isCover
              ? { bottom: 110 }
              : { top: textTop, transform: "translateY(-50%)" }),
            color: "#fff",
            textAlign: "center",
            fontFamily: FONT.sans,
            fontWeight: isCover ? 800 : 700,
            fontSize: isCover ? 74 : 54,
            lineHeight: 1.32,
            letterSpacing: "-0.02em",
            wordBreak: "keep-all",
            whiteSpace: "pre-line",
            textShadow: SLIDE_SHADOW,
          }}
        >
          {isCover ? (
            <div style={{ fontSize: 48, lineHeight: 1, marginBottom: 18 }}>
              *
            </div>
          ) : null}
          {slide.text}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
