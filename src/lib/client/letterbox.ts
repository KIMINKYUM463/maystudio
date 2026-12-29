/**
 * 위아래 검은 띠 찾기 (메이 12/29 「가로 화면 영상이 세로 영상에 위아래가 안 맞는데 꽉 채우는 버튼」).
 * 더우인·틱톡 영상은 세로 파일 안에 가로 화면을 넣고 위아래를 검게(글자 넣어서) 채운 게 많다.
 * 그 띠가 몇 %인지 브라우저에서 몇 프레임만 읽어 잰다(무료) → 세로 화면을 꽉 채우는 확대·위치를 돌려준다.
 */
const W = 48;
const H = 160;

/** 한 줄이 "띠"인지: 거의 다 어두운 줄 (띠 위의 흰 글자는 일부라 괜찮다) */
function barRows(px: Uint8ClampedArray): boolean[] {
  const rows: boolean[] = [];
  for (let y = 0; y < H; y++) {
    let dark = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const g = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
      if (g < 34) dark++;
    }
    rows.push(dark / W >= 0.85);
  }
  return rows;
}

/** 가장자리에서 띠가 어디까지인지(줄 수): 띠 줄이 85% 이상이고 마지막 줄도 띠인 가장 깊은 곳, 화면 45%까지만 */
function edgeDepth(bar: boolean[]): number {
  let best = 0;
  let count = 0;
  const max = Math.floor(bar.length * 0.45);
  for (let k = 1; k <= max; k++) {
    if (bar[k - 1]) count++;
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
    let all: boolean[] | null = null;
    for await (const f of sink.canvasesAtTimestamps(ts)) {
      if (!f) continue;
      ctx.drawImage(f.canvas as CanvasImageSource, 0, 0, W, H);
      const rows = barRows(ctx.getImageData(0, 0, W, H).data);
      all = all ? all.map((b, i) => b && rows[i]) : rows;
    }
    if (!all) return null;
    const top = edgeDepth(all) / H;
    const bottom = edgeDepth([...all].reverse()) / H;
    // 화면에 보이는 높이: 9:16보다 넓은 영상은 높이 전체, 더 좁은(긴) 영상은 위아래가 잘려 보인다
    const shown = Math.min(1, aspect / (9 / 16));
    const cut = (1 - shown) / 2;
    const vt = Math.max(0, (top - cut) / shown);
    const vb = Math.max(0, (bottom - cut) / shown);
    if (vt + vb < 0.03) return null;
    const content = 1 - vt - vb;
    // 16:9 가로 화면이 세로 파일에 들어가면 내용은 높이의 약 32% → 3.2배 확대. 그보다 훨씬 작으면 잘못 본 것
    if (content < 0.27) return null;
    const zoom = Math.min(MAX_ZOOM, Math.round((1 / content) * 100 + 1) / 100); // 1% 더 키워 가장자리 실선이 안 남게
    const panY = Math.round(-zoom * ((vt - vb) / 2) * 1000) / 1000;
    return { zoom, panX: 0, panY };
  } finally {
    input.dispose?.();
  }
}
