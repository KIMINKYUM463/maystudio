"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { api, errorMessage } from "@/lib/client/api";
import type { MaskedSettings } from "@/lib/settings-view";
import type { Project, ProjectPatch } from "@/lib/types";

export type SaveState = "idle" | "saving" | "saved" | "error";
type EditableKey = "title" | "hookAngle" | "product" | "style" | "voice" | "copy" | "scenes" | "assets" | "carousel" | "shop";
type Updater<T> = T | ((prev: T) => T);

const AUTOSAVE_DELAY_MS = 700;

function toPatch(project: Project, keys: Iterable<EditableKey>): ProjectPatch {
  const patch: ProjectPatch = {};
  for (const key of keys) {
    if (key === "assets")
      patch.assets = project.assets.map(({ id, label, videoPrompt, imagePromptKo, videoPromptKo, videoMove, final, people, review, reviewFixes, reviewNote, revision, clipEndSec, clipStartSec, focusX }) => ({
        id,
        label,
        ...(videoPrompt !== undefined ? { videoPrompt } : {}),
        // 메이 12/25: 직접 쓴 한국어 프롬프트·움직임도 저장한다 (전엔 화면에만 있고 서버에 안 갔다)
        ...(imagePromptKo !== undefined ? { imagePromptKo } : {}),
        ...(videoPromptKo !== undefined ? { videoPromptKo } : {}),
        ...(videoMove !== undefined ? { videoMove } : {}),
        ...(final !== undefined ? { final } : {}),
        ...(people !== undefined ? { people } : {}),
        ...(review !== undefined ? { review } : {}),
        ...(reviewFixes !== undefined ? { reviewFixes } : {}),
        ...(reviewNote !== undefined ? { reviewNote } : {}),
        ...(revision !== undefined ? { revision } : {}),
        ...(clipEndSec !== undefined ? { clipEndSec } : {}),
        ...(clipStartSec !== undefined ? { clipStartSec } : {}),
        // 메이 12/27: 장면 사진 칸에서 밀어서 정한 자를 위치
        ...(focusX !== undefined ? { focusX } : {}),
      }));
    else if (key === "style") {
      const style = { ...project.style };
      delete style.bgmFile;
      patch.style = style;
    } else if (key === "shop" && project.shop) {
      const { step, speaker, productUrl, productFacts, priceToday, scriptPick, thumbPick, textMode, confirmed, ref, sources } = project.shop;
      patch.shop = {
        step, speaker, productUrl, productFacts, priceToday, scriptPick, thumbPick, textMode, confirmed,
        ref: { info: ref.info },
        sources: sources.map((src) => ({ id: src.id, picked: src.picked, off: src.scenes.filter((c) => c.off).map((c) => c.id) })),
      };
    } else Object.assign(patch, { [key]: project[key] });
  }
  return patch;
}

/**
 * Local-first project state: edits apply instantly, are batched per top-level
 * field and PATCHed after a short pause. Server actions call `flush()` first so
 * they always run on the latest saved data.
 */
export function useProjectEditor(id: string) {
  const [project, setProject] = useState<Project | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const projectRef = useRef<Project | null>(null);
  const dirty = useRef(new Set<EditableKey>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const commit = useCallback((next: Project) => {
    projectRef.current = next;
    setProject(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<{ project: Project }>(`/api/projects/${id}`)
      .then(({ project }) => !cancelled && commit(project))
      .catch((error) => !cancelled && setLoadError(errorMessage(error)));
    return () => {
      cancelled = true;
    };
  }, [id, commit]);

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    const current = projectRef.current;
    if (!current || dirty.current.size === 0) return queue.current;
    const patch = toPatch(current, dirty.current);
    dirty.current.clear();
    setSaveState("saving");
    // 메이 12/27 폰 「멈추기 버튼도 작동을 하지 않음」: 화면이 꺼졌다 켜지면 저장 요청 하나가 끝나지 않아서, 그 뒤 모든 버튼(영상 확인·멈추기)이
    // 이 저장을 기다리며 멈췄다 → 저장은 30초까지만 기다리고, 못 끝나면 실패로 보고 다음 저장 때 다시 보낸다.
    const save = () =>
      Promise.race([
        api(`/api/projects/${id}`, { method: "PATCH", json: patch, keepalive: true }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("저장 응답이 늦어요 (timed out)")), 30_000)),
      ]);
    queue.current = queue.current.then(() =>
      save().then(
        () => setSaveState(dirty.current.size ? "saving" : "saved"),
        (error) => {
          // Re-queue the failed fields so the next edit or flush retries them.
          for (const key of Object.keys(patch) as EditableKey[]) dirty.current.add(key);
          setSaveState("error");
          toast.error(`자동 저장 실패: ${errorMessage(error)}`);
        },
      ),
    );
    return queue.current;
  }, [id]);

  const change = useCallback(
    <K extends EditableKey>(key: K, value: Updater<Project[K]>) => {
      const current = projectRef.current;
      if (!current) return;
      const nextValue =
        typeof value === "function" ? (value as (prev: Project[K]) => Project[K])(current[key]) : value;
      commit({ ...current, [key]: nextValue });
      dirty.current.add(key);
      setSaveState("saving");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
    },
    [commit, flush],
  );

  /** Saves pending edits, runs a server action, then adopts the project it returns. */
  const run = useCallback(
    async <T extends { project: Project }>(action: () => Promise<T>): Promise<T> => {
      await flush();
      const result = await action();
      dirty.current.clear();
      commit(result.project);
      return result;
    },
    [flush, commit],
  );

  /** Merges server-owned render fields without touching local edits. */
  const syncRender = useCallback(
    (render: Project["render"], status?: Project["status"]) => {
      const current = projectRef.current;
      if (current) commit({ ...current, render, status: status ?? current.status });
    },
    [commit],
  );

  useEffect(() => {
    const onLeave = () => void flush();
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      onLeave();
    };
  }, [flush]);

  return { project, loadError, saveState, change, flush, run, syncRender };
}

export type ProjectEditor = ReturnType<typeof useProjectEditor>;

export type StepProps = {
  project: Project;
  editor: ProjectEditor;
  settings: MaskedSettings | null;
  /** Jumps to the video-editor popup (after voice is generated). */
  openEditor?: () => void;
  /** Closes the video editor and goes to 스타일·음성 (메이 12/17: 나레이션 없이 영상 만들기를 누르면 고르게). */
  goVoice?: () => void;
};
