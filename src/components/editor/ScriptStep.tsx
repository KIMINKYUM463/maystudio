"use client";

import { openSettings } from "@/components/settings/SettingsDialog";
import { useState, type DragEvent, type TouchEvent } from "react";
import { toast } from "@/components/toast";
import { Badge, Button, Card, Field, inputClass, SectionTitle, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { startTouchDrag } from "@/lib/client/touch-drag";
import { ScriptFrameDialog } from "./ScriptFrameDialog";
import { FEATURED_FRAMES, SCRIPT_FRAME_INFO, SCRIPT_FRAMES } from "@/lib/script/script-frames";
import { SCENE_DURATIONS } from "@/lib/script/generator";
import { romanceSuggestions } from "@/lib/script/romance";
import { speechSeconds } from "@/lib/script/subtitles";
import { llmReady } from "@/lib/settings-view";
import {
  CAMERA_MOVES,
  MAX_SCENE_SHOTS,
  type CameraMove,
  type Project,
  type Scene,
  type SceneKind,
} from "@/lib/types";
import { CAMERA_LABELS } from "@/remotion/camera";
import { isReviewRefOnly, REVIEW_REF_NOTE } from "@/lib/script/season-prompts";
import type { StepProps } from "./useProjectEditor";

const KIND_LABELS: Record<SceneKind, string> = {
  hook: "① 후킹 (0~3초)",
  feature: "② 소구점",
  romance: "③ 로망",
  outro: "④ 덤·여운",
  info: "가격·정보",
  cta: "⑤ 댓글 키워드",
};

/** The benchmark reel is one spoken story: hook → story → 덤 → closing, no CTA scene. */
const REVIEW_KIND_LABELS: Record<SceneKind, string> = {
  ...KIND_LABELS,
  hook: "① 첫 문장 (썸네일 훅)",
  feature: "② 이야기",
  romance: "③ 덤",
  outro: "④ 마무리",
};

/** Kit: short words that match the video's mood get more comments than generic ones. */
const KEYWORD_SUGGESTIONS = ["쉼", "여기", "정보", "온천", "한옥", "겨울", "숙소"];

/** Styles shown on the card grid (benchmark top performers); the rest live in the 더보기 popup. */

/**
 * "text" = 훅·대본 step (hook style, generate, captions and narration).
 * "photos" = 장면 사진 step: the same scenes, but only which photos each line shows, plus camera and length (메이 2026-12-10).
 */
export function ScriptStep({ project, editor, settings, part = "text" }: StepProps & { part?: "text" | "photos" }) {
  const aiReady = llmReady(settings);
  const [generating, setGenerating] = useState(false);
  const [stylesOpen, setStylesOpen] = useState(false);
  const { scenes, assets } = project;
  const isReview = project.style.template === "review";
  const kindLabels = isReview ? REVIEW_KIND_LABELS : KIND_LABELS;
  const staleForTemplate = isReview && scenes.some((s) => s.kind === "cta" || s.kind === "info");

  async function generate(variation: boolean) {
    if (scenes.length > 0 && !confirm("대본을 새로 만들면 직접 고친 자막·나레이션과 생성된 음성이 바뀌어요. 계속할까요?")) {
      return;
    }
    setGenerating(true);
    try {
      const result = await editor.run(() =>
        api<{ project: Project; source: "ai" | "template"; warning?: string }>(`/api/projects/${project.id}/script`, {
          method: "POST",
          json: {
            useAi: true,
            hookAngle: project.hookAngle,
            seed: variation ? Math.floor(Math.random() * 1e9) : undefined,
          },
        }),
      );
      if (result.warning) toast.error(result.warning);
      else toast.success(result.source === "ai" ? "AI가 대본과 업로드 문구를 썼어요." : "대본과 업로드 문구를 만들었어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }

  /** 다른 장면에 이미 들어간 사진 → 몇 번 장면인지 (고르기 창에서 못 누르게) */
  const takenBy = (sceneId: string) => {
    const map = new Map<string, number>();
    project.scenes.forEach((s, k) => {
      if (s.id === sceneId) return;
      for (const id of [s.assetId, ...s.extraAssetIds]) if (id && !map.has(id)) map.set(id, k + 1);
    });
    return map;
  };

  const updateScene = (id: string, patch: Partial<Scene>) =>
    editor.change("scenes", (list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  /**
   * 장면 사진 끌어 놓기 (메이 12/18 수강생 「이미지 순서를 바꾸거나 교체할 때 드래그로도」):
   * 같은 장면 안 = 그 자리로 옮기기(맨 앞 = 장면 첫 화면), 다른 장면 = 두 사진 서로 바꾸기.
   */
  const moveShot = (from: ShotRef, to: ShotRef) =>
    editor.change("scenes", (list) => {
      const shotsOf = (s: Scene) => [s.assetId, ...s.extraAssetIds].filter((x): x is string => Boolean(x));
      const write = (s: Scene, shots: string[]): Scene => ({ ...s, assetId: shots[0] ?? null, extraAssetIds: shots.slice(1) });
      const src = list.find((s) => s.id === from.sceneId);
      const dst = list.find((s) => s.id === to.sceneId);
      if (!src || !dst) return list;
      const a = shotsOf(src);
      if (from.sceneId === to.sceneId) {
        if (from.index === to.index || !a[from.index]) return list;
        const [moved] = a.splice(from.index, 1);
        a.splice(Math.min(to.index, a.length), 0, moved);
        return list.map((s) => (s.id === src.id ? write(s, a) : s));
      }
      const b = shotsOf(dst);
      const x = a[from.index];
      const y = b[to.index];
      if (!x) return list;
      if (b.includes(x) || (y && a.includes(y))) {
        toast.info("두 장면에 같은 사진이 있어서 바꾸지 않았어요.");
        return list;
      }
      if (y) {
        a[from.index] = y;
        b[to.index] = x;
      } else {
        a.splice(from.index, 1);
        b.push(x);
      }
      return list.map((s) => (s.id === src.id ? write(s, a) : s.id === dst.id ? write(s, b) : s));
    });

  const setKeyword = (commentKeyword: string) => editor.change("copy", (c) => ({ ...c, commentKeyword }));

  /** Subtitle templates time the scene to the spoken line, so editing it re-times the scene. */
  const updateNarration = (id: string, narration: string) =>
    updateScene(id, isReview ? { narration, durationSec: speechSeconds(narration) } : { narration });

  const romanceScene = isReview ? undefined : scenes.find((s) => s.kind === "romance");
  const romances = romanceSuggestions(project.product);

  function moveScene(index: number, delta: -1 | 1) {
    editor.change("scenes", (list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function addScene() {
    const scene: Scene = {
      id: `scene-${Date.now().toString(36)}`,
      kind: "feature",
      assetId: assets[0]?.id ?? null,
      extraAssetIds: [],
      caption: "새 장면 자막",
      subCaption: "",
      narration: "",
      camera: "push-in",
      durationSec: SCENE_DURATIONS.feature,
    };
    editor.change("scenes", (list) => {
      const ctaIndex = list.findIndex((s) => s.kind === "cta");
      return ctaIndex < 0 ? [...list, scene] : [...list.slice(0, ctaIndex), scene, ...list.slice(ctaIndex)];
    });
  }

  const photoMode = part === "photos";
  const currentFrame = project.style.scriptFrame ?? "auto";
  return (
    <div className="flex flex-col gap-5">
      {photoMode ? null : (
      <>
      <Card>
        {/* 대본 유형: 메이 대본 노트의 틀(E·A·B·C·D·G·K·S) — 메이스튜디오 훅 스타일 15개 대신 (2026-12-10) */}
        <SectionTitle
          title="대본 유형"
          description={
            project.product.refScript
              ? "고른 유형으로 첫 문장을 열고, 소구점과 순서는 이 숙소 조회 1등 릴스를 따라요. 반응이 없으면 유형만 바꿔 다시 만들어 보세요."
              : "고른 유형으로 첫 문장을 열고, 확인된 정보로만 써요. (숙소 고르기에서 반응 랭킹 숙소를 고르면 레퍼런스 구조도 따라요)"
          }
        />
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(FEATURED_FRAMES.includes(currentFrame) ? FEATURED_FRAMES : [...FEATURED_FRAMES.slice(0, -1), currentFrame]).map((f) => {
            const info = SCRIPT_FRAME_INFO[f];
            const active = currentFrame === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => editor.change("style", (st) => ({ ...st, scriptFrame: f }))}
                className={cx(
                  "rounded-xl border p-3 text-left transition",
                  active ? "border-accent bg-accent/10" : "border-line bg-surface-2 hover:border-faint",
                )}
              >
                <p className="text-sm font-bold">{info.label}</p>
                <p className="mt-1 text-xs text-muted">{info.description}</p>
                <p className="mt-1.5 text-xs text-faint">&ldquo;{info.example}&rdquo;</p>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setStylesOpen(true)}
            className="flex flex-col items-start justify-center rounded-xl border border-dashed border-accent/50 bg-accent/[0.04] p-3 text-left transition hover:bg-accent/10"
          >
            <p className="text-sm font-bold text-accent">더보기 · 전체 {SCRIPT_FRAMES.length}가지</p>
            <p className="mt-1 text-xs text-muted">유형별 예시 대본과 구조 분석을 볼 수 있어요</p>
          </button>
        </div>
        <ScriptFrameDialog
          key={stylesOpen ? "open" : "closed"}
          open={stylesOpen}
          current={currentFrame}
          onClose={() => setStylesOpen(false)}
          onPick={(f) => editor.change("style", (st) => ({ ...st, scriptFrame: f }))}
        />

        <div className="mt-5 grid gap-4 sm:grid-cols-[200px_1fr] sm:items-end">
          {isReview ? (
            <p className="text-xs text-muted">
              이 템플릿은 키워드 대신 <b className="text-fg">아무 댓글</b>이나 달면 DM이 가는 방식이에요. 영상 끝에 CTA 장면도 없어요.
            </p>
          ) : (
          <Field label="댓글 키워드" hint="2글자 이하. 비워 두면 대본의 핵심 소구점으로 정하고, 맞는 말이 없으면 「아무 댓글」로 받아요" htmlFor="keyword">
            <input
              id="keyword"
              placeholder="비우면 대본 보고 자동 · 없으면 아무 댓글"
              className={inputClass}
              maxLength={10}
              value={project.copy.commentKeyword}
              onChange={(e) => setKeyword(e.target.value.trim())}
            />
            <div className="mt-2 flex flex-wrap gap-1">
              {KEYWORD_SUGGESTIONS.map((word) => (
                <button
                  key={word}
                  type="button"
                  onClick={() => setKeyword(word)}
                  className={cx(
                    "rounded-full border px-2 py-0.5 text-xs transition",
                    project.copy.commentKeyword === word ? "border-accent text-accent" : "border-line text-muted hover:border-faint",
                  )}
                >
                  {word}
                </button>
              ))}
            </div>
          </Field>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => generate(false)} loading={generating}>
              {scenes.length ? "대본 다시 만들기" : "대본 자동 생성"}
            </Button>
            <Button onClick={() => generate(true)} disabled={generating}>
              다른 버전 보기
            </Button>
            {!aiReady ? (
              <button type="button" onClick={openSettings} className="text-xs text-accent underline-offset-2 hover:underline">
                Gemini 키 넣기 (대본은 AI가 써요)
              </button>
            ) : null}
          </div>
        </div>
        {staleForTemplate ? (
          <p className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
            지금 대본은 다른 템플릿으로 만든 거예요. 후기형 구성(첫 문장 → 이야기 → 덤 → 마무리)으로 바꾸려면 대본을 다시
            만드세요.
          </p>
        ) : null}
      </Card>

      {romanceScene && romances.length > 0 ? (
        <Card>
          <SectionTitle
            title="로망 문장 고르기"
            description="특징 → 좋은 점 → 로망 순서로 생각해요. 보는 사람이 그 자리에 있는 장면을 떠올리게 하는 한 줄이면 충분해요."
          />
          <ul className="grid gap-2 md:grid-cols-2">
            {romances.map((r) => {
              const active = romanceScene.caption === r.caption;
              return (
                <li key={r.feature}>
                  <button
                    type="button"
                    onClick={() => updateScene(romanceScene.id, { caption: r.caption, narration: r.narration })}
                    className={cx(
                      "w-full rounded-xl border p-3 text-left transition",
                      active ? "border-accent bg-accent/10" : "border-line bg-surface-2 hover:border-faint",
                    )}
                  >
                    <p className="text-xs text-faint">
                      {r.feature} → {r.benefit}
                    </p>
                    <p className="mt-1 text-sm font-bold whitespace-pre-line">{r.caption}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      </>
      )}

      {scenes.length === 0 ? (
        <Card className="py-12 text-center text-sm text-muted">
          {photoMode ? (
            <>아직 대본이 없어요. <b className="text-fg">훅·대본</b> 단계에서 대본을 먼저 만들면, 문장마다 사진이 골라져요.</>
          ) : (
            <>아직 대본이 없어요. 숙소 정보를 넣고 <b className="text-fg">대본 자동 생성</b>을 눌러보세요.</>
          )}
        </Card>
      ) : (
        <Card>
          <SectionTitle
            title={photoMode ? `장면별 사진 ${scenes.length}개` : `장면 ${scenes.length}개`}
            description={
              photoMode
                ? "대본 문장마다 AI가 고른 사진이에요. 사진을 바꾸거나 컷을 더하고, 카메라 움직임과 길이를 정해요."
                : isReview
                ? "영상에는 나레이션이 말하는 속도에 맞춰 몇 글자씩 끊겨 나와요. 썸네일·캐러셀 문구는 사진 위에 올라가는 글이에요."
                : "자막은 줄바꿈(Enter)으로 두 줄까지 쓰는 게 좋아요. 나레이션을 고치면 그 장면의 음성은 다시 만들어야 해요."
            }
            action={
              photoMode ? undefined : (
                <Button size="sm" onClick={addScene} disabled={scenes.length >= 16}>
                  + 장면 추가
                </Button>
              )
            }
          />
          <ol className="flex flex-col gap-3">
            {scenes.map((scene, i) => (
              <li key={scene.id} className="rounded-xl border border-line bg-surface-2 p-3">
                <div className="mb-3 flex items-center gap-2">
                  <span className="text-xs font-bold text-faint">#{i + 1}</span>
                  <Badge tone={scene.kind === "hook" ? "accent" : scene.kind === "cta" ? "success" : "neutral"}>
                    {kindLabels[scene.kind]}
                  </Badge>
                  {scene.audioFile ? <Badge tone="success">🔊 {scene.audioDurationSec?.toFixed(1)}초</Badge> : null}
                  <div className={cx("ml-auto flex gap-1", photoMode && "hidden")}>
                    <Button size="sm" variant="ghost" onClick={() => moveScene(i, -1)} disabled={i === 0} aria-label="위로">
                      ↑
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => moveScene(i, 1)}
                      disabled={i === scenes.length - 1}
                      aria-label="아래로"
                    >
                      ↓
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      disabled={scenes.length <= 1}
                      onClick={() => editor.change("scenes", (list) => list.filter((s) => s.id !== scene.id))}
                    >
                      삭제
                    </Button>
                  </div>
                </div>

                {photoMode ? (
                <div className="grid gap-3 md:grid-cols-[96px_1fr]">
                  <AssetPicker
                    projectId={project.id}
                    sceneId={scene.id}
                    onMoveShot={moveShot}
                    assets={assets}
                    value={scene.assetId}
                    extras={scene.extraAssetIds}
                    takenBy={takenBy(scene.id)}
                    onChange={(assetId) => updateScene(scene.id, { assetId })}
                    onExtrasChange={(extraAssetIds) => updateScene(scene.id, { extraAssetIds })}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <p className="sm:col-span-2 rounded-lg bg-surface px-3 py-2 text-sm text-fg">🎬 {scene.narration || scene.caption}</p>
                    <Field label="카메라">
                      <select
                        className={inputClass}
                        value={scene.camera}
                        onChange={(e) => updateScene(scene.id, { camera: e.target.value as CameraMove })}
                      >
                        {CAMERA_MOVES.map((m) => (
                          <option key={m} value={m}>
                            {CAMERA_LABELS[m]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="길이(초)">
                      <input
                        type="number"
                        min={1}
                        max={10}
                        step={0.1}
                        className={inputClass}
                        value={scene.durationSec}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (value >= 1 && value <= 10) updateScene(scene.id, { durationSec: value });
                        }}
                      />
                    </Field>
                  </div>
                </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={isReview ? "썸네일·캐러셀 문구" : "자막"} className="sm:col-span-2">
                      <textarea
                        rows={2}
                        maxLength={60}
                        className={cx(inputClass, "text-base font-bold")}
                        value={scene.caption}
                        onChange={(e) => updateScene(scene.id, { caption: e.target.value })}
                      />
                    </Field>
                    {isReview ? null : (
                      <Field label="보조 자막">
                        <input
                          maxLength={60}
                          className={inputClass}
                          value={scene.subCaption}
                          onChange={(e) => updateScene(scene.id, { subCaption: e.target.value })}
                        />
                      </Field>
                    )}
                    <Field label={isReview ? "나레이션 (영상 자막)" : "나레이션"} className="sm:col-span-2">
                      <textarea
                        rows={2}
                        maxLength={200}
                        className={inputClass}
                        value={scene.narration}
                        onChange={(e) => updateNarration(scene.id, e.target.value)}
                      />
                    </Field>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}

/**
 * 장면 칸 작은 그림: 영상이 붙은 사진은 그 영상의 첫 화면을 보여 준다 — 미리보기·완성 영상은 영상이 나가는데 여기만 사진이라
 * 「왼쪽 사진이랑 오른쪽 미리보기가 다르게 나와요」(메이 12/15 수강생: 객실사우나 사진에 싱잉볼 영상이 붙어 있었다).
 */
function Thumb({ projectId, asset }: { projectId: string; asset: Project["assets"][number] }) {
  return asset.videoFile ? (
    <video
      key={asset.videoFile}
      src={`${projectFileUrl(projectId, asset.videoFile)}#t=0.1`}
      muted
      playsInline
      preload="metadata"
      aria-label={asset.label}
      className="size-full object-cover"
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
    <img src={projectFileUrl(projectId, asset.file)} alt={asset.label} className="size-full object-cover" />
  );
}

/** Photo grid to choose from (메이 2026-12-10: pick by looking at the photos, not from a text list). */
function PhotoGrid({
  projectId,
  assets,
  disabled,
  takenBy,
  onPick,
  onClose,
}: {
  projectId: string;
  assets: Project["assets"];
  disabled?: Set<string>;
  takenBy?: Map<string, number>;
  onPick: (assetId: string) => void;
  onClose: () => void;
}) {
  return (
    // 휴대폰: 화면 아래에서 올라오는 창(옆으로 튀어나가던 것), 컴퓨터: 사진 아래 작은 창.
    <div className="fixed inset-x-0 bottom-0 z-50 max-h-[70dvh] overflow-y-auto rounded-t-2xl border border-line bg-surface p-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[var(--shadow-card)] sm:absolute sm:inset-x-auto sm:top-full sm:bottom-auto sm:left-0 sm:mt-2 sm:max-h-none sm:w-[min(560px,85vw)] sm:rounded-xl sm:p-2">
      <div className="mb-2 flex items-center justify-between px-1">
        <p className="text-xs font-semibold text-muted">사진을 눌러 고르세요</p>
        <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-sm font-semibold text-muted hover:text-fg">
          닫기
        </button>
      </div>
      <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
        {assets.map((a, i) => {
          const off = disabled?.has(a.id);
          const taken = !off && takenBy?.has(a.id);
          return (
            <li key={a.id}>
              <button
                type="button"
                disabled={off}
                onClick={() => onPick(a.id)}
                title={a.label}
                className={cx(
                  "relative block aspect-[4/5] w-full overflow-hidden rounded-md bg-surface-3 outline-none ring-accent focus-visible:ring-2",
                  off ? "opacity-35" : taken ? "opacity-45 hover:opacity-100 hover:ring-2" : "hover:ring-2",
                )}
              >
                <Thumb projectId={projectId} asset={a} />
                <span className="absolute top-0.5 left-0.5 rounded bg-black/70 px-1 text-[10px] font-bold text-white">{i + 1}</span>
                {a.videoFile ? <span className="absolute top-0.5 right-0.5 rounded bg-black/70 px-1 text-[10px] text-white">🎬</span> : null}
                <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[10px] text-white">{a.label || "사진"}</span>
                {isReviewRefOnly(a) ? (
                  <span className="absolute inset-x-0 top-0 bg-amber-500/90 text-center text-[10px] font-bold text-white">후기 · 참고용</span>
                ) : null}
                {takenBy?.has(a.id) ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-bold text-white">{takenBy.get(a.id)}번 장면</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type ShotRef = { sceneId: string; index: number };
const SHOT_MIME = "application/x-may-shot";

/** Drag handlers for one shot slot (0 = 장면 첫 사진, 1.. = 이어지는 컷). */
function shotDrag(sceneId: string, index: number, onMoveShot: (from: ShotRef, to: ShotRef) => void, setOver: (v: boolean) => void) {
  return {
    draggable: true,
    // 휴대폰: 꾹 눌러 끌기 (PC 끌기는 손가락으로 안 된다, 메이 12/26)
    "data-touch-drop": JSON.stringify({ sceneId, index }),
    style: { WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" } as const,
    onTouchStart: (e: TouchEvent<HTMLElement>) => startTouchDrag(e, { sceneId, index } as ShotRef, onMoveShot),
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(SHOT_MIME, JSON.stringify({ sceneId, index }));
      e.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(SHOT_MIME)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      setOver(false);
      const raw = e.dataTransfer.getData(SHOT_MIME);
      if (!raw) return;
      e.preventDefault();
      onMoveShot(JSON.parse(raw) as ShotRef, { sceneId, index });
    },
  };
}

function AssetPicker({
  projectId,
  sceneId,
  onMoveShot,
  assets,
  value,
  extras,
  takenBy,
  onChange,
  onExtrasChange,
}: {
  projectId: string;
  sceneId: string;
  onMoveShot: (from: ShotRef, to: ShotRef) => void;
  assets: Project["assets"];
  value: string | null;
  extras: string[];
  /** 다른 장면에 이미 들어간 사진 → 흐리게 + 「N번 장면」 표시 (수강생 12/27 잘못 누름 · 메이: 눌러지긴 하게) */
  takenBy: Map<string, number>;
  onChange: (assetId: string | null) => void;
  onExtrasChange: (extraAssetIds: string[]) => void;
}) {
  const [open, setOpen] = useState<"main" | "add" | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const slot = (index: number) => shotDrag(sceneId, index, onMoveShot, (v) => setOver(v ? index : null));
  const current = assets.find((a) => a.id === value);
  const used = new Set([value ?? "", ...extras]);
  const canAdd = value !== null && extras.length < MAX_SCENE_SHOTS - 1 && assets.some((a) => !used.has(a.id));
  // 못 누르는 사진은 컷 추가일 때 이 장면에 이미 있는 사진뿐. 다른 장면에 쓴 사진은 흐리게만(같은 사진 또 쓸 수 있음, 메이 12/27)
  return (
    <div className="relative flex flex-row flex-wrap items-start gap-2 md:flex-col">
      <button
        type="button"
        aria-label="장면 사진 바꾸기"
        title="눌러서 바꾸거나, 다른 컷·다른 장면 사진을 끌어다 놓으세요"
        onClick={() => setOpen(open === "main" ? null : "main")}
        {...(current ? slot(0) : { ...slot(0), draggable: false })}
        className={cx(
          "group relative aspect-[9/16] w-24 cursor-grab overflow-hidden rounded-lg bg-surface-3 outline-none ring-accent focus-visible:ring-2",
          over === 0 && "ring-4",
        )}
      >
        {current ? (
          <Thumb projectId={projectId} asset={current} />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-xs text-faint">사진 고르기</span>
        )}
        {current?.videoFile ? (
          <span className="absolute top-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white">🎬</span>
        ) : null}
        {current && isReviewRefOnly(current) ? (
          <span className="absolute inset-x-0 top-0 bg-amber-500/90 py-0.5 text-center text-[10px] font-bold text-white" title={REVIEW_REF_NOTE}>
            후기 · 참고용
          </span>
        ) : null}
        {extras.length ? (
          <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px] font-bold text-white">+{extras.length}컷</span>
        ) : null}
        <span className="absolute inset-x-0 bottom-0 hidden bg-accent/90 py-0.5 text-center text-[10px] font-bold text-white group-hover:block">
          사진 바꾸기
        </span>
      </button>
      {extras.length ? (
        <ul className="flex w-24 flex-wrap gap-1" aria-label="이어지는 컷">
          {extras.map((id, k) => {
            const asset = assets.find((a) => a.id === id);
            if (!asset) return null;
            return (
              <li
                key={id}
                title="끌어서 순서 바꾸기"
                {...slot(k + 1)}
                className={cx("relative size-[44px] cursor-grab overflow-hidden rounded bg-surface-3 ring-accent", over === k + 1 && "ring-4")}
              >
                <Thumb projectId={projectId} asset={asset} />
                <button
                  type="button"
                  aria-label="컷 빼기"
                  onClick={() => onExtrasChange(extras.filter((x) => x !== id))}
                  className="absolute top-0 right-0 bg-black/70 px-1 text-[10px] leading-4 text-white"
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {canAdd ? (
        <button
          type="button"
          onClick={() => setOpen(open === "add" ? null : "add")}
          className="w-24 rounded-lg border border-dashed border-accent/50 py-1.5 text-xs font-semibold text-accent hover:bg-accent/10"
        >
          + 컷 추가
        </button>
      ) : null}
      {open ? (
        <PhotoGrid
          projectId={projectId}
          assets={assets}
          disabled={open === "add" ? used : undefined}
          takenBy={takenBy}
          onClose={() => setOpen(null)}
          onPick={(id) => {
            // 메이 12/27: 후기 사진을 고르면 구도 참고용이라고 알려 준다
            if (isReviewRefOnly(assets.find((a) => a.id === id) ?? {})) toast.info(REVIEW_REF_NOTE);
            if (open === "main") onChange(id);
            else onExtrasChange([...extras, id]);
            setOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}
