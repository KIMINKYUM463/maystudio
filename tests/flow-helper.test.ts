import { beforeAll, describe, expect, it } from "vitest";

// A same-origin window stand-in: postMessage delivers to this window's own listeners.
const ORIGIN = "http://localhost:3000";
const win = new EventTarget() as EventTarget & { location: { origin: string }; postMessage: (data: unknown) => void };
const sent: Array<Record<string, unknown>> = [];
win.location = { origin: ORIGIN };
win.postMessage = (data) => {
  sent.push(data as Record<string, unknown>);
  // Node's MessageEvent only accepts a MessagePort as source, so carry the fields on a plain Event.
  win.dispatchEvent(Object.assign(new Event("message"), { data, origin: ORIGIN, source: win }));
};

const fromExtension = (data: object) => win.postMessage({ source: "wings-flow-helper", ...data });

describe("Flow helper bridge", () => {
  let mod: typeof import("@/lib/client/flow-helper");
  beforeAll(async () => {
    (globalThis as { window?: unknown }).window = win;
    mod = await import("@/lib/client/flow-helper");
  });

  it("pings on first use and turns ready on the extension's hello", () => {
    let notified = 0;
    mod.subscribeFlowHelper(() => notified++);
    expect(sent.some((m) => m.source === "wings-app" && m.type === "ping")).toBe(true);
    expect(mod.flowHelperReady()).toBe(false);
    fromExtension({ type: "hello", version: "0.1.0" });
    expect(mod.flowHelperReady()).toBe(true);
    expect(notified).toBe(1);
  });

  it("sends a batch, resolves when all are accepted, and routes each clip and failure to its own job", async () => {
    const videos: string[] = [];
    const errors: string[] = [];
    const job = (label: string) => ({
      label,
      clipUrl: `/api/projects/p1/assets/${label}/clip`,
      imageDataUrl: "data:image/png;base64,AA==",
      prompt: `${label} prompt`,
      onVideo: (f: File) => videos.push(`${label}:${f.size}:${f.type}`),
      onError: (m: string) => errors.push(`${label}:${m}`),
    });
    const accepted = mod.sendToFlow([job("pool"), job("bath")]);
    const msg = sent.at(-1)!;
    expect(msg.type).toBe("flow-batch");
    const [a, b] = msg.jobs as Array<{ jobId: string; prompt: string; aspect: string }>;
    expect(a).toMatchObject({ prompt: "pool prompt", aspect: "9:16" });
    expect(a.jobId).not.toBe(b.jobId);

    fromExtension({ type: "job-accepted", jobId: a.jobId });
    fromExtension({ type: "job-accepted", jobId: b.jobId });
    await accepted;

    fromExtension({ type: "video-result", jobId: "someone-else", videoBuffer: new Uint8Array([9]).buffer });
    fromExtension({ type: "video-result", jobId: a.jobId, mime: "video/mp4", videoBuffer: new Uint8Array([1, 2, 3]).buffer });
    fromExtension({ type: "video-result", jobId: a.jobId, videoBuffer: new Uint8Array([4]).buffer }); // duplicate ignored
    fromExtension({ type: "job-error", jobId: b.jobId, error: "시간 초과" });
    expect(videos).toEqual(["pool:3:video/mp4"]);
    expect(errors).toEqual(["bath:시간 초과"]);
  });

  it("rejects when the extension refuses the batch", async () => {
    const accepted = mod.sendToFlow([{ label: "x", clipUrl: "/api/projects/p1/assets/x/clip", imageDataUrl: "data:,", prompt: "", onVideo: () => {}, onError: () => {} }]);
    const [job] = sent.at(-1)!.jobs as Array<{ jobId: string }>;
    fromExtension({ type: "job-error", jobId: job.jobId, error: "작업 정보가 올바르지 않아요." });
    await expect(accepted).rejects.toThrow("작업 정보가 올바르지 않아요.");
  });

  it("posts a clip straight to its card when this page no longer knows the job (reloaded), and tells the editor", async () => {
    const posted: string[] = [];
    const events: Array<{ label: string; ok: boolean }> = [];
    globalThis.fetch = (async (url: string) => {
      posted.push(url);
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    win.addEventListener(mod.FLOW_CLIP_EVENT, (e) => events.push((e as CustomEvent).detail));
    const buffer = new Uint8Array([1, 2]).buffer;
    fromExtension({ type: "video-result", jobId: "from-before-reload", videoBuffer: buffer, clipUrl: "/api/projects/p1/assets/a1/clip", label: "수영장" });
    fromExtension({ type: "video-result", jobId: "bad", videoBuffer: buffer, clipUrl: "https://evil.example/x" }); // ignored
    await new Promise((r) => setTimeout(r, 0));
    expect(posted).toEqual(["/api/projects/p1/assets/a1/clip"]);
    expect(events).toEqual([{ label: "수영장", ok: true }]);
  });
});
