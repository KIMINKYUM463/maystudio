// 웹사이트판: src/lib/server/carousel-job.ts 대신. 캐러셀 장을 수강생 브라우저에서 그려 프로젝트 폴더(out/carousel)에 저장한다.
import { renderMediaOnWeb, renderStillOnWeb } from "@remotion/web-renderer";
import { projectFileUrl } from "@/lib/client/api";
import { carouselSig } from "@/lib/carousel";
import { CAROUSEL_FPS, carouselRenderItems } from "@/lib/carousel-props";
import { BadRequestError } from "@/lib/server/http";
import { getProject, projectFilePath, updateProject } from "@/lib/server/store";
import type { Carousel, Project } from "@/lib/types";
import { CarouselCard } from "@/remotion/CarouselCard";
import { promises as fs } from "@/web/node/fs";

/** 이 창에서 만드는 중인 프로젝트 (새로고침하면 사라짐 → 다시 누를 수 있게). */
const running = new Set<string>();

function setCarousel(id: string, patch: Partial<Carousel>) {
  return updateProject(id, (p) => ({ ...p, carousel: { ...p.carousel, ...patch } }));
}

async function run(id: string) {
  try {
    const project = await getProject(id);
    await fs.rm(projectFilePath(id, "out/carousel"), { recursive: true, force: true }).catch(() => undefined);
    const files: string[] = [];
    for (const { name, media, props } of carouselRenderItems(project, (f) => projectFileUrl(id, f))) {
      const composition = {
        id: "CarouselCard",
        component: CarouselCard as unknown as React.FC<Record<string, unknown>>,
        width: props.w,
        height: props.h,
        fps: CAROUSEL_FPS,
        durationInFrames: Math.max(1, props.frames),
        defaultProps: props as unknown as Record<string, unknown>,
      };
      let blob: Blob;
      if (media === "video") {
        // 일부 윈도우 PC는 그래픽카드 인코더가 실패한다 → CPU 인코더로 한 번 더 (릴스 렌더와 같음).
        const render = (hardwareAcceleration: "no-preference" | "prefer-software") =>
          renderMediaOnWeb({ hardwareAcceleration, composition, inputProps: composition.defaultProps, muted: true });
        let result;
        try {
          result = await render("no-preference");
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!/encod|frame format|VideoEncoder|codec/i.test(message)) throw error;
          result = await render("prefer-software");
        }
        blob = await result.getBlob();
      } else {
        const r = await renderStillOnWeb({ composition, inputProps: composition.defaultProps, frame: 0 });
        blob = await r.blob({ format: "jpeg", quality: 0.93 });
      }
      const file = `out/carousel/${name}`;
      await fs.writeFile(projectFilePath(id, file), blob);
      files.push(file);
    }
    await setCarousel(id, { status: "done", files, renderedAt: new Date().toISOString(), error: undefined });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[carousel] failed", error);
    await setCarousel(id, { status: "error", error: message.slice(0, 500) }).catch(() => undefined);
  } finally {
    running.delete(id);
  }
}

export async function startCarouselRender(id: string): Promise<Project> {
  const project = await getProject(id);
  if (!project.carousel.slides.length) throw new BadRequestError("캐러셀 장이 없어요. 먼저 「대본에서 채우기」를 눌러 주세요.");
  if (running.has(id)) throw new BadRequestError("이미 만드는 중이에요.");
  const queued = await setCarousel(id, {
    status: "rendering",
    error: undefined,
    renderedAt: new Date().toISOString(),
    renderedSig: carouselSig(project.carousel),
  });
  running.add(id);
  void run(id);
  return queued;
}
