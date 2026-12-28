import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Project } from "@/lib/types";
import { BadRequestError } from "../http";
import { getProject, getSettings, projectDir, updateProject } from "../store";

/** 4K 화질 올리기 시작 (메이 12/28 「원더홈처럼」) — 작업은 scripts/render-4k.ts 가 따로 돈다(Vmake 크레딧이 든다). */
export async function startUhd(id: string): Promise<Project> {
  const project = await getProject(id);
  if (!project.shop) throw new BadRequestError("쇼핑숏폼에서만 쓸 수 있어요.");
  if (project.render.status !== "done" || !project.render.outputFile) throw new BadRequestError("완성본(MP4)을 먼저 만들어 주세요.");
  const u = project.shop.uhd;
  // 30분 넘게 「하는 중」이면 멈춘 것으로 본다
  if (u?.status === "running" && u.startedAt && Date.now() - Date.parse(u.startedAt) < 30 * 60_000) throw new BadRequestError("이미 4K로 만드는 중이에요.");
  const settings = await getSettings();
  if (!settings.vmakeKey || !settings.vmakeSecret) throw new BadRequestError("설정에서 Vmake 키를 넣어 주세요.");
  const queued = await updateProject(id, (p) =>
    p.shop ? { ...p, shop: { ...p.shop, uhd: { status: "running" as const, step: "준비 중", startedAt: new Date().toISOString() } } } : p,
  );
  const cwd = process.cwd();
  const log = await fs.open(path.join(projectDir(id), "render-4k.log"), "w");
  try {
    const child = spawn(process.execPath, [path.join(cwd, "node_modules", "tsx", "dist", "cli.mjs"), path.join(cwd, "scripts", "render-4k.ts"), id], {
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
