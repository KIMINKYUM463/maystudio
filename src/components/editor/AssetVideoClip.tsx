"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { OwnPromptBox } from "./OwnPromptBox";
import { CopyButton } from "@/components/CopyButton";
import { toast } from "@/components/toast";
import { Badge, Button, inputClass, cx } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { buildVideoPrompt, detectPromptType, finalVideoPrompt, pickedMoveLine, VIDEO_MOVES, VIDEO_PEOPLE_OPTIONS, type VideoMoveId, type VideoPeople } from "@/lib/script/video-prompts";
import { assetVideoPeople } from "@/lib/script/season-prompts";
import type { Asset, Project } from "@/lib/types";
import type { StepProps } from "./useProjectEditor";

export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm";
export const ANIMATE_POLL_MS = 2500;
/** 메이 12/13: Replicate는 만든 결과를 1시간만 보관한다. */
export const REPLICATE_KEEP_NOTICE = "리플리케이트 서버에서는 생성 후 1시간만 보관되고 삭제처리되니 오래 작업 시 영상을 다운로드 해두세요!";

export type AnimateResult = { project: Project; status: "starting" | "processing" | "succeeded" | "failed"; error?: string; note?: string };

/** 12/28: what the wait is doing now (받는 중 · 저장 중 · 실패 이유), shown on the photo so a phone screenshot says where it stuck. */
const notes = new Map<string, string>();
const noteSubs = new Set<() => void>();
function setAnimateNote(assetId: string, text?: string) {
  if (text) notes.set(assetId, text);
  else notes.delete(assetId);
  for (const sub of noteSubs) sub();
}
export function AnimateNote({ assetId }: { assetId: string }) {
  const text = useSyncExternalStore(
    (sub) => {
      noteSubs.add(sub);
      return () => void noteSubs.delete(sub);
    },
    () => notes.get(assetId),
    () => undefined,
  );
  return text ? <span className="max-w-[90%] text-center text-[10px] font-normal leading-tight">{text}</span> : null;
}

export function animatePath(projectId: string, assetId: string): string {
  return `/api/projects/${projectId}/assets/${encodeURIComponent(assetId)}/animate`;
}

/** POST then poll until the mp4 is attached (or Replicate reports failure). */
export async function waitForAnimate(editor: StepProps["editor"], projectId: string, assetId: string): Promise<AnimateResult> {
  return keepPolling(() => editor.run(() => api<AnimateResult>(animatePath(projectId, assetId))), "AI 영상 만들기가 실패했어요.", (text) =>
    setAnimateNote(assetId, text),
  );
}

/**
 * 「멈추기」: frees a photo stuck on 「만드는 중」 (메이 12/13). A clip Replicate already finished is still attached;
 * otherwise the job is cancelled and 「AI 영상으로 만들기」 works again.
 */
export async function stopAnimate(editor: StepProps["editor"], projectId: string, assetId: string): Promise<void> {
  const res = await editor.run(() => api<AnimateResult>(animatePath(projectId, assetId), { method: "DELETE" }));
  if (res.status === "succeeded") toast.success("다 만들어진 영상이 있어서 붙였어요.");
  else toast.info("멈췄어요. 이제 다시 만들 수 있어요.");
}

/** A dropped connection or a timed-out check, not a real failure: the job keeps going on the AI side. */
export function isPassingNetworkError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /timed out|timeout|TimeoutError|Failed to fetch|NetworkError|Load failed|network error|fetch failed|인터넷 연결이 잠깐|\((502|503|504)\)/i.test(text);
}

/**
 * Polls until done. One timed-out check used to stop the whole wait, so the finished clip was never fetched and
 * Replicate deleted it an hour later (메이 12/13 수강생 「signal timed out」 → 「영상 주소를 주지 않았어요」).
 * Now a network hiccup only waits longer and checks again (up to ~5 minutes of failures in a row).
 */
// 메이 12/27 폰 「리플리케이트에선 다 만들어졌는데 내 폰엔 만드는 중 — 기다려도 안 들어옴」: 화면이 꺼졌다 켜지면
// 확인 요청 하나가 끝나지 않고 멈춰서 기다림 전체가 멈췄다 → 한 번 확인은 45초까지만 기다리고 다시 확인한다.
const CHECK_TIMEOUT_MS = 45_000;
function withTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("check timed out")), CHECK_TIMEOUT_MS))]);
}

/** Waits before the next check — or less, when the page comes back to the front (폰: 다른 앱에 다녀오면 바로 다시 확인). */
function nextCheck(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
      resolve();
    };
    const onShow = () => document.visibilityState === "visible" && done();
    const timer = setTimeout(done, ms);
    document.addEventListener("visibilitychange", onShow);
  });
}

export async function keepPolling<T extends { status: string; error?: string; note?: string }>(
  check: () => Promise<T>,
  failText: string,
  onNote?: (text?: string) => void,
): Promise<T> {
  try {
    return await pollLoop(check, failText, onNote);
  } finally {
    onNote?.(undefined);
  }
}

async function pollLoop<T extends { status: string; error?: string; note?: string }>(
  check: () => Promise<T>,
  failText: string,
  onNote?: (text?: string) => void,
): Promise<T> {
  let misses = 0;
  let serverErrors = 0;
  while (true) {
    let result: T | null = null;
    try {
      result = await withTimeout(check());
      misses = 0;
      onNote?.(result.note);
    } catch (error) {
      onNote?.(`확인 실패 ${misses + serverErrors + 1}번째: ${error instanceof Error ? error.message : String(error)}`);
      // 다 만든 영상을 받아 붙이다 한 번 실패한 것도(서버 오류) 몇 번 더 확인한다 — 그대로 멈추면 「만드는 중」에 묶인다
      if (isPassingNetworkError(error)) {
        if (++misses > 20) throw error;
      } else if (++serverErrors > 4) throw error;
    }
    if (result?.status === "succeeded") return result;
    if (result?.status === "failed") throw new Error(result.error || failText);
    await nextCheck(result ? ANIMATE_POLL_MS : Math.min(15_000, ANIMATE_POLL_MS * 2 ** misses));
  }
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
  apiLabel = "리플리케이트 API",
  locked = false,
  hasFamilyPhoto = false,
  alwaysOpen = false,
}: {
  projectId: string;
  asset: Asset;
  editor: StepProps["editor"];
  canReplicate: boolean;
  /** 버튼 옆 표시: 리플리케이트 API, 설정이 Gemini Omni면 제미나이 API (메이 12/25) */
  apiLabel?: string;
  locked?: boolean;
  /** 설정에 「우리 가족」 사진이 있으면 「가족이 나오게」는 그 가족으로 고정한다 (메이 12/14). */
  hasFamilyPhoto?: boolean;
  /** Inside the 「이 컷 고치기」 window: everything shown, no open/close toggle (메이 12/14 「두 번 눌러야 열려」). */
  alwaysOpen?: boolean;
}) {
  const [openState, setOpen] = useState(Boolean(asset.animateJobId));
  const open = alwaysOpen || openState;
  const [peopleMode, setPeopleMode] = useState<VideoPeople | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const polling = useRef(false);

  const promptType = detectPromptType(asset.label, asset.group);
  const picked = pickedMoveLine(asset.videoMove, promptType);
  // In the edit window the one 「사람」 choice above drives the video too (메이 12/14 「영상 속 사람도 따로 있고」):
  // 등장인물 → the people photo; a photo that already shows people → keep them; 폰 촬영 / 없음 → nobody (폰 촬영 images have no hands or people).
  // A photo that already shows people (AI saw them, 메이 12/21) keeps them — 「사진 속 사람 그대로」.
  const fromPhoto: VideoPeople = assetVideoPeople(asset, hasFamilyPhoto);
  const people: VideoPeople = alwaysOpen ? fromPhoto : (peopleMode ?? fromPhoto);
  const clipUrl = `/api/projects/${projectId}/assets/${encodeURIComponent(asset.id)}/clip`;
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
      // 멈추기로 작업이 지워지면 버튼이 「만드는 중」에 묶여 있지 않게
      setBusy(false);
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

  /** The photo already shows the family from 설정 (its 사람 is 「우리 가족」 and the AI image was made). */
  const familyImageReady = asset.people === "family" && Boolean(asset.preSeasonFile);
  const useFamilyPhoto = people === "family" && hasFamilyPhoto;

  /**
   * 메이 12/14 「사람 선택을 하면 가족 사진 넣어 놓은 거야, 고정으로 나오려고」: video models take no reference
   * photo, so a random family walked in. With a family photo in 설정, the family is first drawn into this photo
   * (same AI image as 사람 「우리 가족」, with the family photo attached), then that picture is animated as-is.
   */
  async function drawFamilyFirst(): Promise<void> {
    if (familyImageReady) return;
    toast.info("설정의 등장인물 사진으로 이 장면에 사람을 먼저 그려요. 다 그리면 바로 영상을 만들어요.");
    // A clip plays over the photo, so the old clip goes before the photo is repainted.
    if (asset.videoFile) await editor.run(() => api<{ project: Project }>(clipUrl, { method: "DELETE" }));
    editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, people: "family" } : a)));
    const path = `/api/projects/${projectId}/assets/${encodeURIComponent(asset.id)}/season`;
    type SeasonResult = { project: Project; status: string; error?: string };
    const first = await editor.run(() => api<SeasonResult>(path, { method: "POST" }));
    if (first.status !== "succeeded") await keepPolling(() => editor.run(() => api<SeasonResult>(path)), "등장인물 이미지 만들기가 실패했어요.");
  }

  async function startReplicate() {
    setBusy(true);
    setOpen(true);
    try {
      if (useFamilyPhoto) await drawFamilyFirst();
      await editor.run(() =>
        api<AnimateResult>(animatePath(projectId, asset.id), {
          method: "POST",
          // Nothing picked and the photo not looked at yet → the server checks the photo for people first.
          json: { peopleMode: useFamilyPhoto ? "same" : peopleMode || asset.people || asset.hasPeople !== undefined ? people : undefined },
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
        {asset.animateJobId ? <AnimateNote assetId={asset.id} /> : null}
        {asset.animateJobId ? (
          <button
            type="button"
            onClick={() => void stopAnimate(editor, projectId, asset.id).catch((error) => toast.error(errorMessage(error)))}
            className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted hover:text-danger"
          >
            멈추기
          </button>
        ) : null}
        {alwaysOpen ? null : (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="ml-auto text-xs text-accent underline-offset-2 hover:underline"
            aria-expanded={open}
          >
            {open ? "닫기" : asset.videoFile ? "AI 영상 관리" : "AI 영상으로 만들기"}
          </button>
        )}
      </div>
      {open ? (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-3 p-2">
          {/* 메이 12/25: 「사진 종류」 칸 대신 「움직임」 — 사진 종류(김·조명·커튼 효과)는 AI가 자동으로 정한다 */}
          <label className="flex flex-col gap-1 text-xs text-muted">
            움직임
            <select
              aria-label="움직임"
              className={cx(inputClass, "py-1 text-xs")}
              value={asset.videoMove ?? "auto"}
              disabled={working}
              onChange={(e) => {
                const videoMove = e.target.value as VideoMoveId;
                editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, videoMove } : a)));
              }}
            >
              {VIDEO_MOVES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            {picked ? <span className="text-[11px] text-faint">AI가 쓴 움직임 대신 이 움직임으로 만들어요. 김·물결·조명 같은 효과는 그대로 들어가요.</span> : null}
          </label>
          {alwaysOpen ? (
            <OwnPromptBox
              value={asset.videoPromptKo ?? ""}
              disabled={working}
              placeholder="비워 두면 자동으로 써요. 예: 카메라가 천천히 수영장 쪽으로 다가가고, 폭포 물줄기만 움직여요"
              onChange={(videoPromptKo) => editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, videoPromptKo } : a)))}
            />
          ) : (
          <label className="flex flex-col gap-1 text-xs text-muted">
              영상 프롬프트 (이 사진 움직임 · 영어, 고치면 바로 저장돼요)
              <textarea
                aria-label="영상 프롬프트"
                className={cx(inputClass, "min-h-[72px] py-1 text-xs")}
                value={asset.videoPrompt ?? ""}
                placeholder="대본을 만들면 AI가 이 사진에 맞게 써 줘요. 비워 두면 위 사진 종류의 기본 문장을 써요."
                disabled={working}
                maxLength={600}
                onChange={(e) => {
                  const videoPrompt = e.target.value;
                  editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, videoPrompt } : a)));
                }}
              />
            </label>
            )}
          {alwaysOpen ? null : (
          <label className="flex flex-col gap-1 text-xs text-muted">
            영상 속 사람
            <select
              aria-label="영상 속 사람"
              className={cx(inputClass, "py-1 text-xs")}
              value={people}
              disabled={working}
              onChange={(e) => setPeopleMode(e.target.value as VideoPeople)}
            >
              {VIDEO_PEOPLE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            {people === "none" ? <span className="text-[11px] text-faint">차나 사람이 끼어들지 않게 영상 끝 장면을 원본 사진에 맞춰요.</span> : null}
            {useFamilyPhoto ? (
              <span className="text-[11px] text-faint">
                {familyImageReady
                  ? "설정의 등장인물이 그려진 사진을 그대로 움직여요."
                  : "설정의 등장인물 사진으로 이 장면에 사람을 먼저 그린 뒤(AI 이미지 1장) 영상을 만들어요. 매번 같은 사람이 나와요."}
              </span>
            ) : people === "family" ? (
              <span className="text-[11px] text-faint">설정에 등장인물 사진이 없어서 모르는 사람이 걸어 들어와요. 설정 「등장인물」에 사진을 올리면 그 사람들로 고정돼요.</span>
            ) : people === "couple" ? (
              <span className="text-[11px] text-faint">사진에 없는 사람이 걸어 들어와요. 얼굴·옷이 바뀔 수 있으니 확인해 주세요.</span>
            ) : null}
          </label>
          )}
          {canReplicate ? (
            <>
              <Button size="sm" variant="primary" onClick={() => void startReplicate()} loading={busy || Boolean(asset.animateJobId)} disabled={locked}>
                {asset.videoFile ? "AI 영상 다시 만들기" : "AI 영상으로 만들기"} ({apiLabel})
              </Button>
              {apiLabel === "제미나이 API" ? null : <p className="text-[11px] font-semibold text-warning">⚠️ {REPLICATE_KEEP_NOTICE}</p>}
            </>
          ) : (
            <p className="text-[11px] text-faint">
              설정에 AI 영상 키를 넣으면 여기서 바로 영상을 만들어요. 다른 곳에서 만든 영상(mp4)을 올려도 돼요.
            </p>
          )}
          <CopyButton
            text={picked ? finalVideoPrompt(picked, people) : asset.videoPrompt ? finalVideoPrompt(asset.videoPrompt, people) : buildVideoPrompt(promptType, people)}
            label="프롬프트 복사"
          />
          <input
            ref={fileInput}
            type="file"
            accept={VIDEO_ACCEPT}
            hidden
            onChange={(e) => upload(e.target.files?.[0])}
          />
          <div className="flex gap-1">
            <Button size="sm" onClick={() => fileInput.current?.click()} loading={busy} disabled={locked || Boolean(asset.animateJobId)}>
              {asset.videoFile ? "내 영상 파일로 바꾸기" : "내 영상 파일 올리기"}
            </Button>
            {asset.videoFile ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                disabled={working}
                onClick={() => void send({ method: "DELETE" }, "영상을 지웠어요. 이 컷은 다시 사진으로 나와요.")}
              >
                영상 지우기 (사진만 남김)
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
