import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, projectDir } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 「모두 받기」 내 컴퓨터용 (메이 12/22 「하나하나 받아지는 게 불편하다고」): 저장 창 없이 다운로드 폴더 안
 * <숙소>_<날짜시각>/ 에 장 전부 + 캡션.txt 를 한 번에 넣고 폴더를 연다.
 * 서버가 사용자 컴퓨터에서 돌 때(localhost)만 쓴다 — 웹 버전은 브라우저 저장 방식을 쓴다.
 */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const host = new URL(request.url).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new BadRequestError("이 컴퓨터에서 연 메이스튜디오에서만 돼요.");
  const { id } = await params;
  const project = await getProject(id);
  const c = project.carousel;
  if (c.status !== "done" || !c.files.length) throw new BadRequestError("먼저 캐러셀을 만들어 주세요.");
  const name = (project.product.name || project.title).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40) || "carousel";
  const now = new Date();
  const stamp = `${now.getMonth() + 1}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const dir = path.join(os.homedir(), "Downloads", `${name}_${stamp}`);
  await fs.mkdir(dir, { recursive: true });
  for (const f of c.files) await fs.copyFile(path.join(projectDir(id), f), path.join(dir, path.basename(f)));
  const text = [c.caption.trim(), c.pinnedComment.trim() ? `\n\n[고정 댓글]\n${c.pinnedComment.trim()}` : ""].join("");
  if (text.trim()) await fs.writeFile(path.join(dir, "캡션.txt"), text);
  if (process.platform === "darwin") spawn("open", [dir], { detached: true, stdio: "ignore" }).unref();
  else if (process.platform === "win32") spawn("explorer", [dir], { detached: true, stdio: "ignore" }).unref();
  return Response.json({ dir, count: c.files.length });
});
