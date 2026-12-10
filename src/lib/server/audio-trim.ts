import { execFile } from "node:child_process";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/** Silence kept at each edge so words don't start or stop abruptly. */
const KEEP_SEC = 0.05;
/** Below this level counts as silence (TTS breaths and room tone sit around -50dB). */
const NOISE_DB = -40;

/**
 * Which ffmpeg to run: one on PATH (full build, e.g. Homebrew) first, else the one Remotion ships for this platform
 * (node_modules/@remotion/compositor-<platform>/ffmpeg, a slim build: no minterpolate/afade — see FFMPEG_FULL).
 * The slim one is built with shared libraries, so its folder goes on the library path (FFMPEG_ENV).
 */
function findFfmpeg(): { cmd: string; dir: string | null } {
  const onPath = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"));
  const system = onPath.find((f) => existsSync(f));
  if (system) return { cmd: system, dir: null };
  const root = path.join(process.cwd(), "node_modules", "@remotion");
  let dirs: string[] = [];
  try {
    dirs = readdirSync(root).filter((d) => d.startsWith("compositor-")).map((d) => path.join(root, d));
  } catch {
    /* no Remotion packages */
  }
  for (const dir of dirs) {
    const cmd = path.join(dir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    if (existsSync(cmd)) return { cmd, dir };
  }
  return { cmd: "ffmpeg", dir: null };
}
const found = findFfmpeg();
export const FFMPEG = found.cmd;
/** Env for running FFMPEG (library path for Remotion's shared-library build). */
export const FFMPEG_ENV: NodeJS.ProcessEnv = found.dir
  ? { ...process.env, LD_LIBRARY_PATH: [found.dir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"), DYLD_LIBRARY_PATH: [found.dir, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(":") }
  : process.env;
/** False when only Remotion's slim ffmpeg is available (no motion interpolation). */
export const FFMPEG_FULL = !found.dir;

export type Silence = { start: number; end: number };

/** Parses ffmpeg silencedetect output; a silence still open at the end runs to `duration`. */
export function parseSilences(log: string, duration: number): Silence[] {
  const silences: Silence[] = [];
  let open: number | null = null;
  for (const match of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Number(match[2]);
    if (match[1] === "start") open = Math.max(0, t);
    else if (open !== null) {
      silences.push({ start: open, end: t });
      open = null;
    }
  }
  if (open !== null) silences.push({ start: open, end: duration });
  return silences;
}

/** The part worth keeping: drop leading and trailing silence, keep pauses inside the sentence. */
export function speechWindow(silences: Silence[], duration: number): { start: number; end: number } | null {
  const lead = silences.find((s) => s.start <= 0.01);
  const tail = silences.find((s) => s.end >= duration - 0.01 && s.start > 0.01);
  const start = lead ? Math.max(0, lead.end - KEEP_SEC) : 0;
  const end = tail ? Math.min(duration, tail.start + KEEP_SEC) : duration;
  // Nothing to trim, or the clip is (almost) all silence: leave it alone.
  if (end - start < 0.3 || (start < 0.02 && end > duration - 0.02)) return null;
  return { start, end };
}

/**
 * Cuts the silence TTS engines put before and after each line (0.2~0.45s each on Typecast), which
 * otherwise adds up to ~1s dead air between subtitles. Returns the input unchanged if anything fails.
 */
export async function trimSpeechSilence(buffer: Buffer, ext: string, duration: number): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-tts-"));
  const input = path.join(dir, `in.${ext}`);
  const output = path.join(dir, "out.mp3");
  try {
    await fs.writeFile(input, buffer);
    const run = promisify(execFile);
    const detect = await run(FFMPEG, ["-hide_banner", "-i", input, "-af", `silencedetect=noise=${NOISE_DB}dB:d=0.08`, "-f", "null", "-"], {
      timeout: 30_000,
      maxBuffer: 4 << 20,
      env: FFMPEG_ENV,
    });
    const window = speechWindow(parseSilences(`${detect.stdout}${detect.stderr}`, duration), duration);
    if (!window) return buffer;
    await run(
      FFMPEG,
      ["-hide_banner", "-y", "-i", input, "-af", `atrim=start=${window.start.toFixed(3)}:end=${window.end.toFixed(3)},asetpts=PTS-STARTPTS`, "-c:a", "libmp3lame", "-b:a", "128k", output],
      { timeout: 30_000, env: FFMPEG_ENV },
    );
    return await fs.readFile(output);
  } catch {
    return buffer;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Cuts [start, end) out of one long narration take (mp3 out), optionally changing the pace without pitch. */
export async function cutAudio(buffer: Buffer, start: number, end: number, tempo = 1): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-cut-"));
  const input = path.join(dir, "in.mp3");
  const output = path.join(dir, "out.mp3");
  try {
    await fs.writeFile(input, buffer);
    const filters = [`atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)}`, "asetpts=PTS-STARTPTS"];
    if (Math.abs(tempo - 1) > 0.01) filters.push(`atempo=${Math.min(2, Math.max(0.5, tempo)).toFixed(2)}`);
    await promisify(execFile)(FFMPEG, ["-hide_banner", "-y", "-i", input, "-af", filters.join(","), "-c:a", "libmp3lame", "-b:a", "128k", output], {
      timeout: 60_000,
      env: FFMPEG_ENV,
    });
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Keeps only the given time ranges of a take and joins them (pauses between them removed), mp3 out. */
export async function joinRanges(buffer: Buffer, ranges: Array<{ start: number; end: number }>, tempo = 1): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-join-"));
  const input = path.join(dir, "in.mp3");
  const output = path.join(dir, "out.mp3");
  try {
    await fs.writeFile(input, buffer);
    // 12ms fade at every cut so joins never click (메이 12/10 「TTS 끊은 부분이 깨끗하게 잘리지 않았어」).
    const parts = ranges.map((r, i) => {
      const len = Math.max(0.03, r.end - r.start);
      // 12ms ramp in/out with the volume filter (Remotion's slim ffmpeg has no afade).
      const ramp = `volume='min(1,min(t/0.012,(${len.toFixed(3)}-t)/0.012))':eval=frame`;
      return `[0:a]atrim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},asetpts=PTS-STARTPTS,${ramp}[a${i}]`;
    });
    const joined = `${ranges.map((_, i) => `[a${i}]`).join("")}concat=n=${ranges.length}:v=0:a=1[j]`;
    const pace = Math.abs(tempo - 1) > 0.01 ? `;[j]atempo=${Math.min(2, Math.max(0.5, tempo)).toFixed(2)}[out]` : "";
    await promisify(execFile)(
      FFMPEG,
      ["-hide_banner", "-y", "-i", input, "-filter_complex", `${parts.join(";")};${joined}${pace}`, "-map", pace ? "[out]" : "[j]", "-c:a", "libmp3lame", "-b:a", "128k", output],
      { timeout: 60_000, env: FFMPEG_ENV },
    );
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Silences in a take (ffmpeg silencedetect), for snapping cut points onto real quiet instead of guessed timings. */
export async function detectSilences(buffer: Buffer, duration: number, noiseDb = -38, minSec = 0.04): Promise<Silence[]> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-sil-"));
  const input = path.join(dir, "in.mp3");
  try {
    await fs.writeFile(input, buffer);
    const r = await promisify(execFile)(FFMPEG, ["-hide_banner", "-i", input, "-af", `silencedetect=noise=${noiseDb}dB:d=${minSec}`, "-f", "null", "-"], {
      timeout: 60_000,
      maxBuffer: 8 << 20,
      env: FFMPEG_ENV,
    });
    return parseSilences(`${r.stdout}${r.stderr}`, duration);
  } catch {
    return [];
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
