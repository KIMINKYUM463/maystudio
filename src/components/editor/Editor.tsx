"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SETTINGS_SAVED_EVENT } from "@/components/settings/SettingsDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { toast } from "@/components/toast";
import { Button, Spinner, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { ackFlowResult, onFlowResults } from "@/lib/client/flow-helper";
import { animateTargets, isGenericLabel } from "@/lib/photo-groups";
import { llmReady, replicateReady, ttsReady, visionReady, type MaskedSettings } from "@/lib/settings-view";
import { CAMERA_MOVES, type Project } from "@/lib/types";
import { shotSecFor } from "@/lib/script/review";
import { buildVideoProps, formatDuration, videoDurationInFrames } from "@/lib/video/props";
import { ProductStep } from "./ProductStep";
import { StayPicker } from "./StayPicker";
import { ScriptStep } from "./ScriptStep";
import { CarouselStep } from "./CarouselStep";
import { animatePath, waitForAnimate, type AnimateResult } from "./AssetVideoClip";
import { AutoCreatePanel, type AutoStage } from "./AutoCreatePanel";
import { BigPreview, ExpandIcon } from "./BigPreview";
import { StyleStep } from "./StyleStep";
import { useProjectEditor, type SaveState } from "./useProjectEditor";
import { VideoEditorDialog } from "./VideoEditorDialog";
import { usePreviewJump } from "./usePreviewJump";
import { ShopEditor } from "@/components/shop/ShopEditor";

const PreviewPlayer = dynamic(() => import("./PreviewPlayer"), {
  ssr: false,
  loading: () => <div className="aspect-[9/16] w-full animate-pulse rounded-[20px] bg-surface-2" />,
});

const STEPS = [
  // Step 0: pick a trending stay; the AI fills photos and facts for the product step.
  { id: "stay", label: "숙소 고르기" },
  // 2026-12-10 메이: info first, then the script, then photos picked for the script's lines.
  { id: "product", label: "숙소 정보" },
  { id: "script", label: "훅·대본" },
  { id: "photos", label: "장면 사진" },
  { id: "style", label: "스타일·음성" },
  // Copy and export live inside the video-editor popup (opened from this step).
  { id: "edit", label: "영상 편집" },
  // 메이 12/22: 릴스와 따로 만드는 여러 장 게시물 (대본·사진·클립을 그대로 쓴다).
  { id: "carousel", label: "캐러셀" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

const ACTIVE_RENDER = new Set<Project["render"]["status"]>(["queued", "bundling", "rendering"]);
const POLL_MS = 1500;

const SAVE_LABELS: Record<SaveState, string> = { idle: "", saving: "저장 중…", saved: "저장됨", error: "저장 실패" };

function stepDone(step: StepId, p: Project): boolean {
  switch (step) {
    case "stay":
    case "product":
      return Boolean(p.product.name && p.assets.length);
    case "script":
      return p.scenes.length > 0;
    case "photos":
      return p.scenes.length > 0 && p.assets.length > 0;
    case "style":
      return p.scenes.length > 0;
    case "edit":
      return p.render.status === "done";
    case "carousel":
      return p.carousel.status === "done";
  }
}

export function Editor({ id }: { id: string }) {
  const editor = useProjectEditor(id);
  const { project, loadError, saveState, syncRender } = editor;
  // 자막을 고르면 미리보기가 자막 나오는 곳으로 (메이 12/28 「여행도 마찬가지로」)
  const previewJump = usePreviewJump(project);
  const [settings, setSettings] = useState<MaskedSettings | null>(null);
  const [chosenStep, setStep] = useState<StepId | null>(null);
  // Until the user picks a step: empty projects open on 숙소 고르기, filled ones on 상품·사진.
  // A pending 쿠팡 import (picked on the map, or resumed after the helper reconnect reload) opens on 상품 정보 so it starts.
  const [pendingImport] = useState(() => {
    try {
      return typeof window !== "undefined" && Boolean(sessionStorage.getItem(`may-auto-import:${id}`));
    } catch {
      return false;
    }
  });
  const step: StepId =
    chosenStep ?? (pendingImport ? "product" : project && project.assets.length === 0 && !project.product.name ? "stay" : "product");
  const stepsRef = useRef<HTMLElement>(null);

  /** Switch step and bring the stepper back into view when the user had scrolled past it (e.g. "다음" at the page bottom). */
  function goTo(next: StepId) {
    if (next === "edit" && project?.scenes.length) setEditorOpen(true);
    setStep(next);
    const nav = stepsRef.current;
    if (nav && nav.getBoundingClientRect().top < 64) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      nav.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    }
  }
  const [starting, setStarting] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  /** Script and voice done → the video-editor step (popup). */
  function openEditor() {
    setStep("edit");
    setEditorOpen(true);
  }
  const [autoRunning, setAutoRunning] = useState(false);
  const [bigPreview, setBigPreview] = useState(false);
  /** One-click progress panel: the stage the pipeline is in, plus stages it skipped. */
  const [autoStage, setAutoStage] = useState<AutoStage | null>(null);
  const [autoSkipped, setAutoSkipped] = useState<Set<AutoStage>>(new Set());
  const [stale, setStale] = useState(false);

  // ---- Google Flow (메이 Flow 도우미) 결과: 사진·영상 자리에 넣는다 ----
  // 메이 12/15 수강생 「플로우에서 메이로 보냄인데 이미지에 반영 안 됨」: 예전엔 「숙소 정보·사진」 화면에서만 받아서,
  // 생성 중 다른 단계로 가면 결과가 조용히 버려졌다 → 편집 화면 어디서든 받고, 저장됐는지 도우미에게 알려 준다.
  const flowImageArrived = useRef(new Set<string>());
  useEffect(
    () =>
      onFlowResults((result) => {
        const [, assetId] = result.jobId.split(":");
        if (!assetId) return;
        const form = new FormData();
        form.append("file", new Blob([result.bytes], { type: result.mime }), result.kind === "image" ? "flow.png" : "flow.mp4");
        // 이 탭에서 Flow 이미지가 먼저 왔던 컷의 영상이면, 그 이미지로 만든 영상이니 사진도 그 이미지로 바꾼다.
        if (result.kind === "image") flowImageArrived.current.add(assetId);
        else if (flowImageArrived.current.delete(assetId)) form.append("promoteDraft", "1");
        const path = `/api/projects/${id}/assets/${encodeURIComponent(assetId)}/${result.kind === "image" ? "flow-image" : "clip"}`;
        void editor
          .run(() => api<{ project: Project }>(path, { method: "POST", body: form }))
          .then(() => {
            ackFlowResult(result.jobId, true);
            toast.success(result.kind === "image" ? "Flow 이미지를 사진 자리에 넣었어요." : "Flow 영상을 사진 자리에 붙였어요.");
          })
          .catch((error) => {
            ackFlowResult(result.jobId, false, errorMessage(error));
            toast.error(errorMessage(error));
          });
      }),
    [id, editor],
  );

  useEffect(() => {
    api<{ settings: MaskedSettings }>("/api/settings")
      .then(({ settings }) => setSettings(settings))
      .catch(() => setSettings(null));
    const onSaved = (e: Event) => setSettings((e as CustomEvent<MaskedSettings>).detail);
    window.addEventListener(SETTINGS_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, onSaved);
  }, []);

  const renderStatus = project?.render.status;
  const renderActive = Boolean(renderStatus && ACTIVE_RENDER.has(renderStatus)) && !stale;

  useEffect(() => {
    if (!renderActive) return;
    const timer = setInterval(async () => {
      try {
        const res = await api<{ render: Project["render"]; active: boolean }>(`/api/projects/${id}/render`);
        const finished = res.render.status === "done" || res.render.status === "error";
        syncRender(res.render, finished ? (res.render.status as "done" | "error") : undefined);
        if (res.render.status === "done") toast.success("영상이 완성됐어요!");
        if (res.render.status === "error") toast.error("렌더링에 실패했어요. 영상 편집 → 편집기의 「내보내기」 탭에서 원인을 확인하세요.");
        // The worker died without reporting (e.g. the PC slept); allow a fresh start.
        if (!res.active && !finished) setStale(true);
      } catch {
        // Transient network errors: keep polling.
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [id, renderActive, syncRender]);

  const startRender = useCallback(async () => {
    setStarting(true);
    try {
      await editor.flush();
      const { render } = await api<{ render: Project["render"] }>(`/api/projects/${id}/render`, { method: "POST" });
      setStale(false);
      syncRender(render, "rendering");
      toast.info("렌더링을 시작했어요. 이 화면을 벗어나도 계속 진행돼요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }, [editor, id, syncRender]);

  async function autoCreate() {
    if (!project) return;
    if (project.assets.length === 0 && !confirm("사진이 없으면 단색 배경 영상이 돼요. 계속할까요?")) return;
    if (project.scenes.length > 0 && !confirm("대본을 새로 만들고 바로 영상까지 만들어요. 직접 고친 대본은 바뀌어요. 계속할까요?")) {
      return;
    }
    setAutoRunning(true);
    const skip = (stage: AutoStage) => setAutoSkipped((prev) => new Set(prev).add(stage));
    setAutoSkipped(new Set());
    setAutoStage("classify");
    try {
      // Unlabelled import photos: let AI sort them first so the best water shot opens the reel.
      const classify = project.assets.length > 1 && project.assets.every((a) => isGenericLabel(a.label)) && visionReady(settings);
      if (!classify) skip("classify");
      let assets = project.assets;
      // Photos nobody checked for people yet (uploaded, or imported before this existed): mosaic faces first.
      if (assets.some((a) => !a.faceChecked)) {
        try {
          ({ assets } = (await editor.run(() => api<{ project: Project }>(`/api/projects/${id}/assets/faces`, { method: "POST", json: {} }))).project);
        } catch (error) {
          toast.error(`인물 모자이크는 건너뛰고 진행해요. (${errorMessage(error)})`);
        }
      }
      if (classify) {
        try {
          ({ assets } = (await editor.run(() => api<{ project: Project }>(`/api/projects/${id}/assets/classify`, { method: "POST" }))).project);
        } catch (error) {
          toast.error(`사진 분류는 건너뛰고 진행해요. (${errorMessage(error)})`);
        }
      }
      // Runbi-style: water/signature photos become short AI clips before the script is written (opt-in, billed).
      setAutoStage("animate");
      const targets = project.style.animatePhotos && replicateReady(settings) ? animateTargets(assets) : [];
      if (!targets.length) skip("animate");
      for (const asset of targets) {
        try {
          await editor.run(() => api<AnimateResult>(animatePath(id, asset.id), { method: "POST", json: {} }));
          await waitForAnimate(editor, id, asset.id);
        } catch (error) {
          toast.error(`${asset.label || "사진"} AI 영상은 건너뛰어요. (${errorMessage(error)})`);
        }
      }
      setAutoStage("script");
      const script = await editor.run(() =>
        api<{ project: Project; warning?: string }>(`/api/projects/${id}/script`, {
          method: "POST",
          json: { useAi: llmReady(settings), hookAngle: project.hookAngle },
        }),
      );
      if (script.warning) toast.error(script.warning);
      const { provider } = script.project.voice;
      setAutoStage("voice");
      if (provider === "none" || !ttsReady(settings, provider)) skip("voice");
      if (provider !== "none" && ttsReady(settings, provider)) {
        try {
          await editor.run(() => api<{ project: Project }>(`/api/projects/${id}/voice`, { method: "POST" }));
        } catch (error) {
          toast.error(`나레이션 생성에 실패해 자막만으로 진행해요. (${errorMessage(error)})`);
        }
      }
      openEditor();
      setAutoStage("render");
      await startRender();
    } catch (error) {
      setAutoStage("error");
      toast.error(errorMessage(error));
    } finally {
      setAutoRunning(false);
    }
  }

  // The render outcome arrives by polling; derive the panel's final stage from it instead of syncing state.
  const shownStage: AutoStage | null =
    autoStage === "render" && renderStatus === "done"
      ? "done"
      : autoStage === "render" && renderStatus === "error"
        ? "error"
        : autoStage;

  const deferred = useDeferredValue(project);
  const videoProps = useMemo(
    () => (deferred ? buildVideoProps(deferred, (file) => projectFileUrl(id, file)) : null),
    [deferred, id],
  );
  // Before a script exists the phone still plays something: every photo/clip in order at the cut pace.
  const previewProps = useMemo(() => {
    if (!deferred || !videoProps || deferred.scenes.length || !deferred.assets.length) return videoProps;
    const sec = shotSecFor(deferred.style);
    const scenes = deferred.assets.map((asset, i) => ({
      id: `photo-${asset.id}`,
      kind: i === 0 ? ("hook" as const) : ("feature" as const),
      assetId: asset.id,
      extraAssetIds: [],
      caption: "",
      subCaption: "",
      narration: "",
      camera: CAMERA_MOVES[i % CAMERA_MOVES.length],
      durationSec: asset.videoFile ? Math.max(sec, 3) : sec,
    }));
    return buildVideoProps({ ...deferred, scenes }, (file) => projectFileUrl(id, file));
  }, [deferred, videoProps, id]);

  if (loadError) {
    return (
      <div className="mx-auto max-w-lg px-5 py-24 text-center">
        <p className="text-lg font-bold">{loadError}</p>
        <Link href="/" className="mt-4 inline-block text-accent underline-offset-2 hover:underline">
          대시보드로 돌아가기
        </Link>
      </div>
    );
  }
  if (!project || !videoProps) {
    return (
      <div className="flex justify-center py-32 text-muted">
        <Spinner className="size-6" />
      </div>
    );
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const renderer = { start: startRender, starting, active: renderActive };
  const stepProps = {
    project,
    editor,
    settings,
    openEditor: () => openEditor(),
    goVoice: () => {
      setEditorOpen(false);
      goTo("style");
    },
  };
  const seconds = formatDuration(videoDurationInFrames(videoProps));
  // 쇼핑숏폼 (메이 12/27): 같은 영상 엔진, 화면만 7단계
  if (project.shop) return <ShopEditor {...stepProps} videoProps={videoProps} renderer={renderer} />;

  return (
    <div className="mx-auto max-w-7xl px-5 py-6">
      <VideoEditorDialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        videoProps={videoProps}
        renderer={renderer}
        {...stepProps}
      />
      {shownStage ? (
        <AutoCreatePanel
          stage={shownStage}
          progress={project.render.progress}
          skipped={autoSkipped}
          hookLine={project.scenes[0]?.narration ?? ""}
          onClose={() => setAutoStage(null)}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/" className="rounded-lg px-1 py-1 text-sm font-medium text-muted hover:text-fg">
          ← 내 숏폼
        </Link>
        <input
          aria-label="프로젝트 제목"
          value={project.title}
          maxLength={80}
          onChange={(e) => editor.change("title", e.target.value)}
          className="min-w-0 flex-1 basis-full rounded-lg bg-transparent sm:basis-0 px-2 py-1 text-2xl font-black tracking-tight outline-none hover:bg-surface focus:bg-surface focus:ring-2 focus:ring-accent/25"
        />
        <StatusBadge status={project.status} />
        <span className={cx("w-16 text-xs", saveState === "error" ? "text-danger" : "text-faint")}>{SAVE_LABELS[saveState]}</span>
        <Button size="lg" onClick={() => openEditor()} disabled={project.scenes.length === 0}>
          영상 편집
        </Button>
      </div>

      <nav ref={stepsRef} aria-label="만드는 단계" className="mt-6 scroll-mt-20 rounded-2xl border border-line bg-surface px-2 pt-4 pb-3 shadow-[var(--shadow-card)]">
        <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))` }}>
          {/* Route line between the first and last stop; the coral part shows how far along we are. */}
          <span aria-hidden className="absolute top-[18px] h-0.5 bg-line" style={{ left: `${50 / STEPS.length}%`, right: `${50 / STEPS.length}%` }} />
          <span
            aria-hidden
            className="absolute top-[18px] h-0.5 bg-accent transition-[width] duration-500"
            style={{ left: `${50 / STEPS.length}%`, width: `${(stepIndex / (STEPS.length - 1)) * (100 - 100 / STEPS.length)}%` }}
          />
          {STEPS.map((s, i) => {
            const done = stepDone(s.id, project);
            const active = step === s.id;
            return (
              <li key={s.id} className="relative">
                <button
                  type="button"
                  onClick={() => goTo(s.id)}
                  aria-current={active ? "step" : undefined}
                  className="group flex w-full flex-col items-center gap-1.5 rounded-xl px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                >
                  <span
                    className={cx(
                      "flex size-9 items-center justify-center rounded-full border-2 text-sm font-black transition",
                      active
                        ? "border-accent bg-accent text-white shadow-[0_6px_14px_-6px_var(--color-accent)]"
                        : done
                          ? "border-success bg-success text-white"
                          : "border-line bg-surface text-muted group-hover:border-faint",
                    )}
                  >
                    {done && !active ? <CheckIcon /> : i + 1}
                  </span>
                  <span
                    className={cx(
                      "text-center text-xs font-semibold sm:text-sm",
                      active ? "text-fg" : "text-muted group-hover:text-fg",
                    )}
                  >
                    {s.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className={cx("mt-5 grid gap-6", step !== "stay" && step !== "carousel" && "lg:grid-cols-[minmax(0,1fr)_340px]")}>
        <div className="min-w-0">
          {step === "stay" ? <StayPicker projectId={project.id} editor={editor} onDone={() => goTo("product")} /> : null}
          {step === "product" ? <ProductStep {...stepProps} part="info" /> : null}
          {step === "script" ? <ScriptStep {...stepProps} /> : null}
          {step === "photos" ? (
            <div className="flex flex-col gap-5">
              <ScriptStep {...stepProps} part="photos" />
              <ProductStep {...stepProps} part="photos" />
            </div>
          ) : null}
          {step === "style" ? <StyleStep {...stepProps} /> : null}
          {step === "carousel" ? <CarouselStep {...stepProps} /> : null}
          {step === "edit" ? (
            <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-[var(--shadow-card)]">
              <p className="font-display text-2xl font-extrabold tracking-[-0.02em]">영상 편집</p>
              <p className="mt-2 text-sm text-muted">장면·자막 수정, 썸네일, 업로드 문구, 내보내기를 편집기에서 한 번에 해요.</p>
              <Button size="lg" variant="primary" className="mt-5" onClick={() => setEditorOpen(true)} disabled={project.scenes.length === 0}>
                편집기 열기
              </Button>
              {project.scenes.length === 0 ? <p className="mt-3 text-xs text-faint">먼저 대본을 만들어 주세요.</p> : null}
            </div>
          ) : null}

          <div className="mt-6 flex justify-between">
            <Button variant="ghost" disabled={stepIndex === 0} onClick={() => goTo(STEPS[stepIndex - 1].id)}>
              ← 이전
            </Button>
            {stepIndex < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => goTo(STEPS[stepIndex + 1].id)}>다음: {STEPS[stepIndex + 1].label} →</Button>
            ) : null}
          </div>
        </div>

        {/* The stay lookbook gets the full width; there is nothing to preview yet. */}
        <aside className={cx("lg:sticky lg:top-20 lg:self-start", (step === "stay" || step === "carousel") && "hidden")}>
          <div className="mx-auto flex max-w-[320px] items-baseline justify-between px-1">
            <span className="flex items-center gap-2 text-sm font-bold text-fg">
              실시간 미리보기
              {previewProps?.scenes.length ? (
                <button
                  type="button"
                  onClick={() => setBigPreview(true)}
                  aria-label="미리보기 전체보기"
                  title="크게 보기"
                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <ExpandIcon />
                  전체보기
                </button>
              ) : null}
            </span>
            <span className="tabular text-xs font-semibold text-muted">
              {videoProps.scenes.length
                ? `${videoProps.scenes.length}장면 · ${seconds}`
                : previewProps?.scenes.length
                  ? `사진 ${previewProps.scenes.length}장 미리보기`
                  : `0장면 · ${seconds}`}
            </span>
          </div>
          {bigPreview && previewProps ? <BigPreview props={previewProps} onClose={() => setBigPreview(false)} /> : null}
          <PhoneFrame>
            {previewProps?.scenes.length ? (
              // 메이 12/13 아이폰 「이 페이지를 열 수 없음」: 편집기의 큰 미리보기와 이 미리보기가 동시에 돌면 아이폰 탭이 메모리가 모자라
              // 꺼졌다. 편집기가 열려 있으면 이쪽은 쉬고, 휴대폰에서는 눌렀을 때만 미리보기를 켠다.
              editorOpen ? (
                // 눌러서 여기 미리보기로 돌아올 수 있게 (검은 칸에 갇히지 않게)
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="flex aspect-[9/16] w-full flex-col items-center justify-center gap-2 bg-black p-8 text-center text-xs text-white/70"
                >
                  편집기에서 미리보기 중이에요
                  <span className="rounded-md bg-white/15 px-2 py-1 text-white">여기서 보기</span>
                </button>
              ) : (
                <TapToPreview poster={previewProps.scenes[0]?.shots[0]?.imageSrc}>
                  <PreviewPlayer props={previewProps} jump={previewJump} />
                </TapToPreview>
              )
            ) : (
              <div className="flex aspect-[9/16] w-full flex-col items-center justify-center gap-3 bg-surface-2 p-8 text-center text-sm text-muted">
                <FilmIcon />
                사진을 가져오면 여기서 순서대로 바로 보여드려요.
              </div>
            )}
          </PhoneFrame>
          <p className="mx-auto mt-4 max-w-[320px] px-1 text-xs leading-relaxed text-faint">
            미리보기는 실제 렌더와 같은 템플릿이에요. 자막은 인스타 UI에 가리지 않는 안전 영역 안에 배치돼요.
          </p>
        </aside>
      </div>
    </div>
  );
}

/** Phone bezel around the live preview so it reads as the reel your followers will see. */
/** On a phone the live preview starts only after a tap (and stops when the step changes) — it is the heaviest thing on the page. */
function TapToPreview({ poster, children }: { poster?: string; children: ReactNode }) {
  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const [on, setOn] = useState(false);
  if (!phone || on) return <>{children}</>;
  return (
    <button type="button" onClick={() => setOn(true)} className="relative block aspect-[9/16] w-full bg-black">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
        <img src={poster} alt="" className="size-full object-cover opacity-80" />
      ) : null}
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-black/70 px-4 py-2 text-sm font-bold text-white">▶ 미리보기 보기</span>
      </span>
    </button>
  );
}

function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative mx-auto mt-3 w-full max-w-[320px] rounded-[2.75rem] bg-[#111827] p-[10px] shadow-[0_28px_50px_-24px_rgba(30,58,138,0.45),inset_0_0_0_1.5px_rgba(255,255,255,0.08)]">
      {/* Side buttons */}
      <span aria-hidden className="absolute top-28 -left-[3px] h-10 w-[3px] rounded-l bg-[#1f2937]" />
      <span aria-hidden className="absolute top-40 -left-[3px] h-14 w-[3px] rounded-l bg-[#1f2937]" />
      <span aria-hidden className="absolute top-32 -right-[3px] h-16 w-[3px] rounded-r bg-[#1f2937]" />
      <div className="relative overflow-hidden rounded-[2.2rem] bg-black">
        <span aria-hidden className="pointer-events-none absolute top-2.5 left-1/2 z-10 h-6 w-24 -translate-x-1/2 rounded-full bg-black" />
        {children}
      </div>
    </div>
  );
}

const ICON = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function BoltIcon() {
  return (
    <svg {...ICON}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg {...ICON} width={16} height={16} strokeWidth={3}>
      <path d="m5 12 5 5 9-10" />
    </svg>
  );
}

function FilmIcon() {
  return (
    <svg {...ICON} width={32} height={32} strokeWidth={1.8} className="text-faint">
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4" />
    </svg>
  );
}
