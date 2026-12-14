import { pollAssetAnimate, startAssetAnimate, stopAssetAnimate } from "@/lib/server/animate-asset";
import { readJsonBody, route } from "@/lib/server/http";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string; assetId: string }> };

const bodySchema = z.object({
  promptType: z.string().max(20).optional(),
  withPeople: z.boolean().optional(),
  /** 영상 속 사람: none / same / family / couple (메이 12/13) */
  peopleMode: z.enum(["none", "same", "family", "couple"]).optional(),
  /** 검수 고칠 점 (English) added to this one remake. */
  fix: z.string().max(800).optional(),
  /** Make the clip from the draft image; the draft becomes the photo when the clip is done. */
  fromDraft: z.boolean().optional(),
});

/** Starts a Replicate image-to-video job for this photo (Flow replacement). */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  const body = bodySchema.parse((await readJsonBody(request).catch(() => ({}))) ?? {});
  return Response.json(await startAssetAnimate(id, assetId, body), { status: 202 });
});

/** Polls the in-flight job and attaches the mp4 when Replicate finishes. */
export const GET = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json(await pollAssetAnimate(id, assetId));
});

/** 「멈추기」: takes a finished clip if there is one, otherwise cancels the job and frees the photo. */
export const DELETE = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json(await stopAssetAnimate(id, assetId));
});
