import { AUTH_COOKIE, authToken } from "@/lib/auth-token";

// /api 밖에 둔다: 웹사이트판 서비스워커는 /api 요청을 브라우저 안에서 처리하기 때문.
export async function POST(request: Request) {
  const password = process.env.MAYSTUDIO_PASSWORD;
  const given = String(((await request.json().catch(() => ({}))) as { password?: unknown }).password ?? "");
  if (!password || given !== password) {
    return Response.json({ error: "비밀번호가 맞지 않아요." }, { status: 401 });
  }
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return new Response(null, {
    status: 204,
    headers: {
      "Set-Cookie": `${AUTH_COOKIE}=${await authToken(password)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure}`,
    },
  });
}
