import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, authToken } from "@/lib/auth-token";

/**
 * Password lock for when the app is reachable from the internet (Cloudflare tunnel to mayaistudio.com).
 * Set MAYSTUDIO_PASSWORD in .env.local to turn it on; visitors type it once on /login (30-day cookie). Work on this computer (localhost) is never asked;
 * followers' pages stay public: the link page, its /go redirects and the media it shows.
 */
// /may-copy.js: the phone 「메이」 bookmark loads it on Coupang's page, where our login cookie is not sent.
// /fonts/: 메이 12/16 수강생 「Invalid font data in ArrayBuffer」 — 글꼴 요청에 비밀번호가 안 붙으면 401 글자가 글꼴로 들어가 렌더 실패·미리보기 검은 화면.
// /receive: 메이 12/26 휴대폰으로 받기 — 휴대폰은 비밀번호를 모른다(영상은 PC가 직접 보내고 이 화면엔 아무것도 없다)
const PUBLIC = [/^\/receive\/?$/, /^\/links\/?$/, /^\/go\//, /^\/api\/files\//, /^\/icon\.svg$/, /^\/may-copy\.js$/, /^\/fonts\//];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export async function proxy(request: NextRequest) {
  const password = process.env.MAYSTUDIO_PASSWORD;
  if (!password) return NextResponse.next();
  // Tunnel traffic always carries Cloudflare's visitor header; direct local use never does.
  const local = LOCAL_HOST.test(request.headers.get("host") ?? "") && !request.headers.get("cf-connecting-ip");
  if (local) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname === "/login" || pathname === "/auth/login") return NextResponse.next();
  if (request.method === "GET" && PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  if (request.cookies.get(AUTH_COOKIE)?.value === (await authToken(password))) return NextResponse.next();

  // Pages go to our own password screen; anything else (files, scripts) just gets 401.
  if (request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return new NextResponse("비밀번호가 필요해요.", { status: 401 });
}

export const config = {
  // Static build files load without a password so the prompt itself and the link page render.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
