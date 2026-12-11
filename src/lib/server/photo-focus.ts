import sharp from "sharp";
import type { Project, Settings } from "../types";
import { extractJson } from "./llm";
import { askVision, visionReady } from "./photo-classify";
import { getProject, getSettings, projectFilePath, updateProject } from "./store";
import { promises as fs } from "node:fs";

/**
 * Where to cut a wide photo into a 9:16 strip (메이 2026-12-11: the 「야외 노천탕」 photo was cut to the pillar and garden and
 * the bubbling tub fell out — sharp's "attention" crop picks the busiest area, not the thing the photo is about).
 * The AI reads the photo's label and returns the horizontal centre (0–1) of the strip that keeps that subject whole.
 */
const PROMPT = (label: string) => `This hotel photo is labelled "${label}". It will be cropped to a narrow vertical 9:16 strip (full height, about a third of the width) for a phone video.
Choose where the strip should be so the main subject named in the label (for example the bath or pool itself, the bed, the view) stays inside it as completely as possible and looks centred. Prefer the subject over pillars, walls or empty garden.
Answer only JSON: {"x":0.42} where x is the horizontal centre of the strip, 0 = left edge, 1 = right edge.`;

/** Width ÷ height above which a photo is cut for a vertical video. */
export function needsVerticalCrop(width: number, height: number): boolean {
  return width > 0 && height > 0 && width / height > 9 / 16 + 0.02;
}

async function askFocusX(settings: Settings, bytes: Buffer, label: string): Promise<number | null> {
  if (!visionReady(settings)) return null;
  const small = await sharp(bytes).rotate().resize(768, 768, { fit: "inside" }).jpeg({ quality: 75 }).toBuffer();
  const text = await askVision(settings, [{ index: 0, mime: "image/jpeg", data: small.toString("base64") }], PROMPT(label || "숙소 사진"));
  const x = Number((extractJson(text) as { x?: unknown })?.x);
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : null;
}

/** The saved crop centre of a photo, asking the AI once (and saving it) when there is none yet. 0.5 when unknown. */
export async function ensureFocusX(projectId: string, assetId: string, bytes?: Buffer): Promise<number> {
  const [project, settings] = await Promise.all([getProject(projectId), getSettings()]);
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) return 0.5;
  if (typeof asset.focusX === "number") return asset.focusX;
  const data = bytes ?? (await fs.readFile(projectFilePath(projectId, asset.file)));
  const meta = await sharp(data).metadata();
  if (!needsVerticalCrop(meta.width ?? 0, meta.height ?? 0)) return 0.5;
  const x = await askFocusX(settings, data, asset.label ?? "").catch(() => null);
  if (x === null) return 0.5;
  await updateProject(projectId, (p: Project) => ({
    ...p,
    assets: p.assets.map((a) => (a.id === assetId && typeof a.focusX !== "number" ? { ...a, focusX: x } : a)),
  }));
  return x;
}
