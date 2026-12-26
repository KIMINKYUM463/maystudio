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

type Signal = { kind: "hello"; id: string } | { kind: "offer"; sdp: string } | { kind: "answer"; sdp: string } | { kind: "ice"; candidate: RTCIceCandidateInit } | { kind: "bye" };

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

/** PC side: waits in the room, then streams the files to whichever phone says hello. Returns a stop function. */
export function startPhoneSend(room: string, files: SendFile[], texts: { caption: string; pinned: string; link: string }, onStatus: (s: SendStatus) => void): () => void {
  const sig = new SignalRoom(room);
  let pc: RTCPeerConnection | null = null;
  let stopped = false;
  const total = files.reduce((n, f) => n + f.blob.size, 0);
  sig.onError = (message) => onStatus({ phase: "error", message });

  const begin = async () => {
    pc?.close();
    onStatus({ phase: "connecting" });
    const peer = new RTCPeerConnection({ iceServers: ICE });
    pc = peer;
    peer.onicecandidate = (e) => e.candidate && sig.send({ kind: "ice", candidate: e.candidate.toJSON() });
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed" && !stopped)
        onStatus({ phase: "error", message: "휴대폰과 연결하지 못했어요. 컴퓨터와 휴대폰을 같은 와이파이에 연결한 뒤 QR을 다시 찍어 주세요." });
    };
    const ch = peer.createDataChannel("file", { ordered: true });
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = 1 << 20;
    ch.onopen = () => void pump(ch);
    ch.onmessage = (e) => {
      if (e.data === "ok") onStatus({ phase: "done" });
    };
    await peer.setLocalDescription(await peer.createOffer());
    sig.send({ kind: "offer", sdp: peer.localDescription!.sdp });
  };

  const pump = async (ch: RTCDataChannel) => {
    ch.send(JSON.stringify({ meta: files.map((f) => ({ name: f.name, type: f.type, size: f.blob.size })), caption: texts.caption, pinned: texts.pinned, link: texts.link }));
    let sent = 0;
    for (const [i, f] of files.entries()) {
      const buf = await f.blob.arrayBuffer();
      for (let off = 0; off < buf.byteLength; off += CHUNK) {
        if (stopped || ch.readyState !== "open") return;
        if (ch.bufferedAmount > 8 << 20) await new Promise<void>((r) => ch.addEventListener("bufferedamountlow", () => r(), { once: true }));
        const part = buf.slice(off, off + CHUNK);
        ch.send(part);
        sent += part.byteLength;
        onStatus({ phase: "sending", sent, total });
      }
      ch.send(JSON.stringify({ end: i }));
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
    sig.send({ kind: "bye" });
    setTimeout(() => sig.close(), 300);
    pc?.close();
  };
}

export type ReceivedFile = { name: string; type: string; file: File };
export type ReceiveStatus =
  | { phase: "connecting" }
  | { phase: "receiving"; got: number; total: number }
  | { phase: "done"; files: ReceivedFile[]; caption: string; pinned: string; link: string }
  | { phase: "error"; message: string };

/** Phone side: says hello in the room, answers the PC's offer and collects the files. */
export function startPhoneReceive(room: string, onStatus: (s: ReceiveStatus) => void): () => void {
  const sig = new SignalRoom(room);
  const peer = new RTCPeerConnection({ iceServers: ICE });
  let finished = false;
  sig.onError = (message) => onStatus({ phase: "error", message });
  peer.onicecandidate = (e) => e.candidate && sig.send({ kind: "ice", candidate: e.candidate.toJSON() });
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "failed" && !finished)
      onStatus({ phase: "error", message: "컴퓨터와 연결하지 못했어요. 휴대폰을 컴퓨터와 같은 와이파이에 연결한 뒤 QR을 다시 찍어 주세요." });
  };
  peer.ondatachannel = (e) => {
    const ch = e.channel;
    ch.binaryType = "arraybuffer";
    let meta: { name: string; type: string; size: number }[] = [];
    let caption = "";
    let pinned = "";
    let link = "";
    let parts: ArrayBuffer[] = [];
    let got = 0;
    const out: ReceivedFile[] = [];
    ch.onmessage = (m) => {
      if (typeof m.data === "string") {
        const msg = JSON.parse(m.data) as { meta?: typeof meta; caption?: string; pinned?: string; link?: string; end?: number };
        if (msg.meta) {
          meta = msg.meta;
          caption = msg.caption ?? "";
          pinned = msg.pinned ?? "";
          link = msg.link ?? "";
          onStatus({ phase: "receiving", got: 0, total: meta.reduce((n, f) => n + f.size, 0) });
        } else if (typeof msg.end === "number") {
          const info = meta[msg.end];
          out.push({ name: info.name, type: info.type, file: new File(parts, info.name, { type: info.type }) });
          parts = [];
          if (out.length === meta.length) {
            finished = true;
            ch.send("ok");
            onStatus({ phase: "done", files: out, caption, pinned, link });
          }
        }
        return;
      }
      parts.push(m.data as ArrayBuffer);
      got += (m.data as ArrayBuffer).byteLength;
      onStatus({ phase: "receiving", got, total: meta.reduce((n, f) => n + f.size, 0) });
    };
  };
  sig.onSignal = async (s) => {
    try {
      if (s.kind === "offer") {
        await peer.setRemoteDescription({ type: "offer", sdp: s.sdp });
        await peer.setLocalDescription(await peer.createAnswer());
        sig.send({ kind: "answer", sdp: peer.localDescription!.sdp });
      } else if (s.kind === "ice") await peer.addIceCandidate(s.candidate).catch(() => {});
      else if (s.kind === "bye" && !finished) onStatus({ phase: "error", message: "컴퓨터에서 보내기를 멈췄어요. 컴퓨터 화면에서 다시 시작해 주세요." });
    } catch (error) {
      onStatus({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };
  onStatus({ phase: "connecting" });
  const myId = newRoomId();
  sig.send({ kind: "hello", id: myId });
  // 컴퓨터가 아직 방에 안 들어왔을 수도 있어서 몇 번 더 부른다
  const again = setInterval(() => !finished && peer.connectionState === "new" && sig.send({ kind: "hello", id: myId }), 3000);
  return () => {
    clearInterval(again);
    sig.close();
    peer.close();
  };
}
