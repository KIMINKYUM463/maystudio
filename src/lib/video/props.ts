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
export type VideoShot = {
  imageSrc: string;
  videoSrc: string | null;
  videoSec?: number;
  /** clip starts on the photo: no lead trim */
  full?: boolean;
  /** 「여기까지만 쓰기」 */
  endSec?: number;
  /** 「여기부터 쓰기」 */
  startSec?: number;
  /** 쇼핑숏폼: 실제 영상 소스 — 이 배속 그대로(맞추려고 빨리 틀지 않음), 색 보정·비네트 없음 */
  rate?: number;
  /** 좌우 반전 */
  flip?: boolean;
  /** 쇼핑숏폼 컷 확대·위치 (zoom 1~3, x·y = 화면 비율 이동) */
  frame?: { zoom: number; x: number; y: number };
  /** 메이 12/27: 가로 사진을 세로로 자를 위치 (장면 사진 칸에서 민 자리, 0~1) + 사진 가로÷세로 */
  crop?: { x: number; ratio: number };
  /** 원본 글자 가리기 (화면 비율 x,y,w,h) */
  blurBoxes?: Array<[number, number, number, number]>;
};

/**
 * 쇼핑숏폼 썸네일 문구 (메이 12/28 「썸네일 안 골라도 문구 첫 후보로」): 썸네일 문구를 안 골랐고 첫 칸 글이 비었거나
 * 대본 첫 문장 그대로면 썸네일 문구 1번 후보(「|」 = 줄바꿈)를 쓴다. 직접 고친 문구는 그대로.
 */
function shopCoverCaption(project: Project, scene: Scene): string {
  const shop = project.shop;
  const first = shop?.thumbTexts[0];
  if (!shop || shop.thumbPick !== null || !first) return scene.caption;
  const cap = scene.caption.trim();
  const untouched = !cap || scene.narration.replace(/\s+/g, "").startsWith(cap.replace(/\s+/g, ""));
  return untouched ? first.split("|").map((l) => l.trim()).join("\n").slice(0, 60) : scene.caption;
}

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
  /** 쇼핑숏폼: 컷 i 가 시작하는 자막 줄 번호 (자막이 바뀔 때만 컷이 바뀐다) */
  cutChunks?: number[];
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
  /** 4K 화질 올리기(메이 12/28): footage = 자막·글자 없이 화면만 · overlay = bgVideoSrc(4K 화면) 위에 자막·글자만 */
  layer?: "footage" | "overlay";
  bgVideoSrc?: string | null;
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
  const shop = project.shop;
  const shopSources = new Map((shop?.sources ?? []).map((src) => [src.id, src]));
  const shopShots = (sceneId: string): { shots: VideoShot[]; cutChunks: number[] } | null => {
    const cuts = shop?.cuts.filter((c) => c.sceneId === sceneId) ?? [];
    if (!cuts.length) return null;
    const shots = cuts.flatMap<VideoShot>((c) => {
      const src = shopSources.get(c.sourceId);
      if (!src?.file) return [];
      const scene = src.scenes.find((sc) => sc.id === c.clipId.split("~")[0]);
      // Vmake 로 지운 컷은 지운 구간 파일을 처음부터 쓴다. 지우기 전·그대로 두기는 원본 그대로(키트 ⑨).
      // 흐린 칸(제미나이가 짐작한 글자 자리)은 자리가 엉뚱해서 뺐다 (메이 12/27 「블러가 제대로 들어간 것도 아니고 저게 왜 있어?」).
      const erased = shop?.textMode === "vmake" && c.erasedFile ? c : null;
      const span = c.clipEnd - c.clipStart;
      return [
        {
          // 지운 컷은 지운 영상의 첫 화면 사진(글자 없음)을, 아니면 원본 표지를 그림으로 쓴다
          imageSrc: erased?.erasedFile ? resolveFile(erased.erasedFile.replace(/\.mp4$/, ".jpg")) : src.coverFile ? resolveFile(src.coverFile) : "",
          videoSrc: resolveFile(erased?.erasedFile ?? src.file),
          videoSec: erased ? (erased.erasedSec ?? span) : (src.durationSec ?? c.clipEnd),
          startSec: erased ? 0.01 : Math.max(0.01, c.clipStart),
          // 끝 3프레임(0.1초)은 안 쓴다: 장면 경계 바로 그 프레임이 다음 장면이라 컷 끝에 번쩍 보였다
          // (메이 12/28 「굴러다녀도 다음에 깜박임」 — 4번 컷 지운 파일 1.30초에 다른 장면 시작)
          endSec: (erased ? Math.min(span, erased.erasedSec ?? span) : c.clipEnd) - 0.1,
          rate: c.rate,
          ...(c.flip ? { flip: true } : {}),
          ...(c.zoom && c.zoom > 1.001 ? { frame: { zoom: c.zoom, x: c.panX ?? 0, y: c.panY ?? 0 } } : {}),
        },
      ];
    });
    return shots.length === cuts.length ? { shots, cutChunks: cuts.map((c) => c.chunk) } : null;
  };
  const scenes = project.scenes.map<VideoScene>((scene, index) => {
    const shop = shopShots(scene.id);
    const shots = shop?.shots ?? [scene.assetId, ...scene.extraAssetIds].flatMap((assetId) => {
      const asset = assetId ? assetsById.get(assetId) : undefined;
      if (!asset) return [];
      return [{ imageSrc: resolveFile(asset.file), videoSrc: asset.videoFile ? resolveFile(asset.videoFile) : null, videoSec: clipSecFromFile(asset.videoFile), ...(asset.videoFile && /-full(-d\d|\.)/.test(asset.videoFile) ? { full: true } : {}), endSec: asset.videoFile && asset.clipEndSec ? asset.clipEndSec : undefined, startSec: asset.videoFile && asset.clipStartSec ? asset.clipStartSec : undefined, ...(typeof asset.focusX === "number" && asset.width && asset.height ? { crop: { x: asset.focusX, ratio: asset.width / asset.height } } : {}) }];
    });
    return {
      id: scene.id,
      kind: scene.kind,
      shots,
      caption: index === 0 ? shopCoverCaption(project, scene) : scene.caption,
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
      ...(shop ? { cutChunks: shop.cutChunks } : {}),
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
    // 쇼핑숏폼엔 로고를 넣지 않는다 (메이 12/28 「쇼핑엔 로고 빼줘」)
    logoSrc: !project.shop && project.style.logoFile ? resolveFile(project.style.logoFile) : null,
    coverSrc: (() => {
      if (project.style.coverFrameFile) return resolveFile(project.style.coverFrameFile);
      const asset = project.style.coverAssetId ? assetsById.get(project.style.coverAssetId) : undefined;
      if (asset?.file) return resolveFile(asset.file);
      // 쇼핑숏폼: 썸네일을 안 골랐으면 첫 컷 첫 화면 (메이 12/28)
      return project.shop?.autoCoverFile ? resolveFile(project.shop.autoCoverFile) : null;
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
