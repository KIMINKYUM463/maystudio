import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { FFMPEG, FFMPEG_ENV, FFMPEG_FULL } from "./audio-trim";

/**
 * 30프레임 무료 보간 (메이 12/10): Replicate Wan clips come at 16fps and a forward move looks jerky. Instead of
 * Replicate's paid interpolation (+$0.015) or 720p (+$0.06), ffmpeg's motion interpolation fills in frames for free.
 * Returns the input unchanged if the clip is already ≥ 25fps or anything fails (e.g. no ffmpeg on the server).
 */
export async function smoothClip(buffer: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-smooth-"));
  const input = path.join(dir, "in.mp4");
  const output = path.join(dir, "out.mp4");
  const run = promisify(execFile);
  // Remotion's slim ffmpeg (often the only one on a server) has no minterpolate: keep the 16fps clip.
  if (!FFMPEG_FULL) return buffer;
  try {
    await fs.writeFile(input, buffer);
    const probe = await run(FFMPEG, ["-hide_banner", "-i", input], { timeout: 30_000, env: FFMPEG_ENV }).catch((e: { stderr?: string }) => ({ stdout: "", stderr: e.stderr ?? "" }));
    const fps = Number(/(\d+(?:\.\d+)?) fps/.exec(`${probe.stdout}${probe.stderr}`)?.[1] ?? 0);
    if (!fps || fps >= 25) return buffer;
    await run(
      FFMPEG,
      ["-hide_banner", "-y", "-i", input, "-vf", "minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-an", output],
      { timeout: 180_000, env: FFMPEG_ENV },
    );
    const out = await fs.readFile(output);
    return out.length > 10_000 ? out : buffer;
  } catch {
    return buffer;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
