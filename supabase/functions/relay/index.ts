// AI 중계: 브라우저가 직접 못 부르는 AI API(특히 Replicate, CORS 없음)를 대신 불러 준다.
// 호출: {SUPABASE_URL}/functions/v1/relay/{host}/{path}?{query}
//   - Authorization: Bearer {Supabase anon key}  (Supabase 관문용)
//   - x-target-authorization, x-target-xi-api-key 등 "x-target-" 로 시작하는 헤더는 접두어를 떼고 그대로 전달(수강생 본인 키)
// 키는 저장·기록하지 않는다. 허용한 호스트로만 보낸다(열린 프록시 방지).

const ALLOWED_HOSTS = new Set([
  "api.replicate.com",
  "replicate.delivery",
  "api.openai.com",
  "generativelanguage.googleapis.com",
  "api.anthropic.com",
  "api.elevenlabs.io",
  "api.typecast.ai",
]);
const PASS_HEADERS = ["content-type", "accept", "prefer", "anthropic-version"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "*",
};

export function targetUrl(requestUrl: string): URL | null {
  const u = new URL(requestUrl);
  const m = u.pathname.match(/\/relay\/([^/]+)(\/.*)?$/);
  if (!m || !ALLOWED_HOSTS.has(m[1])) return null;
  return new URL(`https://${m[1]}${m[2] ?? "/"}${u.search}`);
}

export function forwardHeaders(incoming: Headers): Headers {
  const out = new Headers();
  for (const [k, v] of incoming) {
    if (k.startsWith("x-target-")) out.set(k.slice("x-target-".length), v);
    else if (PASS_HEADERS.includes(k)) out.set(k, v);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const target = targetUrl(req.url);
  if (!target) return new Response(JSON.stringify({ error: "허용되지 않은 주소예요." }), { status: 400, headers: { ...cors, "content-type": "application/json" } });
  try {
    const res = await fetch(target, {
      method: req.method,
      headers: forwardHeaders(req.headers),
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
      redirect: "follow",
    });
    const headers = new Headers(cors);
    for (const k of ["content-type", "content-length", "retry-after"]) {
      const v = res.headers.get(k);
      if (v) headers.set(k, v);
    }
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    return new Response(JSON.stringify({ error: `AI 서비스에 연결하지 못했어요: ${e instanceof Error ? e.message : e}` }), { status: 502, headers: { ...cors, "content-type": "application/json" } });
  }
});
