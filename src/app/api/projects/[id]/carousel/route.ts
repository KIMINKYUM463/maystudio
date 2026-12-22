import { route } from "@/lib/server/http";
import { startCarouselRender } from "@/lib/server/carousel-job";
import { updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  return Response.json({ project: await startCarouselRender(id) });
});

/** 메이 12/22 「생성된 캐러셀 내역을 없앨 수 있어? 처음 생성하는 것처럼」: 장·문구·캡션·만든 결과를 비운다. 글자·로고 모양은 그대로. */
export const DELETE = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const project = await updateProject(id, (p) => ({
    ...p,
    carousel: {
      ...p.carousel,
      slides: [],
      caption: "",
      pinnedComment: "",
      status: "idle",
      error: undefined,
      files: [],
      renderedAt: undefined,
      renderedSig: undefined,
    },
  }));
  return Response.json({ project });
});
