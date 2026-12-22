/**
 * 캐러셀 탭 저장 렌더: `tsx scripts/render-carousel.ts <projectId>` (메이 12/22).
 * 사진·순간 장은 jpg, 영상 장은 mp4 로 out/carousel/NN.* 에 저장한다. 릴스 렌더와 따로 돌아서 문구 하나 고쳐도 이것만 다시 만든다.
 */
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { promises as fs } from "node:fs";
import path from "node:path";
import { carouselRenderItems } from "../src/lib/carousel-props";
import { getProject, projectDir, updateProject } from "../src/lib/server/store";
import type { Carousel } from "../src/lib/types";
import { getBundle, startAssetServer } from "./render-shared";

function setCarousel(id: string, patch: Partial<Carousel>) {
  return updateProject(id, (p) => ({ ...p, carousel: { ...p.carousel, ...patch } }));
}

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("Usage: tsx scripts/render-carousel.ts <projectId>");
  const server = await startAssetServer();
  try {
    const serveUrl = await getBundle(() => undefined);
    const project = await getProject(id);
    if (!project.carousel.slides.length) throw new Error("캐러셀 장이 없어요.");
    const url = (file: string) => `${server.origin}/projects/${id}/${file.split(path.sep).join("/")}`;
    const outDir = path.join(projectDir(id), "out", "carousel");
    await fs.rm(outDir, { recursive: true, force: true });
    await fs.mkdir(outDir, { recursive: true });

    const files: string[] = [];
    for (const { name, media, props } of carouselRenderItems(project, url)) {
      const output = path.join(outDir, name);
      if (media === "video") {
        const composition = await selectComposition({ serveUrl, id: "CarouselCardVideo", inputProps: props });
        await renderMedia({ composition, serveUrl, codec: "h264", crf: 18, muted: true, outputLocation: output, inputProps: props });
      } else {
        const composition = await selectComposition({ serveUrl, id: "CarouselCard", inputProps: props });
        await renderStill({ composition, serveUrl, output, imageFormat: "jpeg", jpegQuality: 93, inputProps: props });
      }
      files.push(`out/carousel/${name}`);
    }
    await setCarousel(id, { status: "done", files, renderedAt: new Date().toISOString(), error: undefined });
    console.log(`[carousel] done ${id} (${files.length})`);
  } finally {
    server.close();
  }
}

main().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[carousel] failed", error);
  const id = process.argv[2];
  if (id) await setCarousel(id, { status: "error", error: message.slice(0, 500) }).catch(() => undefined);
  process.exit(1);
});
