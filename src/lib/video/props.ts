import { THEMES } from "../../remotion/theme";
import { quoteFromNotes } from "../review-quote";
import type { CameraMove, Product, Project, Scene, SceneKind, Style, TemplateId } from "../types";

export const FPS = 30;
export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;
/** Instagram feed carousel, 4:5. */
export const CAROUSEL_WIDTH = 1080;
export const CAROUSEL_HEIGHT = 1350;
export const TRANSITION_FRAMES = 9;

/** Hard-cut templates ("review") have no overlapping transitions. */
export function transitionFramesFor(template: TemplateId): number {
  return THEMES[template].transition === "cut" ? 0 : TRANSITION_FRAMES;
}
/** Silence kept after a narration line so it is not cut by the next transition. */
/** Breath after each line; TTS edge silence is trimmed at generation, so this is the whole gap. */
/** 메이 12/15: 「문장 사이 쉼」 조절은 화면에서 뺐다 — 예전에 바꿔 둔 값(style.sentenceGapSec)도 쓰지 않고 모두 이 값. */
export const NARRATION_TAIL_SEC = 0.08;

/** One cut inside a scene: the photo, plus its AI clip when one was uploaded. */
export type VideoShot = { imageSrc: string; videoSrc: string | null; videoSec?: number; /** clip starts on the photo: no lead trim */ full?: boolean; /** 「여기까지만 쓰기」 */ endSec?: number; /** 「여기부터 쓰기」 */ startSec?: number; /** 메이 12/27: 가로 사진을 세로로 자를 위치 (장면 사진 칸에서 민 자리, 0~1) + 사진 가로÷세로 */ crop?: { x: number; ratio: number } };

/** The clip length saved in its file name by saveVideoClip ("…-clip-xxxx-d4.03.mp4"). */
export function clipSecFromFile(file: string | undefined): number | undefined {
  const m = file ? /-d(\d+(?:\.\d+)?)\.[a-z0-9]+$/i.exec(file) : null;
  return m ? Number(m[1]) : undefined;
}

export type VideoScene = {
  id: string;
  kind: SceneKind;
  /** Played back to back across the scene; empty means a colour background. */
  shots: VideoShot[];
  caption: string;
  subCaption: string;
  /** Spoken line; subtitle templates show it chunk by chunk. */
  narration: string;
  camera: CameraMove;
  durationInFrames: number;
  audioSrc: string | null;
  /** Word start times in the narration clip (seconds); subtitles appear with the voice when present. */
  wordStarts?: number[];
  /** 자막 나누기·합치기 (words per chunk). */
  subtitleSplits?: number[];
};

export type VideoProduct = Pick<
  Product,
  "name" | "region" | "priceText" | "originalPriceText" | "rating" | "features" | "platform"
> & { reviewQuote: string };

export type VideoProps = {
  /** Phone preview only (never set for rendering): skips full-frame blur and color filters that crashed iPhone tabs (메이 12/13). */
  lite?: boolean;
  scenes: VideoScene[];
  style: Style;
  product: VideoProduct;
  bgmSrc: string | null;
  logoSrc: string | null;
  /** 커버 배경으로 고른 사진 (style.coverAssetId). 없으면 첫 장면 첫 사진. */
  coverSrc?: string | null;
  /** Every project photo in the user's order; carousel photo slides pick unused ones from here. */
  photos: string[];
};

export type CarouselSlide = { imageSrc: string | null; text: string; variant: "cover" | "text" | "photo" };
export type CarouselProps = VideoProps & { slideIndex: number };

/** Benchmark carousels: a cover, up to three story slides, then photo-only slides (3~6 in total). */
export const CAROUSEL_TEXT_SLIDES = 3;
export const CAROUSEL_MAX_SLIDES = 6;

/**
 * With narration, a scene lasts exactly as long as its voice plus the sentence gap — the script's planned length
 * used to win when longer and left dead air after the line (메이 12/10 「무음 구간 남은 곳도 있고」).
 */
export function sceneDurationSec(scene: Scene, useAudio: boolean, gapSec = NARRATION_TAIL_SEC): number {
  if (useAudio && scene.audioFile && scene.audioDurationSec) return Math.max(0.5, scene.audioDurationSec + gapSec);
  return scene.durationSec;
}

/**
 * Converts a stored project into composition props. `resolveFile` maps a
 * project-relative path (e.g. "assets/a.jpg") to a URL the renderer can load.
 */
export function buildVideoProps(project: Project, resolveFile: (file: string) => string): VideoProps {
  const assetsById = new Map(project.assets.map((a) => [a.id, a]));
  const useAudio = project.voice.provider !== "none";
  // 한 번 녹음(voiceJoin): scenes play their voice pieces back to back with no gap. Frames are counted on the running
  // total (no rounding drift), and every scene but the last also covers the transition overlap so the next voice piece
  // starts exactly when this one ends (메이 12/13).
  const overlap = transitionFramesFor(project.style.template);
  let joinedSec = 0;
  const joinedFrames = (scene: Scene, index: number): number | null => {
    if (!useAudio || !scene.voiceJoin || !scene.audioFile || !scene.audioDurationSec) return null;
    const from = Math.round(joinedSec * FPS);
    joinedSec += scene.audioDurationSec;
    const isLast = index === project.scenes.length - 1;
    const frames = Math.round(joinedSec * FPS) - from;
    return isLast ? frames + Math.round((NARRATION_TAIL_SEC) * FPS) : frames + overlap;
  };
  const scenes = project.scenes.map<VideoScene>((scene, index) => {
    const shots = [scene.assetId, ...scene.extraAssetIds].flatMap((assetId) => {
      const asset = assetId ? assetsById.get(assetId) : undefined;
      if (!asset) return [];
      return [{ imageSrc: resolveFile(asset.file), videoSrc: asset.videoFile ? resolveFile(asset.videoFile) : null, videoSec: clipSecFromFile(asset.videoFile), ...(asset.videoFile && /-full(-d\d|\.)/.test(asset.videoFile) ? { full: true } : {}), endSec: asset.videoFile && asset.clipEndSec ? asset.clipEndSec : undefined, startSec: asset.videoFile && asset.clipStartSec ? asset.clipStartSec : undefined, ...(typeof asset.focusX === "number" && asset.width && asset.height ? { crop: { x: asset.focusX, ratio: asset.width / asset.height } } : {}) }];
    });
    return {
      id: scene.id,
      kind: scene.kind,
      shots,
      caption: scene.caption,
      subCaption: scene.subCaption,
      narration: scene.narration,
      camera: scene.camera,
      durationInFrames:
        joinedFrames(scene, index) ??
        Math.round(sceneDurationSec(scene, useAudio, NARRATION_TAIL_SEC) * FPS) +
          // 메이 12/15 수강생(피시오디오) 「음성이 겹쳐서 들려」: 문장마다 따로 녹음한 목소리는 장면이 전환 길이(0.3초)만큼 겹치면서
          // 다음 문장이 앞 문장 끝을 덮었다(쉼 0.08초 < 전환 0.3초). 한 번 녹음처럼 마지막 장면 말고는 전환만큼 늘려 겹치지 않게.
          (useAudio && scene.audioFile && scene.audioDurationSec && index < project.scenes.length - 1 ? overlap : 0),
      audioSrc: useAudio && scene.audioFile ? resolveFile(scene.audioFile) : null,
      wordStarts: useAudio && scene.audioFile ? scene.wordStarts : undefined,
      subtitleSplits: scene.subtitleSplits,
    };
  });
  const { name, region, priceText, originalPriceText, rating, features, platform } = project.product;
  const reviewQuote = project.product.reviewQuote.trim() || quoteFromNotes(project.product.notes);
  return {
    scenes,
    style: project.style,
    // The place shows nowhere in the video unless the user turns it on (every template reads product.region).
    product: { name, region: project.style.showPlace ? region : "", priceText, originalPriceText, rating, features, platform, reviewQuote },
    bgmSrc: project.style.bgmFile ? resolveFile(project.style.bgmFile) : null,
    logoSrc: project.style.logoFile ? resolveFile(project.style.logoFile) : null,
    coverSrc: (() => {
      if (project.style.coverFrameFile) return resolveFile(project.style.coverFrameFile);
      const asset = project.style.coverAssetId ? assetsById.get(project.style.coverAssetId) : undefined;
      return asset?.file ? resolveFile(asset.file) : null;
    })(),
    photos: project.assets.map((a) => resolveFile(a.file)),
  };
}

/** TransitionSeries overlaps neighbours, so each transition shortens the total. */
export function totalDurationInFrames(
  scenes: Pick<VideoScene, "durationInFrames">[],
  transitionFrames = TRANSITION_FRAMES,
): number {
  if (scenes.length === 0) return FPS;
  const sum = scenes.reduce((acc, s) => acc + s.durationInFrames, 0);
  return Math.max(FPS, sum - transitionFrames * (scenes.length - 1));
}

export function videoDurationInFrames(props: Pick<VideoProps, "scenes" | "style">): number {
  return totalDurationInFrames(props.scenes, transitionFramesFor(props.style.template));
}

const TEXT_SLIDE_KINDS = new Set<SceneKind>(["feature", "romance"]);

export function carouselSlides({ scenes, photos }: Pick<VideoProps, "scenes" | "photos">): CarouselSlide[] {
  const hook = scenes.find((s) => s.kind === "hook") ?? scenes[0];
  if (!hook) return [];
  const slides: CarouselSlide[] = [{ imageSrc: hook.shots[0]?.imageSrc ?? null, text: hook.caption, variant: "cover" }];
  for (const scene of scenes) {
    if (slides.length > CAROUSEL_TEXT_SLIDES || !TEXT_SLIDE_KINDS.has(scene.kind) || !scene.shots[0]) continue;
    slides.push({ imageSrc: scene.shots[0].imageSrc, text: scene.caption, variant: "text" });
  }
  const used = new Set(slides.map((s) => s.imageSrc));
  for (const imageSrc of photos) {
    if (slides.length >= CAROUSEL_MAX_SLIDES) break;
    if (used.has(imageSrc)) continue;
    used.add(imageSrc);
    slides.push({ imageSrc, text: "", variant: "photo" });
  }
  return slides;
}

export function formatDuration(frames: number): string {
  return `${(frames / FPS).toFixed(1)}초`;
}
