// 웹사이트판: shop/uhd.ts 대신 (메이 12/29 「우리 웹에서 4K」). PC판 scripts/render-4k.ts 와 같은 순서를 브라우저에서 돈다.
// ① 자막·글자 없이 화면만 렌더 → ② Vmake 4K(사이트 서버 중계) → ③ 4K 화면 위에 자막·글자·나레이션을 2배 크기로 새로 그림.
// 이 페이지가 열려 있는 동안만 돈다(새로고침하면 멈춤 → 30분 뒤 다시 누를 수 있음).
import { renderMediaOnWeb, renderStillOnWeb } from "@remotion/web-renderer";
import { projectFileUrl } from "@/lib/client/api";
import { durationFrames } from "@/lib/client/erase-media";
import { BadRequestError } from "@/lib/server/http";
import { vmakeDownload, vmakeErase } from "@/lib/server/shop/vmake";
import { getProject, getSettings, projectFilePath, updateProject } from "@/lib/server/store";
import { promises as fs } from "@/web/node/fs";
import { inlineNarration } from "@/web/render-job";
import type { Project } from "@/lib/types";
import type { Shop } from "@/lib/shop/types";
import { buildVideoProps, FPS, VIDEO_HEIGHT, VIDEO_WIDTH, videoDurationInFrames, type VideoProps } from "@/lib/video/props";
import { Thumbnail, TravelShort } from "@/remotion/TravelShort";

type Uhd = NonNullable<Shop["uhd"]>;
const running = new Set<string>();

let queue: Promise<unknown> = Promise.resolve();
function setUhd(id: string, patch: Partial<Uhd>) {
  const next = queue.then(() =>
    updateProject(id, (p) => (p.shop ? { ...p, shop: { ...p.shop, uhd: { status: "running", step: "", ...p.shop.uhd, ...patch } } } : p)),
  );
  queue = next.catch(() => undefined);
  return next;
}

async function render(props: VideoProps, opts: { muted: boolean; scale: number; onProgress: (p: number) => void }): Promise<Blob> {
  const go = (hardwareAcceleration: "no-preference" | "prefer-software") =>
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
      muted: opts.muted,
      scale: opts.scale,
      videoBitrate: "very-high",
      onProgress: ({ progress }) => opts.onProgress(progress),
    });
  let result;
  try {
    result = await go("no-preference");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/encod|frame format|VideoEncoder|codec/i.test(message)) throw error;
    result = await go("prefer-software");
  }
  return result.getBlob();
}

async function run(id: string) {
  let release = () => {};
  try {
    const project = await getProject(id);
    const settings = await getSettings();
    const url = (f: string) => projectFileUrl(id, f);
    const base = buildVideoProps(project, url);
    const want = videoDurationInFrames(base);

    // ① 화면만 (자막·글자·첫 화면·소리 없이)
    let last = 0;
    const step = (label: string) => (p: number) => {
      if (p - last < 0.05 && p < 1) return;
      last = p;
      void setUhd(id, { step: `${label} ${Math.round(p * 100)}%` }).catch(() => undefined);
    };
    await setUhd(id, { step: "자막 없는 화면을 만드는 중 (1/3)" });
    const footage = await render({ ...base, layer: "footage", bgmSrc: null }, { muted: true, scale: 1, onProgress: step("자막 없는 화면을 만드는 중 (1/3)") });

    // ② Vmake 4K (Fast 4K - Video Quality Repair, PC판과 같은 기능)
    await setUhd(id, { step: "Vmake로 4K 화질을 올리는 중 (2/3) — 몇 분 걸려요" });
    const resultUrl = await vmakeErase(
      new Uint8Array(await footage.arrayBuffer()),
      { ak: settings.vmakeKey ?? "", sk: settings.vmakeSecret ?? "" },
      {
        tool: "SKM0011",
        log: (m) => {
          console.log(`[4k] vmake ${m}`);
          if (/올리는 중/.test(m)) void setUhd(id, { step: `Vmake로 4K 화질을 올리는 중 (2/3) — ${m}` }).catch(() => undefined);
        },
      },
    );
    await setUhd(id, { step: "4K 영상을 받는 중 (2/3)" });
    const clean = await vmakeDownload(resultUrl);
    await fs.writeFile(projectFilePath(id, "out/4k_clean.mp4"), new Blob([clean as BlobPart], { type: "video/mp4" }));
    // 화질 올리기가 길이를 바꾸면 자막이 어긋나니 멈춘다 (PC판과 같은 ±0.15초)
    const got = await durationFrames(clean);
    if (!got || Math.abs(got / 30 - want / FPS) > 0.15)
      throw new Error(`4K 영상 길이가 달라졌어요 (원래 ${(want / FPS).toFixed(2)}초 · 4K ${(got / 30).toFixed(2)}초) — 자막이 어긋나서 멈췄어요`);

    // ③ 4K 화면 위에 자막·글자·첫 화면 + 나레이션·배경음악 (2배 크기 = 2160×3840)
    const inlined = await inlineNarration(base);
    release = inlined.release;
    const cleanUrl = URL.createObjectURL(new Blob([clean as BlobPart], { type: "video/mp4" }));
    const prevRelease = release;
    release = () => {
      prevRelease();
      URL.revokeObjectURL(cleanUrl);
    };
    last = 0;
    await setUhd(id, { step: "4K 화면에 자막을 넣는 중 (3/3)" });
    const video = await render({ ...inlined.props, layer: "overlay", bgVideoSrc: cleanUrl }, { muted: false, scale: 2, onProgress: step("4K 화면에 자막을 넣는 중 (3/3)") });
    await fs.writeFile(projectFilePath(id, "out/video_4k.mp4"), video);

    let thumbFile: string | undefined;
    try {
      const still = await renderStillOnWeb({
        composition: { id: "Still", component: Thumbnail as React.FC<never>, width: VIDEO_WIDTH, height: VIDEO_HEIGHT, fps: FPS, durationInFrames: 1, defaultProps: base as never },
        inputProps: base as never,
        frame: 0,
        scale: 2,
      });
      await fs.writeFile(projectFilePath(id, "out/thumbnail_4k.jpg"), await still.blob({ format: "jpeg", quality: 0.92 }));
      thumbFile = "out/thumbnail_4k.jpg";
    } catch (error) {
      console.warn("[4k] thumbnail failed", error);
    }

    await setUhd(id, {
      status: "done",
      step: "",
      file: "out/video_4k.mp4",
      thumbFile,
      finishedAt: new Date().toISOString(),
      fromRender: project.render.finishedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[4k] failed", error);
    await setUhd(id, { status: "error", step: "", error: message.slice(0, 500), finishedAt: new Date().toISOString() }).catch(() => undefined);
  } finally {
    release();
    running.delete(id);
  }
}

export async function startUhd(id: string): Promise<Project> {
  const project = await getProject(id);
  if (!project.shop) throw new BadRequestError("쇼핑숏폼에서만 쓸 수 있어요.");
  if (project.render.status !== "done" || !project.render.outputFile) throw new BadRequestError("완성본(MP4)을 먼저 만들어 주세요.");
  if (running.has(id)) throw new BadRequestError("이미 4K로 만드는 중이에요.");
  const settings = await getSettings();
  if (!settings.vmakeKey || !settings.vmakeSecret) throw new BadRequestError("설정에서 Vmake 키를 넣어 주세요.");
  const queued = await updateProject(id, (p) =>
    p.shop ? { ...p, shop: { ...p.shop, uhd: { status: "running" as const, step: "준비 중", startedAt: new Date().toISOString() } } } : p,
  );
  running.add(id);
  void run(id);
  return queued;
}
