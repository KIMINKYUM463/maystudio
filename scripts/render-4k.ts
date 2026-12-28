/**
 * 4K 화질 올리기 작업: `tsx scripts/render-4k.ts <projectId>` (메이 12/28 「원더홈처럼」 — 원더홈 final_4k.py 와 같은 순서).
 * ① 자막·글자 없이 화면만 렌더 → ② Vmake Video Enhancer(hdvideoallinone)로 4K → ③ 그 4K 화면 위에 자막·글자·첫 화면을 4K 크기로 새로 그림 + 나레이션.
 * 자막을 AI로 키우지 않으니 글자가 뭉개지지 않는다. 1080 완성본(out/video.mp4)은 건드리지 않는다.
 */
import {
  renderMedia,
  renderStill,
  selectComposition,
} from "@remotion/renderer";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { FFMPEG, FFMPEG_ENV } from "../src/lib/server/audio-trim";
import { vmakeErase } from "../src/lib/server/shop/vmake";
import {
  getProject,
  getSettings,
  projectDir,
  updateProject,
} from "../src/lib/server/store";
import { buildVideoProps, type VideoProps } from "../src/lib/video/props";
import type { Shop } from "../src/lib/shop/types";
import { getBundle, startAssetServer } from "./render-shared";

const run = promisify(execFile);
type Uhd = NonNullable<Shop["uhd"]>;

let queue: Promise<unknown> = Promise.resolve();
function setUhd(id: string, patch: Partial<Uhd>) {
  const next = queue.then(() =>
    updateProject(id, (p) =>
      p.shop
        ? {
            ...p,
            shop: {
              ...p.shop,
              uhd: { status: "running", step: "", ...p.shop.uhd, ...patch },
            },
          }
        : p,
    ),
  );
  queue = next.catch(() => undefined);
  return next;
}

/** 영상 길이(초) — ffmpeg 가 알려 주는 Duration */
async function durationOf(file: string): Promise<number> {
  const r = await run(FFMPEG, ["-hide_banner", "-i", file], {
    env: FFMPEG_ENV,
    maxBuffer: 16 * 1024 * 1024,
  }).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
  const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr ?? "");
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("Usage: tsx scripts/render-4k.ts <projectId>");
  const project = await getProject(id);
  if (!project.shop) throw new Error("쇼핑숏폼 프로젝트가 아니에요.");
  if (project.render.status !== "done" || !project.render.outputFile)
    throw new Error("완성본을 먼저 만들어 주세요.");
  const settings = await getSettings();
  if (!settings.vmakeKey || !settings.vmakeSecret)
    throw new Error("설정에서 Vmake 키를 넣어 주세요.");

  const outDir = path.join(projectDir(id), "out");
  await fs.mkdir(outDir, { recursive: true });
  const server = await startAssetServer();
  try {
    const serveUrl = await getBundle(() => undefined);
    const url = (file: string) =>
      `${server.origin}/projects/${id}/${file.split(path.sep).join("/")}`;
    const base = buildVideoProps(project, url);

    // ① 화면만 (자막·글자·첫 화면 없이, 소리 없이)
    await setUhd(id, { step: "자막 없는 화면을 만드는 중 (1/3)" });
    const footage: VideoProps = { ...base, layer: "footage", bgmSrc: null };
    const comp1 = await selectComposition({
      serveUrl,
      id: "TravelShort",
      inputProps: footage,
    });
    const cleanSrc = path.join(outDir, "4k_src.mp4");
    await renderMedia({
      composition: comp1,
      serveUrl,
      codec: "h264",
      crf: 12,
      muted: true,
      outputLocation: cleanSrc,
      inputProps: footage,
    });
    const want = comp1.durationInFrames / comp1.fps;

    // ② Vmake 4K
    await setUhd(id, {
      step: "Vmake로 4K 화질을 올리는 중 (2/3) — 몇 분 걸려요",
    });
    const clean = path.join(outDir, "4k_clean.mp4");
    if (process.env.UHD_DRY === "1") {
      // 시험용(돈 안 듦): Vmake 대신 일반 확대로 ②를 흉내 낸다 — ①·③ 순서·싱크 확인용
      await run(
        FFMPEG,
        [
          "-v",
          "error",
          "-y",
          "-i",
          cleanSrc,
          "-vf",
          "scale=2160:3840:flags=lanczos",
          "-c:v",
          "libx264",
          "-crf",
          "16",
          "-pix_fmt",
          "yuv420p",
          clean,
        ],
        { env: FFMPEG_ENV },
      );
    } else {
      const resultUrl = await vmakeErase(
        new Uint8Array(await fs.readFile(cleanSrc)),
        { ak: settings.vmakeKey, sk: settings.vmakeSecret },
        {
          tool: "SKM0011", // Fast 4K - Video Quality Repair (원더홈 hdvideoallinone 과 같은 엔진, 새 목록 v2 번호)
          log: (m) => console.log(`[4k] vmake ${m}`),
        },
      );
      const res = await fetch(resultUrl, {
        signal: AbortSignal.timeout(10 * 60_000),
      });
      if (!res.ok) throw new Error(`4K 영상을 못 받았어요 (${res.status})`);
      await fs.writeFile(clean, Buffer.from(await res.arrayBuffer()));
    }
    // 원더홈 「화질 향상이 프레임을 바꾸면 멈춘다」: 길이가 달라지면 자막이 어긋나니 멈춘다
    const got = await durationOf(clean);
    if (!got || Math.abs(got - want) > 0.15)
      throw new Error(
        `4K 영상 길이가 달라졌어요 (원래 ${want.toFixed(2)}초 · 4K ${got.toFixed(2)}초) — 자막이 어긋나서 멈췄어요`,
      );

    // ③ 4K 화면 위에 자막·글자·첫 화면 + 나레이션·배경음악 (2배 크기로 그려 2160×3840)
    await setUhd(id, { step: "4K 화면에 자막을 넣는 중 (3/3)" });
    const overlay: VideoProps = {
      ...base,
      layer: "overlay",
      bgVideoSrc: url("out/4k_clean.mp4"),
    };
    const comp3 = await selectComposition({
      serveUrl,
      id: "TravelShort",
      inputProps: overlay,
    });
    await renderMedia({
      composition: comp3,
      serveUrl,
      codec: "h264",
      crf: 16,
      scale: 2,
      outputLocation: path.join(outDir, "video_4k.mp4"),
      inputProps: overlay,
    });
    const thumb = await selectComposition({
      serveUrl,
      id: "Thumbnail",
      inputProps: base,
    });
    await renderStill({
      composition: thumb,
      serveUrl,
      output: path.join(outDir, "thumbnail_4k.jpg"),
      imageFormat: "jpeg",
      jpegQuality: 92,
      scale: 2,
      inputProps: base,
    });
    await fs.rm(cleanSrc, { force: true });

    await setUhd(id, {
      status: "done",
      step: "",
      file: "out/video_4k.mp4",
      thumbFile: "out/thumbnail_4k.jpg",
      finishedAt: new Date().toISOString(),
      fromRender: project.render.finishedAt,
    });
    console.log(`[4k] done ${id}`);
  } finally {
    server.close();
  }
}

main().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[4k] failed", error);
  const id = process.argv[2];
  if (id)
    await setUhd(id, {
      status: "error",
      step: "",
      error: message.slice(0, 500),
      finishedAt: new Date().toISOString(),
    }).catch(() => undefined);
  process.exit(1);
});
