// 웹사이트판: 화면의 /api 요청을 가로채 같은 탭의 "브라우저 안 서버"(src/web/WebBackend.tsx)로 넘긴다.
// <img>/<video> 의 파일 요청도 여기로 와서 수강생 폴더에서 읽힌다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith("/api/")) return;
  event.respondWith(forward(event));
});

async function pickClient(event) {
  const own = event.clientId ? await self.clients.get(event.clientId) : null;
  if (own && own.type === "window") return own;
  const all = await self.clients.matchAll({ type: "window" });
  return all.find((c) => c.focused) || all[0] || null;
}

async function forward(event) {
  const client = await pickClient(event);
  if (!client) return Response.json({ error: "메이스튜디오 창이 열려 있지 않아요." }, { status: 503 });
  const req = event.request;
  const body = req.method === "GET" || req.method === "HEAD" ? null : await req.arrayBuffer();
  const channel = new MessageChannel();
  const reply = new Promise((resolve) => {
    channel.port1.onmessage = (e) => resolve(e.data);
  });
  client.postMessage(
    { type: "may-api", url: req.url, method: req.method, headers: [...req.headers], body },
    body ? [channel.port2, body] : [channel.port2],
  );
  const res = await reply;
  return new Response(res.status === 204 || res.status === 304 ? null : res.body, { status: res.status, headers: res.headers });
}
