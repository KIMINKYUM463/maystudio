/**
 * 블로그 사진 찾기 (메이 12/21 수강생 제안, 시험 중): 숙소 이름으로 네이버 블로그 후기를 찾고 글 속 사진 주소를 모은다.
 * 블로그 사진은 블로거 것이라 그대로 쓰지 않는다 — 가족 콘셉트로 새로 그릴 참고 사진으로만 쓴다(메이 규칙: 블로그 사진은 참고만).
 */
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
export const BLOG_PHOTO_RE = /^https:\/\/postfiles\.pstatic\.net\/[A-Za-z0-9_.\-/%~]+$/;

async function text(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": UA }, cache: "no-store" });
  if (!res.ok) throw new Error(`네이버 응답 ${res.status}`);
  return res.text();
}

export type BlogPhoto = { url: string; post: string };

export async function findBlogPhotos(query: string, maxPosts = 6, perPost = 12): Promise<BlogPhoto[]> {
  const search = await text("https://search.naver.com/search.naver?ssc=tab.blog.all&query=" + encodeURIComponent(query));
  const posts = [...new Set(search.match(/blog\.naver\.com\/[A-Za-z0-9_-]+\/\d{9,}/g) ?? [])].slice(0, maxPosts);
  const lists = await Promise.all(
    posts.map(async (p) => {
      const [, blogId, logNo] = p.split("/");
      try {
        const html = await text(`https://blog.naver.com/PostView.naver?blogId=${blogId}&logNo=${logNo}`);
        // 글에 숙소 이름(첫 낱말)이 없으면 다른 곳 글일 수 있어 뺀다.
        const key = query.trim().split(/\s+/).find((w) => w.length >= 2 && !/[시군구도]$/.test(w)) ?? "";
        if (key && !html.includes(key)) return [];
        const urls = [...new Set(html.match(/https:\/\/postfiles\.pstatic\.net\/[^"?\s]+/g) ?? [])].filter((u) => BLOG_PHOTO_RE.test(u) && !/\.gif$/i.test(u));
        return urls.slice(0, perPost).map((url) => ({ url, post: `https://blog.naver.com/${blogId}/${logNo}` }));
      } catch {
        return [];
      }
    }),
  );
  return lists.flat().slice(0, 48);
}

export async function blogPhotoBytes(url: string): Promise<Response> {
  if (!BLOG_PHOTO_RE.test(url)) return Response.json({ error: "블로그 사진 주소가 아니에요." }, { status: 400 });
  const res = await fetch(`${url}?type=w966`, { headers: { "user-agent": UA, referer: "https://blog.naver.com/" }, cache: "no-store" });
  if (!res.ok) return Response.json({ error: `사진을 못 받았어요 (${res.status})` }, { status: 502 });
  return new Response(await res.arrayBuffer(), { headers: { "content-type": res.headers.get("content-type") ?? "image/jpeg", "cache-control": "private, max-age=3600" } });
}
