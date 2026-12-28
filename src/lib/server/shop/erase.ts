import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { Project, Settings } from "@/lib/types";
import { eraseTargets } from "@/lib/shop/cuts";
import { BadRequestError } from "../http";
import { FFMPEG, FFMPEG_ENV } from "../audio-trim";
import { getProject, projectFilePath, updateProject } from "../store";
import { vmakeDownload, vmakeErase, VmakeError } from "./vmake";

/**
 * 원본 글자 지우기 (Vmake, 유료) — 키트 may_text_cuts.py 지우기 그대로:
 * 글자 있는 컷이 실제로 쓰는 구간만 1080×1920·30fps 로 잘라 한 파일로 이어 **한 번만** 보내고,
 * 받은 영상을 프레임 수대로 다시 잘라 컷마다 제자리에 넣는다(cut.erasedFile).
 */

const run = promisify(execFile);
const FR = 30;
/** 컷 끝에 조금 더 붙여 보낸다 (배속·반올림으로 끝이 모자라지 않게) */
const MARGIN = 0.2;

async function ff(args: string[]): Promise<string> {
  const { stderr } = await run(FFMPEG, ["-hide_banner", ...args], { env: FFMPEG_ENV, maxBuffer: 64 * 1024 * 1024 });
  return stderr;
}

async function frameCount(file: string): Promise<number> {
  const log = await ff(["-i", file, "-map", "0:v:0", "-c", "copy", "-f", "null", "-"]);
  const all = [...log.matchAll(/frame=\s*(\d+)/g)];
  return all.length ? Number(all[all.length - 1][1]) : 0;
}

export async function eraseText(projectId: string, settings: Settings, log: (m: string) => void = () => {}): Promise<Project> {
  const project = await getProject(projectId);
  const shop = project.shop;
  if (!shop) throw new BadRequestError("쇼핑숏폼 프로젝트가 아니에요.");
  if (!settings.vmakeKey || !settings.vmakeSecret) throw new BadRequestError("설정에서 Vmake 키를 넣어 주세요.");
  const targets = eraseTargets(shop).filter((t) => !shop.cuts[t.index].erasedFile);
  if (!targets.length) throw new BadRequestError("지울 글자 있는 컷이 없어요.");

  // 웹사이트판(브라우저 안 서버)은 ffmpeg 가 없다 — 브라우저(WebCodecs)로 자르고 잇는다
  if (typeof window !== "undefined") return eraseTextWeb(projectId, settings, shop, targets, log);

  const tag = `d${shop.draftNo}-${Date.now().toString(36)}`;
  const dirRel = `shop/erased/${tag}`;
  const dir = projectFilePath(projectId, dirRel);
  await fs.mkdir(dir, { recursive: true });

  const segs: Array<{ index: number; srcFile: string; n: number; sec: number }> = [];
  for (const t of targets) {
    const cut = shop.cuts[t.index];
    const src = shop.sources.find((s) => s.id === cut.sourceId);
    if (!src?.file) continue;
    const until = Math.min(src.durationSec ?? cut.clipEnd + MARGIN, cut.clipEnd + MARGIN);
    const sec = Math.max(0.3, until - cut.clipStart);
    const out = path.join(dir, `c${t.index}_src.mp4`);
    await ff([
      "-v", "error", "-y", "-ss", cut.clipStart.toFixed(3), "-i", projectFilePath(projectId, src.file), "-an",
      "-vf", `fps=${FR},scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1`,
      "-frames:v", String(Math.round(sec * FR)), "-c:v", "libx264", "-crf", "14", "-preset", "medium", "-pix_fmt", "yuv420p", out,
    ]);
    segs.push({ index: t.index, srcFile: out, n: await frameCount(out), sec });
  }
  if (!segs.length) throw new BadRequestError("지울 컷의 원본 영상이 없어요.");

  const list = path.join(dir, "list.txt");
  await fs.writeFile(list, segs.map((s) => `file '${s.srcFile.replace(/'/g, "'\\''")}'\n`).join(""));
  const allSrc = path.join(dir, "all_src.mp4");
  await ff(["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", allSrc]);
  const total = await frameCount(allSrc);
  const want = segs.reduce((a, s) => a + s.n, 0);
  if (total !== want) throw new BadRequestError(`이은 영상 프레임 수가 안 맞아요(${total} ≠ ${want}) — 보내기 전에 멈췄어요.`);

  log(`컷 ${segs.length}개 · ${(total / FR).toFixed(1)}초를 한 번에 지우는 중`);
  let url: string;
  try {
    url = await vmakeErase(new Uint8Array(await fs.readFile(allSrc)), { ak: settings.vmakeKey, sk: settings.vmakeSecret }, { log });
  } catch (e) {
    throw new BadRequestError(e instanceof VmakeError ? e.message : `Vmake 연결이 끊겼어요: ${e instanceof Error ? e.message : String(e)}`);
  }
  let got: Uint8Array;
  try {
    got = await vmakeDownload(url);
  } catch (e) {
    throw new BadRequestError(e instanceof Error ? e.message : String(e));
  }
  const allDst = path.join(dir, "all.mp4");
  await fs.writeFile(allDst, got);
  const back = await frameCount(allDst);
  if (back !== total) throw new BadRequestError(`지운 영상 프레임 수가 달라요(보냄 ${total} · 받음 ${back}) — 제자리에 못 넣었어요. 파일: ${dirRel}/all.mp4`);

  const done = new Map<number, { file: string; sec: number }>();
  let k = 0;
  for (const s of segs) {
    const rel = `${dirRel}/c${s.index}.mp4`;
    await ff([
      "-v", "error", "-y", "-i", allDst, "-an", "-vf", `trim=start_frame=${k}:end_frame=${k + s.n},setpts=PTS-STARTPTS`, "-r", String(FR),
      "-c:v", "libx264", "-crf", "14", "-preset", "medium", "-pix_fmt", "yuv420p", projectFilePath(projectId, rel),
    ]);
    // 지운 컷의 첫 화면 사진 — 섬네일·미리보기 그림으로 쓴다(원본 플랫폼 표지는 중국어 글자가 그대로라서, 메이 12/28)
    await ff(["-v", "error", "-y", "-ss", "0.1", "-i", projectFilePath(projectId, rel), "-frames:v", "1", "-q:v", "3", projectFilePath(projectId, rel.replace(/\.mp4$/, ".jpg"))]).catch(() => "");
    k += s.n;
    done.set(s.index, { file: rel, sec: s.n / FR });
  }
  await Promise.all([...segs.map((s) => fs.rm(s.srcFile, { force: true })), fs.rm(allSrc, { force: true }), fs.rm(list, { force: true })]);

  return updateProject(projectId, (p) => {
    const sh = p.shop!;
    const cuts = sh.cuts.map((c, i) => {
      const d = done.get(i);
      // 그사이 컷이 바뀌었으면 넣지 않는다
      const same = d && shop.cuts[i] && shop.cuts[i].sourceId === c.sourceId && shop.cuts[i].clipStart === c.clipStart;
      return d && same ? { ...c, erasedFile: d.file, erasedSec: d.sec } : c;
    });
    return { ...p, shop: { ...sh, cuts, textMode: "vmake" } };
  });
}

type Shop = NonNullable<Project["shop"]>;

/**
 * 웹사이트판 (메이 12/29 「vmake 자막제거 넣어」 — 윙스 툴처럼 웹에서도): ffmpeg 대신 브라우저(WebCodecs)로 같은 일을 한다.
 * 쓰는 구간만 1080×1920·30fps 로 잘라 한 파일로 이어 한 번만 보내고, 받은 영상을 프레임 수대로 다시 잘라 컷마다 넣는다.
 */
async function eraseTextWeb(
  projectId: string,
  settings: Settings,
  shop: Shop,
  targets: Array<{ index: number }>,
  log: (m: string) => void,
): Promise<Project> {
  const media = await import("@/lib/client/erase-media");
  const FPS = media.ERASE_FPS;
  const tag = `d${shop.draftNo}-${Date.now().toString(36)}`;
  const dirRel = `shop/erased/${tag}`;
  await fs.mkdir(projectFilePath(projectId, dirRel), { recursive: true });

  const segs: Array<{ index: number; data: Uint8Array; start: number; frames: number; key: string }> = [];
  const cache = new Map<string, Uint8Array>();
  for (const t of targets) {
    const cut = shop.cuts[t.index];
    const src = shop.sources.find((s) => s.id === cut.sourceId);
    if (!src?.file) continue;
    const until = Math.min(src.durationSec ?? cut.clipEnd + MARGIN, cut.clipEnd + MARGIN);
    const sec = Math.max(0.3, until - cut.clipStart);
    let data = cache.get(src.file);
    if (!data) {
      data = new Uint8Array(await fs.readFile(projectFilePath(projectId, src.file)));
      cache.set(src.file, data);
    }
    segs.push({ index: t.index, data, start: cut.clipStart, frames: Math.round(sec * FPS), key: src.file });
  }
  if (!segs.length) throw new BadRequestError("지울 컷의 원본 영상이 없어요.");

  log(`컷 ${segs.length}개를 한 영상으로 잇는 중`);
  const joined = await media.joinSegments(segs);
  const total = segs.reduce((a, s) => a + s.frames, 0);
  const made = await media.frameCountOf(joined);
  if (made !== total) throw new BadRequestError(`이은 영상 프레임 수가 안 맞아요(${made} ≠ ${total}) — 보내기 전에 멈췄어요.`);

  log(`컷 ${segs.length}개 · ${(total / FPS).toFixed(1)}초를 한 번에 지우는 중`);
  let got: Uint8Array;
  try {
    const url = await vmakeErase(joined, { ak: settings.vmakeKey, sk: settings.vmakeSecret }, { log });
    got = await vmakeDownload(url);
  } catch (e) {
    throw new BadRequestError(e instanceof VmakeError ? e.message : `Vmake 연결이 끊겼어요: ${e instanceof Error ? e.message : String(e)}`);
  }
  await fs.writeFile(projectFilePath(projectId, `${dirRel}/all.mp4`), got);
  const back = await media.durationFrames(got);
  if (Math.abs(back - total) > 2) throw new BadRequestError(`지운 영상 프레임 수가 달라요(보냄 ${total} · 받음 ${back}) — 제자리에 못 넣었어요. 파일: ${dirRel}/all.mp4`);

  log("지운 영상을 컷마다 나누는 중");
  const parts = await media.splitByFrames(got, segs.map((s) => s.frames));
  const done = new Map<number, { file: string; sec: number }>();
  for (let i = 0; i < segs.length; i++) {
    const rel = `${dirRel}/c${segs[i].index}.mp4`;
    await fs.writeFile(projectFilePath(projectId, rel), parts[i].mp4);
    const jpg = parts[i].jpg;
    if (jpg) await fs.writeFile(projectFilePath(projectId, rel.replace(/\.mp4$/, ".jpg")), jpg);
    done.set(segs[i].index, { file: rel, sec: segs[i].frames / FPS });
  }

  return updateProject(projectId, (p) => {
    const sh = p.shop!;
    const cuts = sh.cuts.map((c, i) => {
      const d = done.get(i);
      const same = d && shop.cuts[i] && shop.cuts[i].sourceId === c.sourceId && shop.cuts[i].clipStart === c.clipStart;
      return d && same ? { ...c, erasedFile: d.file, erasedSec: d.sec } : c;
    });
    return { ...p, shop: { ...sh, cuts, textMode: "vmake" } };
  });
}
