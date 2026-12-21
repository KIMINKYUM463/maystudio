import { route } from "@/lib/server/http";
import { blogPhotoBytes } from "@/lib/server/blog-photos";

/** 블로그 사진 한 장 (postfiles.pstatic.net만, 브라우저는 네이버 사진을 직접 못 받아서 서버가 대신). */
export const GET = route(async (request: Request) => blogPhotoBytes(new URL(request.url).searchParams.get("u") ?? ""));
