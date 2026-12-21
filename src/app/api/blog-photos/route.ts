import { BadRequestError, route } from "@/lib/server/http";
import { findBlogPhotos } from "@/lib/server/blog-photos";

/** 숙소 이름 → 네이버 블로그 후기 사진 주소 (메이 12/21 시험 중). 웹판도 서버(Vercel)가 받는다(web-sw SERVER_ONLY). */
export const GET = route(async (request: Request) => {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  if (!q) throw new BadRequestError("숙소 이름이 필요해요.");
  return Response.json({ photos: await findBlogPhotos(q) });
});
