import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { carouselSig } from "../carousel";
import type { Project } from "../types";
import { BadRequestError } from "./http";
import { getProject, projectDir, updateProject } from "./store";

/** 「캐러셀 저장하기」 (메이 12/22): 캐러셀 장만 따로 렌더 (scripts/render-carousel.ts). 웹판은 src/web/carousel-job.ts 가 대신한다. */
export async function startCarouselRender(id: string): Promise<Project> {
  const project = await getProject(id);
  if (!project.carousel.slides.length) throw new BadRequestError("캐러셀 장이 없어요. 먼저 「대본에서 채우기」를 눌러 주세요.");
  if (project.carousel.status === "rendering" && project.carousel.renderedAt && Date.now() - Date.parse(project.carousel.renderedAt) < 10 * 60_000)
    throw new BadRequestError("이미 만드는 중이에요.");
  const queued = await updateProject(id, (p) => ({
    ...p,
    // renderedAt 은 시작 시각으로도 쓴다 (멈춘 렌더 판단용)
    carousel: { ...p.carousel, status: "rendering", error: undefined, renderedAt: new Date().toISOString(), renderedSig: carouselSig(p.carousel) },
  }));
  const cwd = process.cwd();
  const tsxCli = path.join(cwd, "node_modules", "tsx", "dist", "cli.mjs");
  const log = await fs.open(path.join(projectDir(id), "carousel.log"), "w");
  try {
    const child = spawn(process.execPath, [tsxCli, path.join(cwd, "scripts", "render-carousel.ts"), id], {
      cwd,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log.fd, log.fd],
      env: process.env,
    });
    child.unref();
  } finally {
    await log.close();
  }
  return queued;
}
