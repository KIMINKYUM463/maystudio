"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/CopyButton";
import { toast } from "@/components/toast";
import { Badge, Button, inputClass, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { flowHelperReady, imageDataUrl, sendToFlow, subscribeFlowHelper, type FlowJob } from "@/lib/client/flow-helper";
import { buildVideoPrompt, detectPromptType, labelHasPeople, PROMPT_TYPES, type PromptTypeId } from "@/lib/script/video-prompts";
import type { Asset, Project } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm";
export const ANIMATE_POLL_MS = 2500;
/** Student website: no Replicate hint, and the Flow install guide sits once at the top of the photo list instead. */
const STUDENT = process.env.NEXT_PUBLIC_MAYSTUDIO_STUDENT === "1";

export type AnimateResult = { project: Project; status: "starting" | "processing" | "succeeded" | "failed"; error?: string };

export function animatePath(projectId: string, assetId: string): string {
  return `/api/projects/${projectId}/assets/${encodeURIComponent(assetId)}/animate`;
}

/** POST then poll until the mp4 is attached (or Replicate reports failure). */
export async function waitForAnimate(editor: StepProps["editor"], projectId: string, assetId: string): Promise<AnimateResult> {
  while (true) {
    const result = await editor.run(() => api<AnimateResult>(animatePath(projectId, assetId)));
    if (result.status === "succeeded") return result;
    if (result.status === "failed") throw new Error(result.error || "AI 영상 만들기가 실패했어요.");
    await new Promise((resolve) => setTimeout(resolve, ANIMATE_POLL_MS));
  }
}

export function clipPath(projectId: string, assetId: string): string {
  return `/api/projects/${projectId}/assets/${encodeURIComponent(assetId)}/clip`;
}

/** One photo as a Flow job; the finished clip is attached to this photo's card. */
export async function flowJobFor(
  editor: StepProps["editor"],
  projectId: string,
  asset: Asset,
  promptType: PromptTypeId = detectPromptType(asset.label, asset.group),
  people: boolean = labelHasPeople(asset.label),
  onSettled?: () => void,
): Promise<FlowJob> {
  const name = asset.label || "사진";
  return {
    label: name,
    clipUrl: clipPath(projectId, asset.id),
    imageDataUrl: await imageDataUrl(projectFileUrl(projectId, asset.file)),
    prompt: asset.videoPrompt?.trim() || buildVideoPrompt(promptType, people),
    onVideo: (file) => {
      const form = new FormData();
      form.append("file", file);
      void editor
        .run(() => api<{ project: Project }>(clipPath(projectId, asset.id), { method: "POST", body: form }))
        .then(() => toast.success(`${name}: Flow 영상을 붙였어요.`))
        .catch((error) => toast.error(`${name}: ${errorMessage(error)}`))
        .finally(onSettled);
    },
    onError: (message) => {
      toast.error(`${name}: ${message}`);
      onSettled?.();
    },
  };
}

/**
 * Background footage only: Replicate (or a Flow upload) becomes the cut's mp4.
 * Motion graphics (captions, logo, transitions) are composed on top in Remotion —
 * making a clip never removes those layers.
 */
export function AssetVideoClip({
  projectId,
  asset,
  editor,
  canReplicate,
  locked = false,
}: {
  projectId: string;
  asset: Asset;
  editor: StepProps["editor"];
  canReplicate: boolean;
  locked?: boolean;
}) {
  const [open, setOpen] = useState(Boolean(asset.animateJobId));
  const [type, setType] = useState<PromptTypeId | null>(null);
  const [withPeople, setWithPeople] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [flow, setFlow] = useState<"idle" | "sending" | "waiting">("idle");
  const flowReady = useSyncExternalStore(subscribeFlowHelper, flowHelperReady, () => false);
  const fileInput = useRef<HTMLInputElement>(null);
  const polling = useRef(false);

  const promptType = type ?? detectPromptType(asset.label, asset.group);
  const people = withPeople ?? labelHasPeople(asset.label);
  const clipUrl = clipPath(projectId, asset.id);
  const setPrompt = (videoPrompt: string) =>
    editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, videoPrompt } : a)));
  const working = busy || Boolean(asset.animateJobId) || locked;

  useEffect(() => {
    if (!asset.animateJobId || polling.current || locked) return;
    let cancelled = false;
    polling.current = true;
    setBusy(true);
    void waitForAnimate(editor, projectId, asset.id)
      .then(() => {
        if (!cancelled) toast.success("AI 영상을 붙였어요. 이 사진 자리에서 재생돼요.");
      })
      .catch((error) => {
        if (!cancelled) toast.error(errorMessage(error));
      })
      .finally(() => {
        polling.current = false;
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
      polling.current = false;
    };
  }, [asset.animateJobId, asset.id, editor, locked, projectId]);

  async function send(init: { method: "POST" | "DELETE"; body?: FormData }, success: string) {
    setBusy(true);
    try {
      await editor.run(() => api<{ project: Project }>(clipUrl, init));
      toast.success(success);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void send({ method: "POST", body: form }, "AI 영상 클립을 넣었어요. 이 사진 자리에서 영상이 재생돼요.");
  }

  async function startFlow() {
    setFlow("sending");
    try {
      await sendToFlow([await flowJobFor(editor, projectId, asset, promptType, people, () => setFlow("idle"))]);
      setFlow("waiting");
      toast.success("Flow 도우미에 넣었어요. Flow 프로젝트에서 도우미의 ‘영상 만들기 시작’을 누르면 이 사진에 저절로 붙어요.");
    } catch (error) {
      setFlow("idle");
      toast.error(errorMessage(error));
    }
  }

  async function startReplicate() {
    setBusy(true);
    setOpen(true);
    try {
      await editor.run(() =>
        api<AnimateResult>(animatePath(projectId, asset.id), {
          method: "POST",
          json: { promptType, withPeople: people, prompt: asset.videoPrompt },
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        {asset.videoFile ? <Badge tone="success">🎬 영상</Badge> : null}
        {asset.animateJobId ? <Badge>만드는 중</Badge> : null}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="ml-auto text-xs text-accent underline-offset-2 hover:underline"
          aria-expanded={open}
        >
          {open ? "닫기" : asset.videoFile ? "AI 영상 관리" : "AI 영상으로 만들기"}
        </button>
      </div>
      {open ? (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-3 p-2">
          <select
            aria-label="사진 종류"
            className={cx(inputClass, "py-1 text-xs")}
            value={promptType}
            disabled={working}
            onChange={(e) => setType(e.target.value as PromptTypeId)}
          >
            {PROMPT_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={people} disabled={working} onChange={(e) => setWithPeople(e.target.checked)} />
            사진에 사람이 있어요
          </label>
          {canReplicate ? (
            <Button size="sm" variant="primary" onClick={() => void startReplicate()} loading={busy || Boolean(asset.animateJobId)} disabled={locked}>
              {asset.videoFile ? "AI 영상 다시 만들기" : "AI 영상으로 만들기"}
            </Button>
          ) : (
            STUDENT ? null : (
              <p className="text-[11px] text-faint">
                설정에 AI 영상 키를 넣으면 여기서 바로 영상을 만들어요. 다른 곳에서 만든 영상(mp4)을 올려도 돼요.
              </p>
            )
          )}
          {flowReady ? (
            <Button size="sm" onClick={() => void startFlow()} loading={flow === "sending"} disabled={working}>
              {flow === "waiting" ? "Flow 도우미에 넣음 · 다시 넣기" : "Google Flow로 보내기"}
            </Button>
          ) : STUDENT ? null : (
            <details className="rounded-md border border-line bg-surface px-2 py-1.5 text-[11px] text-muted">
              <summary className="cursor-pointer font-semibold text-fg">Google Flow로 바로 보내려면 (확장 설치)</summary>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                <li>
                  <a href="/may-flow-helper.zip" download className="text-accent underline">
                    메이 Flow 도우미 내려받기
                  </a>{" "}
                  → 압축을 풀어요 (폴더는 지우지 말고 그대로 두세요)
                </li>
                <li>크롬 주소창에 chrome://extensions 입력</li>
                <li>오른쪽 위 ‘개발자 모드’ 켜기</li>
                <li>‘압축해제된 확장 프로그램 로드’ → 풀어 둔 may-flow-helper 폴더 선택</li>
                <li>이 화면을 새로고침하면 ‘Google Flow로 보내기’ 버튼이 나와요</li>
              </ol>
            </details>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted">
            <span className="flex items-center justify-between">
              영상 프롬프트 (고쳐 쓰면 Flow·AI 영상에 그대로 써요)
              {asset.videoPrompt ? (
                <button type="button" className="text-accent underline" onClick={() => setPrompt("")}>
                  기본으로
                </button>
              ) : null}
            </span>
            <textarea
              className={cx(inputClass, "min-h-24 py-1 text-xs")}
              value={asset.videoPrompt || buildVideoPrompt(promptType, people)}
              disabled={working}
              maxLength={1500}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <CopyButton text={asset.videoPrompt?.trim() || buildVideoPrompt(promptType, people)} label="프롬프트 복사" />
          <input
            ref={fileInput}
            type="file"
            accept={VIDEO_ACCEPT}
            hidden
            onChange={(e) => upload(e.target.files?.[0])}
          />
          <div className="flex gap-1">
            <Button size="sm" onClick={() => fileInput.current?.click()} loading={busy} disabled={locked || Boolean(asset.animateJobId)}>
              {asset.videoFile ? "클립 교체" : "클립 올리기"}
            </Button>
            {asset.videoFile ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                disabled={working}
                onClick={() => void send({ method: "DELETE" }, "클립을 뺐어요. 다시 사진으로 나와요.")}
              >
                빼기
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
