import { route } from "@/lib/server/http";

/**
 * 임시 확인용 (메이 12/21): 실제 서버(Vercel)에서 네이버 블로그 검색·글·사진을 받을 수 있는지만 본다.
 * 검색어·주소는 고정(아무 주소나 대신 받아 주는 통로가 되지 않게). 확인 끝나면 지운다.
 */
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function get(url: string, referer?: string) {
  const res = await fetch(url, { headers: { "user-agent": UA, ...(referer ? { referer } : {}) }, cache: "no-store" });
  return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
}

export const GET = route(async () => {
  const search = await get("https://search.naver.com/search.naver?ssc=tab.blog.all&query=" + encodeURIComponent("춘천 크라크라 낚시펜션"));
  const links = [...new Set(search.body.toString("utf8").match(/blog\.naver\.com\/[A-Za-z0-9_-]+\/\d{9,}/g) ?? [])];
  const post = await get("https://blog.naver.com/PostView.naver?blogId=hansso0422&logNo=223706199906");
  const photos = [...new Set(post.body.toString("utf8").match(/https:\/\/postfiles\.pstatic\.net\/[^"?]+/g) ?? [])];
  const image = photos[0] ? await get(photos[0] + "?type=w966", "https://blog.naver.com/") : null;
  return Response.json({
    search: { status: search.status, links: links.length },
    post: { status: post.status, photos: photos.length },
    image: image ? { status: image.status, bytes: image.body.length, jpeg: image.body[0] === 0xff && image.body[1] === 0xd8 } : null,
  });
});
