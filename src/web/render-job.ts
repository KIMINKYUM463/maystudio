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
  let release = () => {};
  try {
    const project = await getProject(id);
    // 메이 12/20 수강생 「받은 mp4에 첫 문장 목소리가 없어」(미리보기엔 있음): 렌더러가 장면 목소리 파일을 못 읽으면
    // 조용히 빼고 만든다. 목소리를 먼저 메모리로 읽어 PCM(wav)으로 넘겨, 파일 읽기·디코딩 실패로 빠지는 일을 막는다.
    const inlined = await inlineNarration(buildVideoProps(project, (f) => projectFileUrl(id, f)));
    release = inlined.release;
    const props = inlined.props;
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
    const videoBlob = await result.getBlob();
    await save(id, "out/video.mp4", videoBlob);

    const still = async (component: React.FC<never>, width: number, height: number, inputProps: object, file: string) => {
      // 메이 12/16 「MP4 미리보기가 까매」: 썸네일이 통째로 까만 그림으로 저장됐다(글꼴·사진이 다 뜨기 전 프레임).
      // 까만 그림이면 두 번까지 다시 그리고, 그래도 까마면 완성 영상의 첫 화면(커버)을 쓴다.
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await renderStillOnWeb({
          composition: { id: "Still", component, width, height, fps: FPS, durationInFrames: 1, defaultProps: inputProps as never },
          inputProps: inputProps as never,
          frame: 0,
        });
        const blob = await r.blob({ format: "jpeg", quality: 0.9 });
        if (!(await isBlank(blob))) return save(id, file, blob);
        await new Promise((ok) => setTimeout(ok, 500));
      }
      const first = await firstFrame(videoBlob).catch(() => null);
      if (first) await save(id, file, first);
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
    release();
    running.delete(id);
  }
}

type Props = ReturnType<typeof buildVideoProps>;

/** Scene voices → in-memory 16-bit wav blob URLs (decoded by the browser up front). A voice that fails keeps its URL. */
export async function inlineNarration(props: Props): Promise<{ props: Props; release: () => void }> {
  const urls: string[] = [];
  const cache = new Map<string, string>();
  const scenes = await Promise.all(
    props.scenes.map(async (scene) => {
      if (!scene.audioSrc) return scene;
      try {
        let url = cache.get(scene.audioSrc);
        if (!url) {
          const res = await fetch(scene.audioSrc);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await res.arrayBuffer());
          url = URL.createObjectURL(toWav(audio));
          urls.push(url);
          cache.set(scene.audioSrc, url);
        }
        return { ...scene, audioSrc: url };
      } catch (error) {
        console.warn("[render] narration preload failed, using the file directly", scene.audioSrc, error);
        return scene;
      }
    }),
  );
  return { props: { ...props, scenes }, release: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

function toWav(audio: AudioBuffer): Blob {
  const channels = Math.min(2, audio.numberOfChannels);
  const frames = audio.length;
  const buf = new ArrayBuffer(44 + frames * channels * 2);
  const v = new DataView(buf);
  const text = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + frames * channels * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, audio.sampleRate, true);
  v.setUint32(28, audio.sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const x = Math.max(-1, Math.min(1, data[c][i]));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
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

/** 그림이 (거의) 까만지: 작게 줄여 밝기 평균을 본다. */
async function isBlank(blob: Blob): Promise<boolean> {
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(27, 48);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0, 27, 48);
    bitmap.close();
    const data = ctx.getImageData(0, 0, 27, 48).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    return sum / (data.length / 4) / 3 < 4;
  } catch {
    return false;
  }
}

/** 완성 영상의 첫 화면을 JPEG 로 (썸네일이 까맣게만 나올 때 대신 쓴다). */
async function firstFrame(video: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(video);
  try {
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.src = url;
    await new Promise<void>((ok, fail) => {
      el.onloadeddata = () => ok();
      el.onerror = () => fail(new Error("video"));
      setTimeout(() => fail(new Error("timeout")), 10_000);
    });
    el.currentTime = 0; // 0번 화면 = 커버
    await new Promise<void>((ok) => {
      el.onseeked = () => ok();
      setTimeout(ok, 3_000);
    });
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext("2d")!.drawImage(el, 0, 0);
    return await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}
