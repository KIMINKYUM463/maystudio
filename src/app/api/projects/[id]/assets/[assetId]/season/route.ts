import { route } from "@/lib/server/http";
import { discardDraftImage, pollSeasonImage, promoteDraftImage, startSeasonImage, undoSeasonImage } from "@/lib/server/season-asset";

type Ctx = { params: Promise<{ id: string; assetId: string }> };

/** Starts an AI season image for this photo (photo → seasonal 9:16 image, before the AI clip). */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json(await startSeasonImage(id, assetId), { status: 202 });
});

/** Polls the job and swaps the photo for the season image when Replicate finishes. */
export const GET = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json(await pollSeasonImage(id, assetId));
});

/** Puts the original photo back. */
export const DELETE = route(async (request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  // ?draft=1: throw away the new image tried on a photo that has a clip.
  if (new URL(request.url).searchParams.get("draft")) return Response.json({ project: await discardDraftImage(id, assetId) });
  return Response.json({ project: await undoSeasonImage(id, assetId) });
});

/** The new (draft) image becomes the photo; the clip stays. */
export const PATCH = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json({ project: await promoteDraftImage(id, assetId) });
});
