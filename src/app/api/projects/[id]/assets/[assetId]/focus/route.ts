import { route } from "@/lib/server/http";
import { ensureFocusX } from "@/lib/server/photo-focus";

type Ctx = { params: Promise<{ id: string; assetId: string }> };

/** Where to cut this photo for a 9:16 video (asks the AI once, then reuses the saved value). */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  return Response.json({ focusX: await ensureFocusX(id, assetId) });
});
