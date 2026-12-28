/**
 * Render worker: `tsx scripts/render.ts <projectId>`.
 * Runs outside Next.js so Remotion's webpack bundler and Chromium never get
 * pulled into the app bundle. Progress is persisted to project.json.
 */
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getProject, projectDir, updateProject } from "../src/lib/server/store";
import { buildVideoProps, carouselSlides, type CarouselProps, type VideoProps } from "../src/lib/video/props";
import type { RenderState } from "../src/lib/types";
import { getBundle, startAssetServer } from "./render-shared";

let writeQueue: Promise<unknown> = Promise.resolve();

/** Writes are chained so a late progress update can never overwrite "done". */
function setRender(id: string, patch: Partial<RenderState>, status?: "rendering" | "done" | "error") {
  const next = writeQueue.then(() =>
    updateProject(id, (p) => ({
      ...p,
      status: status ?? p.status,
      render: { ...p.render, ...patch },
    })),
  );
  writeQueue = next.catch(() => undefined);
  return next;
}


/** Renders the 4:5 feed carousel next to the reel; stale slides from a longer previous render are removed. */
async function renderCarousel(serveUrl: string, props: VideoProps, outDir: string): Promise<string[]> {
  for (const name of await fs.readdir(outDir)) {
    if (/^slide-\d+\.jpg$/.test(name)) await fs.rm(path.join(outDir, name), { force: true });
  }
  const files: string[] = [];
  for (let slideIndex = 0; slideIndex < carouselSlides(props).length; slideIndex++) {
    const inputProps: CarouselProps = { ...props, slideIndex };
    const composition = await selectComposition({ serveUrl, id: "CarouselSlide", inputProps });
    const name = `slide-${String(slideIndex + 1).padStart(2, "0")}.jpg`;
    await renderStill({ composition, serveUrl, output: path.join(outDir, name), imageFormat: "jpeg", jpegQuality: 92, inputProps });
    files.push(`out/${name}`);
  }
  return files;
}

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("Usage: tsx scripts/render.ts <projectId>");
  const startedAt = new Date().toISOString();
  await setRender(id, { status: "bundling", progress: 0, error: undefined, startedAt, finishedAt: undefined }, "rendering");

  const server = await startAssetServer();
  try {
    const serveUrl = await getBundle(() => undefined);
    const project = await getProject(id);
    if (project.scenes.length === 0) throw new Error("대본(장면)이 없습니다. 먼저 대본을 생성하세요.");
    const inputProps = buildVideoProps(project, (file) =>
      `${server.origin}/projects/${id}/${file.split(path.sep).join("/")}`,
    );

    const outDir = path.join(projectDir(id), "out");
    await fs.mkdir(outDir, { recursive: true });

    const composition = await selectComposition({ serveUrl, id: "TravelShort", inputProps });
    await setRender(id, { status: "rendering", progress: 0.02 });

    let lastSaved = 0;
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      crf: 20,
      outputLocation: path.join(outDir, "video.mp4"),
      inputProps,
      onProgress: ({ progress }) => {
        if (progress - lastSaved >= 0.04) {
          lastSaved = progress;
          void setRender(id, { progress: Math.min(0.95, progress) }).catch(() => undefined);
        }
      },
    });

    const thumb = await selectComposition({ serveUrl, id: "Thumbnail", inputProps });
    await renderStill({
      composition: thumb,
      serveUrl,
      output: path.join(outDir, "thumbnail.jpg"),
      imageFormat: "jpeg",
      jpegQuality: 90,
      inputProps,
    });

    // 쇼핑숏폼은 캐러셀을 안 만든다 (메이 12/28 「캐러셀도 없애」)
    const carouselFiles = project.shop ? [] : await renderCarousel(serveUrl, inputProps, outDir);

    await setRender(
      id,
      {
        status: "done",
        progress: 1,
        outputFile: "out/video.mp4",
        thumbnailFile: "out/thumbnail.jpg",
        carouselFiles,
        finishedAt: new Date().toISOString(),
      },
      "done",
    );
    console.log(`[render] done ${id}`);
  } finally {
    server.close();
  }
}

main().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[render] failed", error);
  const id = process.argv[2];
  if (id) {
    await setRender(id, { status: "error", error: message.slice(0, 500), finishedAt: new Date().toISOString() }, "error").catch(
      () => undefined,
    );
  }
  process.exit(1);
});
