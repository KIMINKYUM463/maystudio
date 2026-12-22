// 캐러셀 장 하나를 그릴 값 — 내 컴퓨터판(scripts/render-carousel.ts)과 웹판(src/web/carousel-job.ts)이 같이 쓴다.
import { CAROUSEL_SIZES, fitCharsFor, logoPlaceFor, slideFileName, videoSlideSec } from "./carousel";
import type { CarouselSlideData, Project } from "./types";
import { clipSecFromFile } from "./video/props";
import { themeFor } from "../remotion/theme";

export const CAROUSEL_FPS = 30;

export type CarouselRenderItem = {
  /** out/carousel/ 아래 파일 이름 (01.jpg, 02.mp4 …) */
  name: string;
  media: "image" | "video";
  props: {
    imageSrc: string | null;
    videoSrc: string | null;
    media: CarouselSlideData["media"];
    clipAt: number;
    lines: string[];
    textY: number;
    focusY: number;
    zoom: number;
    focusX: number;
    imageAspect?: number;
    cover: boolean;
    accent: string;
    logoSrc: string | null;
    logoScale: number;
    logoBox: { x: number; y: number; scale: number };
    logoPlace: ReturnType<typeof logoPlaceFor>;
    showAdLabel: boolean;
    fitChars: number;
    glowColor: string;
    strokeColor: string;
    w: number;
    h: number;
    frames: number;
  } & Project["carousel"]["coverText"];
};

/** url(file) 은 프로젝트 파일 주소를 돌려준다 (컴퓨터판: 임시 파일 서버, 웹판: /api/files). */
export function carouselRenderItems(project: Project, url: (file: string) => string): CarouselRenderItem[] {
  const { carousel, style } = project;
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const { width, height } = CAROUSEL_SIZES[carousel.ratio];
  return carousel.slides.map((slide, index) => {
    const asset = slide.assetId ? assets.get(slide.assetId) : undefined;
    const media = asset?.videoFile ? slide.media : "image";
    const video = media === "video";
    return {
      name: slideFileName(index, media),
      media: video ? "video" : "image",
      props: {
        imageSrc: asset ? url(asset.file) : null,
        videoSrc: asset?.videoFile ? url(asset.videoFile) : null,
        media,
        clipAt: slide.clipAt,
        lines: slide.lines,
        textY: slide.textY,
        focusY: slide.focusY,
        zoom: slide.zoom,
        focusX: slide.focusX,
        imageAspect: asset?.width && asset.height ? asset.width / asset.height : undefined,
        cover: slide.cover,
        accent: carousel.accent,
        logoSrc: carousel.showLogo && style.logoFile ? url(style.logoFile) : null,
        logoScale: style.logoScale,
        logoBox: { x: carousel.logoX ?? 80, y: carousel.logoY ?? 100, scale: carousel.logoScale ?? 1 },
        logoPlace: logoPlaceFor(style, themeFor(style).overlay === "corner"),
        showAdLabel: style.showAdLabel,
        ...(slide.cover ? carousel.coverText : carousel.bodyText),
        fitChars: fitCharsFor(carousel.slides, slide.cover),
        glowColor: "#000000",
        strokeColor: "#000000",
        w: width,
        h: height,
        frames: video ? Math.round(videoSlideSec(slide.clipSec, slide.clipAt, clipSecFromFile(asset?.videoFile)) * CAROUSEL_FPS) : 1,
      },
    };
  });
}
