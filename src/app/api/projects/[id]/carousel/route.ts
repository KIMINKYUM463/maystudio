import { route } from "@/lib/server/http";
import { startCarouselRender } from "@/lib/server/carousel-job";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  return Response.json({ project: await startCarouselRender(id) });
});
