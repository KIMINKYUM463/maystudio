/**
 * 위아래 띠(검은색·흰색·단색·흐린 배경) 찾기 (메이 12/29 「가로 화면 영상이 세로 영상에 위아래가 안 맞는데 꽉 채우는 버튼」).
 * 더우인·틱톡 영상은 세로 파일 안에 가로 화면을 넣고 위아래를 검게(글자 넣어서) 채운 게 많다.
 * 그 띠가 몇 %인지 브라우저에서 몇 프레임만 읽어 잰다(무료) → 세로 화면을 꽉 채우는 확대·위치를 돌려준다.
 */
const W = 72;
const H = 160;

type Row = { hard: boolean; grad: number; g: Float32Array };

/**
 * 한 줄 재기 (메이 12/29 「버튼 하나 누르면 꽉 차게」 — 검은 띠만이 아니라):
 * - hard: 거의 다 어둡거나(검은 띠) 거의 다 같은 색(흰색·단색 띠)
 * - grad: 옆 칸과의 밝기 차이 평균 — 흐리게 깔아 둔 배경은 아주 작다
 */
function readRows(px: Uint8ClampedArray): Row[] {
  const rows: Row[] = [];
  for (let y = 0; y < H; y++) {
    const g = new Float32Array(W);
    let dark = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      g[x] = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
      if (g[x] < 34) dark++;
    }
    const med = Array.from(g).sort((a, b) => a - b)[W >> 1];
    let same = 0;
    let grad = 0;
    for (let x = 0; x < W; x++) {
      if (Math.abs(g[x] - med) <= 14) same++;
      if (x) grad += Math.abs(g[x] - g[x - 1]);
    }
    rows.push({
      hard: dark / W >= 0.85 || same / W >= 0.88,
      grad: grad / (W - 1),
      g,
    });
  }
  return rows;
}

/**
 * 가장자리에서 띠가 어디까지인지(줄 수). bar = 띠 줄, ok = 띠 위 글자처럼 시간이 지나도 안 변하는 줄.
 * bar·ok 가 85% 이상이고 마지막 줄은 bar 인 가장 깊은 곳, 화면 45%까지만.
 */
function edgeDepth(bar: boolean[], ok: boolean[]): number {
  let best = 0;
  let count = 0;
  const max = Math.floor(bar.length * 0.45);
  for (let k = 1; k <= max; k++) {
    if (bar[k - 1] || ok[k - 1]) count++;
    if (bar[k - 1] && count / k >= 0.85) best = k;
  }
  return best;
}

/** 확대 최대 (서버 setCutFrame과 같게) */
export const MAX_ZOOM = 3.6;

export type FillFrame = { zoom: number; panX: number; panY: number };

/**
 * 영상의 여러 시각을 보고, 모든 프레임에서 띠인 줄만 띠로 친다(어두운 장면을 띠로 잘못 보지 않게).
 * 세로(9:16) 화면 기준으로 꽉 채우는 확대·위아래 위치를 돌려준다. 띠가 작으면(3% 미만) null.
 */
export async function fillFrameFor(
  file: Blob,
  times: number[],
  /** 흐린 배경 띠까지 찾기 — 하늘·벽도 흐려 보여서 컷 하나를 직접 누를 때만 */
  soft = false,
): Promise<FillFrame | null> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("이 브라우저에서는 영상을 읽지 못해요.");
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } =
    await import("mediabunny");
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const duration = await input.computeDuration();
    const aspect = track.displayWidth / Math.max(1, track.displayHeight);
    const sink = new CanvasSink(track, { width: W, height: H, fit: "fill" });
    const ts = [
      ...new Set(
        times.map((t) =>
          Math.min(Math.max(0, duration - 0.05), Math.max(0, t)),
        ),
      ),
    ];
    const frames: Row[][] = [];
    for await (const f of sink.canvasesAtTimestamps(ts)) {
      if (!f) continue;
      ctx.drawImage(f.canvas as CanvasImageSource, 0, 0, W, H);
      frames.push(readRows(ctx.getImageData(0, 0, W, H).data));
    }
    if (!frames.length) return null;
    // 모든 프레임에서 띠인 줄만 띠 (어두운 장면 하나로 잘못 보지 않게)
    const hard = frames[0].map((_, y) => frames.every((fr) => fr[y].hard));
    // 시간이 지나도 안 변하는 줄 (띠 위 글자) — 프레임이 2장 이상일 때만 안다
    const still = frames[0].map((_, y) => {
      if (frames.length < 2) return false;
      let d = 0;
      const a = frames[0][y].g;
      const b = frames[frames.length - 1][y].g;
      for (let x = 0; x < W; x++) d += Math.abs(a[x] - b[x]);
      return d / W < 3;
    });
    let top = edgeDepth(hard, still) / H;
    let bottom = edgeDepth([...hard].reverse(), [...still].reverse()) / H;
    if (soft && top + bottom < 0.03) {
      // 흐린 배경 띠: 가운데(영상) 줄보다 무늬가 훨씬 적은 줄. 위아래 둘 다 있어야 띠로 본다
      const grads = frames[0].map((_, y) =>
        Math.max(...frames.map((fr) => fr[y].grad)),
      );
      const mid = grads
        .slice(Math.floor(H * 0.4), Math.ceil(H * 0.6))
        .sort((a, b) => a - b);
      const limit = Math.max(1.2, 0.3 * mid[mid.length >> 1]);
      const blur = grads.map((g, y) => hard[y] || g < limit);
      const t = edgeDepth(blur, still) / H;
      const b = edgeDepth([...blur].reverse(), [...still].reverse()) / H;
      if (t >= 0.05 && b >= 0.05) {
        top = t;
        bottom = b;
      }
    }
    // 화면에 보이는 높이: 9:16보다 넓은 영상은 높이 전체, 더 좁은(긴) 영상은 위아래가 잘려 보인다
    const shown = Math.min(1, aspect / (9 / 16));
    const cut = (1 - shown) / 2;
    const vt = Math.max(0, (top - cut) / shown);
    const vb = Math.max(0, (bottom - cut) / shown);
    if (vt + vb < 0.03) return null;
    const content = 1 - vt - vb;
    // 16:9 가로 화면이 세로 파일에 들어가면 내용은 높이의 약 32% → 3.2배 확대. 그보다 훨씬 작으면 잘못 본 것
    if (content < 0.27) return null;
    const zoom = Math.min(MAX_ZOOM, Math.round((1 / content) * 103) / 100); // 3% 더 키워 띠 끝이 살짝 남지 않게
    const panY = Math.round(-zoom * ((vt - vb) / 2) * 1000) / 1000;
    return { zoom, panX: 0, panY };
  } finally {
    input.dispose?.();
  }
}
