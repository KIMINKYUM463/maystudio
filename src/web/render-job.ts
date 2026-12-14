// 웹사이트판: render-job.ts 대신. 서버 Remotion 대신 수강생 브라우저에서 렌더링해 폴더에 저장한다.
// 화면은 그대로 POST /render → GET /render 로 진행률을 본다.
import { renderMediaOnWeb, renderStillOnWeb } from "@remotion/web-renderer";
import { projectFileUrl } from "@/lib/client/api";
import { BadRequestError } from "@/lib/server/http";
import { getProject, projectFilePath, updateProject } from "@/lib/server/store";
import { promises as fs } from "@/web/node/fs";
import type { Project, RenderState } from "@/lib/types";
import {
  buildVideoProps,
  CAROUSEL_HEIGHT,
  CAROUSEL_WIDTH,
  carouselSlides,
  FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  videoDurationInFrames,
} from "@/lib/video/props";
import { CarouselSlideStill, Thumbnail, TravelShort } from "@/remotion/TravelShort";

const ACTIVE = new Set(["queued", "bundling", "rendering"]);
const STALE_MS = 20 * 60 * 1000;
/** Renders only live while this page is open; a reload mid-render leaves a stale "rendering". */
const running = new Set<string>();

export function isRenderActive(project: Project, now = Date.now()): boolean {
  if (!ACTIVE.has(project.render.status)) return false;
  if (!running.has(project.id)) return false;
  const started = project.render.startedAt ? Date.parse(project.render.startedAt) : 0;
  return now - started < STALE_MS;
}

let writeQueue: Promise<unknown> = Promise.resolve();
function setRender(id: string, patch: Partial<RenderState>, status?: Project["status"]) {
  const next = writeQueue.then(() =>
    updateProject(id, (p) => ({ ...p, status: status ?? p.status, render: { ...p.render, ...patch } })),
  );
  writeQueue = next.catch(() => undefined);
  return next;
}

async function save(id: string, file: string, blob: Blob) {
  await fs.writeFile(projectFilePath(id, file), blob);
}

async function run(id: string) {
  try {
    const project = await getProject(id);
    const props = buildVideoProps(project, (f) => projectFileUrl(id, f));
    await setRender(id, { status: "rendering", progress: 0.02 });
    let last = 0;
    // 메이 12/14 수강생 「Encoding error. (Unexpected frame format.)」: 일부 윈도우 PC의 그래픽카드 영상 인코더가 화면
    // 프레임 형식을 못 받는다. 그때는 그래픽카드 대신 CPU(소프트웨어) 인코더로 한 번 더 만든다 — 조금 느리지만 된다.
    const render = (hardwareAcceleration: "no-preference" | "prefer-software") =>
      renderMediaOnWeb({
      hardwareAcceleration,
      composition: {
        id: "TravelShort",
        component: TravelShort,
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
        fps: FPS,
        durationInFrames: videoDurationInFrames(props),
        defaultProps: props,
      },
      inputProps: props,
      onProgress: ({ progress }) => {
        if (progress - last >= 0.04) {
          last = progress;
          void setRender(id, { progress: Math.min(0.9, progress * 0.9) }).catch(() => undefined);
        }
      },
    });
    let result;
    try {
      result = await render("no-preference");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/encod|frame format|VideoEncoder|codec/i.test(message)) throw error;
      console.warn("[render] hardware encoder failed, retrying with software", error);
      last = 0;
      await setRender(id, { progress: 0.02 });
      result = await render("prefer-software");
    }
    await save(id, "out/video.mp4", await result.getBlob());

    const still = async (component: React.FC<never>, width: number, height: number, inputProps: object, file: string) => {
      const r = await renderStillOnWeb({
        composition: { id: "Still", component, width, height, fps: FPS, durationInFrames: 1, defaultProps: inputProps as never },
        inputProps: inputProps as never,
        frame: 0,
      });
      await save(id, file, await r.blob({ format: "jpeg", quality: 0.9 }));
    };
    await still(Thumbnail as React.FC<never>, VIDEO_WIDTH, VIDEO_HEIGHT, props, "out/thumbnail.jpg");
    const carouselFiles: string[] = [];
    for (let slideIndex = 0; slideIndex < carouselSlides(props).length; slideIndex++) {
      const file = `out/slide-${String(slideIndex + 1).padStart(2, "0")}.jpg`;
      await still(CarouselSlideStill as React.FC<never>, CAROUSEL_WIDTH, CAROUSEL_HEIGHT, { ...props, slideIndex }, file);
      carouselFiles.push(file);
    }
    await setRender(
      id,
      { status: "done", progress: 1, outputFile: "out/video.mp4", thumbnailFile: "out/thumbnail.jpg", carouselFiles, finishedAt: new Date().toISOString() },
      "done",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[render] failed", error);
    await setRender(id, { status: "error", error: message.slice(0, 500), finishedAt: new Date().toISOString() }, "error").catch(() => undefined);
  } finally {
    running.delete(id);
  }
}

export async function startRender(id: string): Promise<Project> {
  const project = await getProject(id);
  if (isRenderActive(project)) throw new BadRequestError("이미 렌더링 중입니다.");
  if (project.scenes.length === 0) throw new BadRequestError("대본(장면)이 없습니다. 먼저 대본을 생성하세요.");
  const queued = await updateProject(id, (p) => ({
    ...p,
    status: "rendering",
    render: { status: "queued", progress: 0, carouselFiles: [], startedAt: new Date().toISOString() },
  }));
  running.add(id);
  void run(id);
  return queued;
}
