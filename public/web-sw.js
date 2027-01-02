// 웹사이트판: 화면의 /api 요청을 가로채 같은 탭의 "브라우저 안 서버"(src/web/WebBackend.tsx)로 넘긴다.
// <img>/<video> 의 파일 요청도 여기로 와서 수강생 폴더에서 읽힌다.
const SERVER_ONLY = ["/api/stay-map", "/api/travel-map", "/api/reels/hot", "/api/coupang-proxy", "/api/blog-photos", "/api/blog-photo", "/api/coupang-deeplink", "/api/coupang-saved", "/api/tikhub", "/api/shop-media", "/api/tour-photo", "/api/vmake"];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// 강력 새로고침으로 떨어져 나간 페이지가 다시 붙여 달라고 할 때 (메이 12/12).
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "claim") event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith("/api/")) return;
  // 숙소지도·반응 랭킹·오늘 터진 릴스는 서버(Vercel)가 숙소지도 키로 받아 온다 — 브라우저 안 서버로 넘기지 않는다 (메이 12/11 「지도가 안 나와」).
  if (SERVER_ONLY.some((p) => url.pathname === p)) return;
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
