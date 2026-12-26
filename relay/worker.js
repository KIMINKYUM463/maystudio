// 메이 12/26 「가게 데스크탑은 와이파이 3개 다 안 돼」: 휴대폰으로 받기(QR)가 직접 연결에 실패할 때 쓰는 중계.
// PC(send)와 휴대폰(recv)이 같은 방에 웹소켓으로 들어오면 서로의 메시지를 그대로 넘겨준다. 아무것도 저장하지 않는다.
const ORIGINS = [/^https:\/\/(www\.)?mayaistudio\.com$/, /^https:\/\/maystudio-web\.vercel\.app$/, /^https:\/\/maystudio[a-z0-9-]*\.vercel\.app$/, /^http:\/\/localhost(:\d+)?$/];

export class Room {
  constructor(state) {
    this.state = state;
  }
  async fetch(req) {
    const role = new URL(req.url).searchParams.get("role") === "send" ? "send" : "recv";
    for (const old of this.state.getWebSockets(role)) try { old.close(1000, "replaced"); } catch {}
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server, [role]);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, msg) {
    const role = this.state.getTags(ws)[0];
    for (const other of this.state.getWebSockets(role === "send" ? "recv" : "send")) try { other.send(msg); } catch {}
  }
  webSocketClose(ws) {
    const role = this.state.getTags(ws)[0];
    for (const other of this.state.getWebSockets(role === "send" ? "recv" : "send")) try { other.send(JSON.stringify({ left: role })); } catch {}
  }
}

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/r\/([a-z0-9]{8,40})$/);
    if (!m || req.headers.get("Upgrade") !== "websocket") return new Response("may relay", { status: 404 });
    const origin = req.headers.get("Origin") || "";
    if (!ORIGINS.some((r) => r.test(origin))) return new Response("forbidden", { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
};
