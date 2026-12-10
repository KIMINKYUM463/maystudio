/**
 * Bridge to the "메이 Flow 도우미" Chrome extension (extensions/may-flow-helper).
 * The extension opens Google Flow, makes a project, turns each photo into a clip one by one
 * and posts every finished clip back here. Protocol: window.postMessage,
 * app → {source:"wings-app"}, extension → {source:"wings-flow-helper"}.
 */
const APP = "wings-app";
const EXT = "wings-flow-helper";

export type FlowJob = {
  label: string;
  /** Where the finished clip is posted, so a clip still lands after this page was reloaded. */
  clipUrl: string;
  imageDataUrl: string;
  prompt: string;
  /** "image": Flow makes a still picture instead of a clip; it comes back through onVideo as an image file. */
  kind?: "video" | "image";
  onVideo: (file: File) => void;
  /** Flow gave up on this photo (timeout, no video found) after the job was accepted. */
  onError: (message: string) => void;
};

type Waiting = { accepted: (error?: string) => void; isAccepted: boolean; job: FlowJob };

const ACCEPT_TIMEOUT_MS = 10_000;
export const ACCEPT_TIMEOUT_MESSAGE =
  "Flow 도우미가 답하지 않아요. chrome://extensions 에서 ‘메이 Flow 도우미’를 새로고침(↻)한 뒤 이 화면도 새로고침해 주세요.";

let ready = false;
const readyListeners = new Set<() => void>();
const waiting = new Map<string, Waiting>();
let installed = false;

function post(data: object) {
  window.postMessage({ source: APP, ...data }, window.location.origin);
}

function onMessage(event: MessageEvent) {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as {
    source?: string;
    type?: string;
    jobId?: string;
    error?: string;
    mime?: string;
    videoBuffer?: ArrayBuffer;
    clipUrl?: string;
    label?: string;
  };
  if (data?.source !== EXT) return;
  if (data.type === "hello") {
    ready = true;
    readyListeners.forEach((notify) => notify());
    return;
  }
  const entry = data.jobId ? waiting.get(data.jobId) : undefined;
  if (!entry && data.type === "video-result" && data.videoBuffer && data.clipUrl) {
    void attachOrphanClip(data.clipUrl, data.label || "사진", new File([data.videoBuffer], "flow.mp4", { type: data.mime || "video/mp4" }));
    return;
  }
  if (!entry || !data.jobId) return;
  if (data.type === "job-accepted") {
    entry.isAccepted = true;
    entry.accepted();
  }
  if (data.type === "job-error") {
    waiting.delete(data.jobId);
    const message = data.error || "Flow 도우미가 작업을 받지 못했어요.";
    if (entry.isAccepted) entry.job.onError(message);
    else entry.accepted(message);
  }
  if (data.type === "video-result" && data.videoBuffer) {
    waiting.delete(data.jobId);
    const mime = data.mime || "video/mp4";
    const ext = mime.startsWith("image/") ? (mime.split("/")[1] || "jpg").replace("jpeg", "jpg") : "mp4";
    entry.job.onVideo(new File([data.videoBuffer], `flow_${data.jobId}.${ext}`, { type: mime }));
  }
}

export const FLOW_CLIP_EVENT = "may:flow-clip";

/** A clip for a job this page no longer remembers (reloaded since sending): post it straight to the card. */
async function attachOrphanClip(clipUrl: string, label: string, file: File) {
  if (!/^\/api\/projects\/[^/]+\/assets\/[^/]+\/clip$/.test(clipUrl)) return;
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(clipUrl, { method: "POST", body: form });
  window.dispatchEvent(new CustomEvent(FLOW_CLIP_EVENT, { detail: { label, ok: res.ok } }));
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("message", onMessage);
  post({ type: "ping" }); // the extension's first hello may have fired before React mounted
}

/** For useSyncExternalStore: is the extension installed on this page? */
export function subscribeFlowHelper(notify: () => void): () => void {
  install();
  readyListeners.add(notify);
  return () => readyListeners.delete(notify);
}
export const flowHelperReady = () => ready;

/**
 * Hands photos to Flow in one go. Resolves once the extension accepts them all; each job's
 * `onVideo` fires later (minutes apart) as Flow finishes the clips one by one.
 * shortcut: pending jobs live only in this tab's memory, a page reload drops them — upgrade if users lose clips that way.
 */
export function sendToFlow(jobs: FlowJob[]): Promise<void> {
  install();
  const stamp = Date.now().toString(36);
  const sendable = jobs.map((job, i) => ({ jobId: `may-${stamp}-${i}-${Math.random().toString(36).slice(2, 6)}`, job }));
  const accepted = sendable.map(
    ({ jobId, job }) =>
      new Promise<void>((resolve, reject) => {
        waiting.set(jobId, { job, isAccepted: false, accepted: (error) => (error ? reject(new Error(error)) : resolve()) });
      }),
  );
  post({
    type: "flow-batch",
    jobs: sendable.map(({ jobId, job }) => ({
      jobId,
      label: job.label,
      clipUrl: job.clipUrl,
      imageDataUrl: job.imageDataUrl,
      prompt: job.prompt,
      kind: job.kind ?? "video",
      aspect: "9:16",
    })),
  });
  // An old or orphaned extension script (extension reloaded, page not) never answers.
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => {
      sendable.forEach(({ jobId }) => waiting.get(jobId)?.isAccepted || waiting.delete(jobId));
      reject(new Error(ACCEPT_TIMEOUT_MESSAGE));
    }, ACCEPT_TIMEOUT_MS),
  );
  return Promise.race([Promise.all(accepted).then(() => undefined), timeout]);
}

/** Flow's page can't fetch our localhost files, so the photo travels as a data URL. */
export async function imageDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("사진을 읽지 못했어요."));
    reader.readAsDataURL(blob);
  });
}
