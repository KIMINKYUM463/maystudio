import { route } from "@/lib/server/http";

/**
 * 메이 12/13: the website edition (runs in the browser) can't read Replicate's newer file storage
 * (ai-gateway-outputs.*.r2.cloudflarestorage.com — no CORS, not in the relay), so this server fetches it.
 *
 * Preferred: ?id=<job id> with the student's own key in x-replicate-key (passed through, never stored, like the relay).
 * The server asks Replicate for that job and streams whatever file it points to — a new storage address from Replicate
 * keeps working without a code change (「리플리케이트가 또 저장 주소를 바꾸면?」).
 * Fallback: ?url= limited to Replicate's known file hosts.
 */
const KNOWN_HOSTS = [/^replicate\.delivery$/i, /^ai-gateway-outputs\.[a-z0-9]+\.r2\.cloudflarestorage\.com$/i];
const MAX_BYTES = 200_000_000;

function firstOutput(output: unknown): string | null {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return output.map(firstOutput).find(Boolean) ?? null;
  return null;
}

async function fileUrlFor(id: string, key: string): Promise<string | Response> {
  const res = await fetch(`https://api.replicate.com/v1/predictions/${id}`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return Response.json({ error: `리플리케이트 작업을 읽지 못했어요 (${res.status}).` }, { status: res.status === 401 ? 401 : 502 });
  const data = (await res.json()) as { status?: string; output?: unknown };
  const url = firstOutput(data.output);
  if (data.status !== "succeeded" || !url) return Response.json({ error: "아직 영상이 다 만들어지지 않았어요." }, { status: 409 });
  return url;
}

export const GET = route(async (request: Request) => {
  const params = new URL(request.url).searchParams;
  const id = params.get("id") ?? "";
  let raw = params.get("url") ?? "";
  if (id) {
    const key = request.headers.get("x-replicate-key") ?? "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !key) return Response.json({ error: "작업 번호나 키가 없어요." }, { status: 400 });
    const found = await fileUrlFor(id, key);
    if (found instanceof Response) return found;
    raw = found;
  }
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return Response.json({ error: "주소가 올바르지 않아요." }, { status: 400 });
  }
  // A url that came from Replicate's own answer (id mode) may be on any https host; a url sent by the page must be a known one.
  if (target.protocol !== "https:" || (!id && !KNOWN_HOSTS.some((re) => re.test(target.hostname)))) {
    return Response.json({ error: "리플리케이트 영상 주소만 받을 수 있어요." }, { status: 400 });
  }
  const res = await fetch(target, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!res.ok || !res.body) {
    return Response.json({ error: `리플리케이트에서 영상을 받지 못했어요 (${res.status}).` }, { status: res.status === 404 ? 404 : 502 });
  }
  const size = Number(res.headers.get("content-length") || 0);
  if (size > MAX_BYTES) return Response.json({ error: "파일이 너무 커요." }, { status: 413 });
  return new Response(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") || "application/octet-stream",
      ...(size ? { "content-length": String(size) } : {}),
      "cache-control": "no-store",
    },
  });
});
