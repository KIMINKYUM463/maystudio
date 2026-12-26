/**
 * 메이 12/26 「컴퓨터에 받은 영상을 폰으로 옮기는 걸 어려워해」: PC 화면에 QR → 휴대폰이 찍으면 PC 브라우저가 영상을 휴대폰으로 바로 보낸다.
 * 영상은 어디에도 올리지 않는다(브라우저끼리 WebRTC). 서로 찾는 신호만 사이트의 Supabase 실시간 방송(Realtime broadcast)으로 주고받는다.
 * 웹사이트판에만 있다(NEXT_PUBLIC_SUPABASE_URL·ANON_KEY).
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const ICE: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
const CHUNK = 64 * 1024;

export function phoneSendReady(): boolean {
  return Boolean(SUPABASE_URL && ANON) && typeof RTCPeerConnection !== "undefined";
}

export function newRoomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
}

type Signal = { kind: "hello"; id: string } | { kind: "offer"; sdp: string } | { kind: "answer"; sdp: string } | { kind: "ice"; candidate: RTCIceCandidateInit } | { kind: "bye" } | { kind: "relay" };

/** One Supabase Realtime broadcast room (Phoenix websocket protocol, no supabase-js). */
class SignalRoom {
  private ws: WebSocket;
  private topic: string;
  private ref = 0;
  private beat: ReturnType<typeof setInterval>;
  private queue: string[] = [];
  private joined = false;
  onSignal: (s: Signal) => void = () => {};
  onError: (message: string) => void = () => {};

  constructor(room: string) {
    this.topic = `realtime:may-send-${room}`;
    const host = SUPABASE_URL.replace(/^http/, "ws");
    this.ws = new WebSocket(`${host}/realtime/v1/websocket?apikey=${encodeURIComponent(ANON)}&vsn=1.0.0`);
    this.ws.onopen = () => this.raw("phx_join", { config: { broadcast: { self: false, ack: false }, presence: { key: "" }, private: false } });
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as { event: string; topic: string; payload: { status?: string; event?: string; payload?: Signal } };
      if (msg.topic !== this.topic) return;
      if (msg.event === "phx_reply" && msg.payload.status === "ok" && !this.joined) {
        this.joined = true;
        for (const q of this.queue.splice(0)) this.ws.send(q);
      } else if (msg.event === "broadcast" && msg.payload.event === "sig" && msg.payload.payload) this.onSignal(msg.payload.payload);
    };
    this.ws.onerror = () => this.onError("연결 서버에 닿지 못했어요. 인터넷 연결을 확인해 주세요.");
    this.beat = setInterval(() => this.ws.readyState === WebSocket.OPEN && this.ws.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++this.ref) })), 25_000);
  }

  private raw(event: string, payload: unknown) {
    this.ws.send(JSON.stringify({ topic: this.topic, event, payload, ref: String(++this.ref) }));
  }

  send(signal: Signal) {
    const text = JSON.stringify({ topic: this.topic, event: "broadcast", payload: { type: "broadcast", event: "sig", payload: signal }, ref: String(++this.ref) });
    if (this.joined && this.ws.readyState === WebSocket.OPEN) this.ws.send(text);
    else this.queue.push(text);
  }

  close() {
    clearInterval(this.beat);
    try {
      this.ws.close();
    } catch {
      /* closed */
    }
  }
}

export type SendFile = { name: string; type: string; blob: Blob };
export type SendStatus =
  | { phase: "waiting" }
  | { phase: "connecting" }
  | { phase: "sending"; sent: number; total: number }
  | { phase: "done" }
  | { phase: "error"; message: string };

// 메이 12/26 「가게 데스크탑은 와이파이 3개 다 안 돼」: 직접 연결(WebRTC)이 막힌 망이면 Cloudflare 중계(relay/worker.js)로 보낸다.
const RELAY = "wss://may-send-relay.heyju217.workers.dev";
const DIRECT_WAIT = 7000;

/** One way to push messages to the other side: a WebRTC data channel or the relay websocket. */
type Pipe = { send: (d: string | ArrayBuffer) => void; open: () => boolean; waitLow: () => Promise<void> };

const channelPipe = (ch: RTCDataChannel): Pipe => ({
  send: (d) => ch.send(d as never),
  open: () => ch.readyState === "open",
  waitLow: () =>
    ch.bufferedAmount > 8 << 20 ? new Promise<void>((r) => ch.addEventListener("bufferedamountlow", () => r(), { once: true })) : Promise.resolve(),
});
const socketPipe = (ws: WebSocket): Pipe => ({
  send: (d) => ws.send(d),
  open: () => ws.readyState === WebSocket.OPEN,
  waitLow: async () => {
    while (ws.readyState === WebSocket.OPEN && ws.bufferedAmount > 2 << 20) await new Promise((r) => setTimeout(r, 40));
  },
});
const openRelay = (room: string, role: "send" | "recv") => {
  const ws = new WebSocket(`${RELAY}/r/${room}?role=${role}`);
  ws.binaryType = "arraybuffer";
  return ws;
};

/** PC side: waits in the room, then streams the files to whichever phone says hello. Returns a stop function. */
export function startPhoneSend(room: string, files: SendFile[], texts: { caption: string; pinned: string }, onStatus: (s: SendStatus) => void): () => void {
  const sig = new SignalRoom(room);
  let pc: RTCPeerConnection | null = null;
  let ws: WebSocket | null = null;
  let stopped = false;
  let started = false;
  let relayTimer: ReturnType<typeof setTimeout> | undefined;
  const total = files.reduce((n, f) => n + f.blob.size, 0);
  sig.onError = (message) => onStatus({ phase: "error", message });

  const onReply = (data: unknown) => {
    if (data === "ok") onStatus({ phase: "done" });
  };

  const goRelay = () => {
    if (started || stopped || ws) return;
    clearTimeout(relayTimer);
    pc?.close();
    sig.send({ kind: "relay" });
    const sock = openRelay(room, "send");
    ws = sock;
    sock.onopen = () => sock.send("hi");
    sock.onmessage = (e) => {
      if (e.data === "ready") void pump(socketPipe(sock));
      else onReply(e.data);
    };
    sock.onerror = () => !stopped && onStatus({ phase: "error", message: "휴대폰과 연결하지 못했어요. 인터넷 연결을 확인하고 QR을 다시 찍어 주세요." });
  };

  const begin = async () => {
    pc?.close();
    ws?.close();
    ws = null;
    started = false;
    clearTimeout(relayTimer);
    onStatus({ phase: "connecting" });
    const peer = new RTCPeerConnection({ iceServers: ICE });
    pc = peer;
    peer.onicecandidate = (e) => e.candidate && sig.send({ kind: "ice", candidate: e.candidate.toJSON() });
    peer.onconnectionstatechange = () => {
      if (peer === pc && peer.connectionState === "failed") goRelay();
    };
    const ch = peer.createDataChannel("file", { ordered: true });
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = 1 << 20;
    ch.onopen = () => void pump(channelPipe(ch));
    ch.onmessage = (e) => onReply(e.data);
    await peer.setLocalDescription(await peer.createOffer());
    sig.send({ kind: "offer", sdp: peer.localDescription!.sdp });
    relayTimer = setTimeout(goRelay, DIRECT_WAIT);
  };

  const pump = async (pipe: Pipe) => {
    if (started) return;
    started = true;
    clearTimeout(relayTimer);
    pipe.send(JSON.stringify({ meta: files.map((f) => ({ name: f.name, type: f.type, size: f.blob.size })), caption: texts.caption, pinned: texts.pinned }));
    let sent = 0;
    for (const [i, f] of files.entries()) {
      const buf = await f.blob.arrayBuffer();
      for (let off = 0; off < buf.byteLength; off += CHUNK) {
        if (stopped || !pipe.open()) return;
        await pipe.waitLow();
        const part = buf.slice(off, off + CHUNK);
        pipe.send(part);
        sent += part.byteLength;
        onStatus({ phase: "sending", sent, total });
      }
      pipe.send(JSON.stringify({ end: i }));
    }
  };

  let peerId = "";
  sig.onSignal = async (s) => {
    try {
      // 같은 휴대폰이 여러 번 부르면 무시하고, 새 휴대폰(새로고침 포함)이면 처음부터 다시
      if (s.kind === "hello") {
        if (s.id === peerId) return;
        peerId = s.id;
        await begin();
      }
      else if (s.kind === "answer" && pc) await pc.setRemoteDescription({ type: "answer", sdp: s.sdp });
      else if (s.kind === "ice" && pc) await pc.addIceCandidate(s.candidate).catch(() => {});
    } catch (error) {
      onStatus({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };
  onStatus({ phase: "waiting" });
  return () => {
    stopped = true;
    clearTimeout(relayTimer);
    sig.send({ kind: "bye" });
    setTimeout(() => sig.close(), 300);
    pc?.close();
    ws?.close();
  };
}

export type ReceivedFile = { name: string; type: string; file: File };
export type ReceiveStatus =
  | { phase: "connecting" }
  | { phase: "receiving"; got: number; total: number }
  | { phase: "done"; files: ReceivedFile[]; caption: string; pinned: string }
  | { phase: "error"; message: string };

/** Phone side: says hello in the room, answers the PC's offer and collects the files (directly, or through the relay). */
export function startPhoneReceive(room: string, onStatus: (s: ReceiveStatus) => void): () => void {
  const sig = new SignalRoom(room);
  const peer = new RTCPeerConnection({ iceServers: ICE });
  let ws: WebSocket | null = null;
  let finished = false;
  sig.onError = (message) => onStatus({ phase: "error", message });
  peer.onicecandidate = (e) => e.candidate && sig.send({ kind: "ice", candidate: e.candidate.toJSON() });

  // Same message format on both paths: JSON meta → binary chunks → JSON {end} per file.
  const receiver = (reply: (d: string) => void) => {
    let meta: { name: string; type: string; size: number }[] = [];
    let caption = "";
    let pinned = "";
    let parts: ArrayBuffer[] = [];
    let got = 0;
    const out: ReceivedFile[] = [];
    const total = () => meta.reduce((n, f) => n + f.size, 0);
    return (data: unknown) => {
      if (typeof data === "string") {
        if (data === "hi") return reply("ready"); // 중계: 컴퓨터가 나중에 들어오면 다시 알림
        const msg = JSON.parse(data) as { meta?: typeof meta; caption?: string; pinned?: string; end?: number; left?: string };
        if (msg.meta) {
          meta = msg.meta;
          caption = msg.caption ?? "";
          pinned = msg.pinned ?? "";
          onStatus({ phase: "receiving", got: 0, total: total() });
        } else if (typeof msg.end === "number") {
          const info = meta[msg.end];
          out.push({ name: info.name, type: info.type, file: new File(parts, info.name, { type: info.type }) });
          parts = [];
          if (out.length === meta.length) {
            finished = true;
            reply("ok");
            onStatus({ phase: "done", files: out, caption, pinned });
          }
        } else if (msg.left === "send" && !finished) onStatus({ phase: "error", message: "컴퓨터 화면이 닫혔어요. 컴퓨터에서 다시 QR을 띄워 주세요." });
        return;
      }
      parts.push(data as ArrayBuffer);
      got += (data as ArrayBuffer).byteLength;
      onStatus({ phase: "receiving", got, total: total() });
    };
  };

  peer.ondatachannel = (e) => {
    const ch = e.channel;
    ch.binaryType = "arraybuffer";
    const handle = receiver((d) => ch.send(d));
    ch.onmessage = (m) => handle(m.data);
  };
  sig.onSignal = async (s) => {
    try {
      if (s.kind === "offer") {
        await peer.setRemoteDescription({ type: "offer", sdp: s.sdp });
        await peer.setLocalDescription(await peer.createAnswer());
        sig.send({ kind: "answer", sdp: peer.localDescription!.sdp });
      } else if (s.kind === "ice") await peer.addIceCandidate(s.candidate).catch(() => {});
      else if (s.kind === "relay" && !ws && !finished) {
        peer.close();
        const sock = openRelay(room, "recv");
        ws = sock;
        const handle = receiver((d) => sock.send(d));
        sock.onopen = () => sock.send("ready");
        sock.onmessage = (m) => handle(m.data);
        sock.onerror = () => !finished && onStatus({ phase: "error", message: "컴퓨터와 연결하지 못했어요. 인터넷 연결을 확인하고 QR을 다시 찍어 주세요." });
      } else if (s.kind === "bye" && !finished) onStatus({ phase: "error", message: "컴퓨터에서 보내기를 멈췄어요. 컴퓨터 화면에서 다시 시작해 주세요." });
    } catch (error) {
      onStatus({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };
  onStatus({ phase: "connecting" });
  const myId = newRoomId();
  sig.send({ kind: "hello", id: myId });
  // 컴퓨터가 아직 방에 안 들어왔을 수도 있어서 몇 번 더 부른다
  const again = setInterval(() => !finished && !ws && peer.connectionState === "new" && sig.send({ kind: "hello", id: myId }), 3000);
  return () => {
    clearInterval(again);
    sig.close();
    peer.close();
    ws?.close();
  };
}
