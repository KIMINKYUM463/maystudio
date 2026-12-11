import sharp from "sharp";
import { z } from "zod";
import type { RoomOption } from "../import-parser";
import type { Settings } from "../types";
import { extractJson } from "./llm";
import { askVision, visionReady, type Photo } from "./photo-classify";

/**
 * Which room the reel shows (메이 2026-12-10: "우주선 모양 방을 받아야 하는데 제일 비싼 방이 아니면?"):
 * the AI reads the reference reel's script and looks at each room's first photo, and picks the room that reel shows.
 * No reference / no AI key / unsure → undefined (the caller falls back to the priciest room).
 */
const PROMPT = (ref: string, rooms: string) => `A Korean travel reel about this stay is being remade. The most-viewed reel about it said:
"${ref.slice(0, 1200)}"
Each photo below is the first photo of one bookable room type (index N = room N):
${rooms}
Which room does that reel most likely show or sell (its look, shape, size, beds, capacity, view, private bath…)?
If the reel says nothing that points to one room, answer -1.
JSON only: {"room": N}`;

export async function pickRoomByReference(options: RoomOption[], refScript: string, settings: Settings): Promise<number | undefined> {
  if (options.length < 2 || !refScript.trim() || !visionReady(settings)) return undefined;
  const photos: Photo[] = [];
  for (const [index, room] of options.entries()) {
    try {
      const res = await fetch(room.images[0].url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const small = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize(512, 512, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
      photos.push({ index, mime: "image/jpeg", data: small.toString("base64") });
    } catch {
      // that room is judged by its name and facts only
    }
  }
  const rooms = options.map((r, i) => `- room ${i}: ${r.name} · ${r.price ? `${r.price.toLocaleString("ko-KR")}원` : ""} · ${r.detail.slice(0, 160)}`).join("\n");
  try {
    const answer = z.object({ room: z.number().int() }).parse(extractJson(await askVision(settings, photos, PROMPT(refScript, rooms))));
    return answer.room >= 0 && answer.room < options.length ? answer.room : undefined;
  } catch {
    return undefined;
  }
}
