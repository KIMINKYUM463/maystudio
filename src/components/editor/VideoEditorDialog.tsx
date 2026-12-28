"use client";

import dynamic from "next/dynamic";
import { joinNarration, saveBlob, saveFromUrl } from "@/lib/client/save-file";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { buttonClass, cx, Spinner } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { speechSeconds } from "@/lib/script/subtitles";
import { type Project, type Scene } from "@/lib/types";
import { clipSecFromFile, FPS, transitionFramesFor, type VideoProps } from "@/lib/video/props";
import { BigPreview, ExpandIcon } from "./BigPreview";
import { CopyStep } from "./CopyStep";
import { CoverFramePicker } from "./CoverFramePicker";
import type { EditorPlayerHandle } from "./EditorPlayer";
import { ExportStep, type RenderStarter } from "./ExportStep";
import { Timeline } from "./Timeline";
import type { StepProps } from "./useProjectEditor";

const EditorPlayer = dynamic(() => import("./EditorPlayer"), {
  ssr: false,
  loading: () => <div className="aspect-[9/16] w-full animate-pulse bg-surface-2" />,
});

const CoverPreview = dynamic(() => import("./CoverPreview"), {
  ssr: false,
  loading: () => <div className="aspect-[9/16] w-full animate-pulse bg-surface-2" />,
});


const TABS = [
  { id: "scenes", label: "장면" },
  { id: "cover", label: "썸네일" },
  { id: "copy", label: "업로드 문구" },
  { id: "export", label: "내보내기" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold",
        ok ? "bg-success/10 text-success" : "bg-surface-3 text-muted",
      )}
    >
      {ok ? "✓" : "·"} {label}
    </span>
  );
}

/**
 * Full-screen video editor that opens once script and voice exist: phone preview with a playhead,
 * per-scene editing, cover, upload copy and export in tabs, and a 자막/영상/소리 timeline.
 */
export function VideoEditorDialog({
  open,
  onClose,
  videoProps,
  renderer,
  ...stepProps
}: StepProps & { open: boolean; onClose: () => void; videoProps: VideoProps; renderer: RenderStarter }) {
  const { project, editor } = stepProps;
  const ref = useRef<HTMLDialogElement>(null);
  const player = useRef<EditorPlayerHandle>(null);
  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const [playerOn, setPlayerOn] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [tab, setTab] = useState<TabId>("scenes");
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [voicing, setVoicing] = useState(false);
  const [big, setBig] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // 메이 12/14 수강생 「미리편집기가 안 없어져서 계속 시꺼멓게 떠 있어요」: showModal이 실패하면(이미 열린 창, 뒤로/앞으로 가기 직후 등)
    // 편집기는 안 보이는데 「편집기가 열려 있음」으로 남아 오른쪽 미리보기가 검은 칸이 됐다 → 실패하면 닫힌 것으로 돌린다.
    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        onClose();
      }
    }
    if (!open && dialog.open) dialog.close();
  }, [open, onClose]);

  // Scene start frames on the real timeline (hard cuts or overlapping transitions).
  const starts = useMemo(() => {
    const overlap = transitionFramesFor(videoProps.style.template);
    const list: { id: string; from: number; to: number }[] = [];
    for (let i = 0, from = 0; i < videoProps.scenes.length; i++) {
      const s = videoProps.scenes[i];
      list.push({ id: s.id, from, to: from + s.durationInFrames });
      from += s.durationInFrames - (i < videoProps.scenes.length - 1 ? overlap : 0);
    }
    return list;
  }, [videoProps]);
  const activeScene = starts.find((s) => frame >= s.from && frame < s.to)?.id ?? null;

  const onFrame = useCallback((f: number) => setFrame(f), []);
  const onPlaying = useCallback((p: boolean) => setPlaying(p), []);

  function seek(f: number) {
    player.current?.seekTo(f);
    setFrame(f);
  }

  function updateScene(id: string, patch: Partial<Scene>) {
    editor.change("scenes", (list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  const [savingVoice, setSavingVoice] = useState(false);
  /** 장면별 나레이션을 순서대로 이어 한 파일(wav)로 저장 */
  async function saveNarration() {
    setSavingVoice(true);
    try {
      const urls = project.scenes.filter((s) => s.audioFile).map((s) => projectFileUrl(project.id, s.audioFile!));
      await saveBlob(await joinNarration(urls), `${project.title || "숏폼"}_나레이션.wav`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingVoice(false);
    }
  }
  const [voicePlaying, setVoicePlaying] = useState<string | null>(null);
  /** ▶ 목소리 듣기 — pressing it again (■ 멈추기) stops; another scene's voice replaces it. */
  function playVoice(scene: Scene) {
    if (!scene.audioFile) return;
    audio.current?.pause();
    if (voicePlaying === scene.id) {
      setVoicePlaying(null);
      return;
    }
    const el = new Audio(projectFileUrl(project.id, scene.audioFile));
    audio.current = el;
    el.onended = () => setVoicePlaying((id) => (id === scene.id ? null : id));
    setVoicePlaying(scene.id);
    void el.play().catch(() => setVoicePlaying(null));
  }

  const [coverWriting, setCoverWriting] = useState(false);
  async function writeCover() {
    setCoverWriting(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/cover`, { method: "POST" }));
      toast.success("썸네일 문구 2줄을 새로 썼어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCoverWriting(false);
    }
  }

  async function regenerateVoice() {
    setVoicing(true);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/voice`, { method: "POST" }));
      toast.success("바뀐 대본으로 목소리를 다시 만들었어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setVoicing(false);
    }
  }

  const scenes = project.scenes;
  const voiceOn = project.voice.provider !== "none";
  const voiced = voiceOn && scenes.length > 0 && scenes.every((s) => !s.narration.trim() || s.audioFile);
  const render = project.render;
  const assetSrc = (id: string | null) => {
    const asset = id ? project.assets.find((a) => a.id === id) : undefined;
    return asset ? projectFileUrl(project.id, asset.file) : null;
  };
  const seconds = (f: number) => (f / FPS).toFixed(1);
  // 쇼핑숏폼은 사진 대신 컷 영상: 그 장면 첫 컷의 쓰는 구간 첫 화면 (메이 12/28 「장면 탭 왼쪽에 이미지가 안 나와」)
  const shopCutsOf = (sceneId: string) => project.shop?.cuts.filter((c) => c.sceneId === sceneId) ?? [];
  const shopThumb = (sceneId: string) => {
    const cut = shopCutsOf(sceneId)[0];
    if (!cut) return null;
    if (cut.erasedFile) return { src: projectFileUrl(project.id, cut.erasedFile), t: 0 };
    const source = project.shop?.sources.find((x) => x.id === cut.sourceId);
    return source?.file ? { src: projectFileUrl(project.id, source.file), t: cut.clipStart } : null;
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby="video-editor-title"
      onClose={() => {
        // 메이 12/16: 편집 창을 닫으면 미리보기 영상의 나레이션·장면 목소리 듣기도 같이 멈춘다.
        audio.current?.pause();
        setVoicePlaying(null);
        player.current?.pause();
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-bg p-0 text-fg backdrop:bg-slate-900/40"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-surface/90 px-5 py-3 backdrop-blur">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-white shadow-[0_6px_16px_-6px_var(--color-accent)]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m12 3 1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2Z" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-accent">AI 자동편집</p>
            <h2 id="video-editor-title" className="truncate text-base font-bold">
              {project.title}
            </h2>
          </div>
          <div className="ml-auto hidden items-center gap-1.5 md:flex">
            <Check ok={scenes.length > 0} label="대본" />
            <Check ok={voiced} label="음성" />
            <Check ok={render.status === "done"} label={renderer.active ? `렌더링 ${Math.round(render.progress * 100)}%` : "렌더링"} />
          </div>
          {voiced ? (
            <button type="button" onClick={() => void saveNarration()} disabled={savingVoice} className={buttonClass({ variant: "secondary", size: "sm" })}>
              {savingVoice ? <Spinner className="size-3" /> : null}
              나레이션 내려받기
            </button>
          ) : null}
          {render.status === "done" && render.outputFile ? (
            <button
              type="button"
              onClick={() =>
                void saveFromUrl(projectFileUrl(project.id, render.outputFile!), `${project.title || "숏폼"}.mp4`).catch((error) => toast.error(errorMessage(error)))
              }
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              mp4 내려받기
            </button>
          ) : null}
          <button type="button" onClick={() => ref.current?.close()} className={buttonClass({ variant: "ghost", size: "sm" })}>
            ✕ 닫기
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div className="mx-auto grid max-w-[1400px] gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
            {/* Player */}
            <div className="flex flex-col gap-3 lg:sticky lg:top-0 lg:self-start">
              {/* 메이 12/13 휴대폰: 미리보기가 첫 화면을 다 차지해서 아래 편집 칸이 안 보였다 → 휴대폰은 작게 */}
              <div className="relative mx-auto w-full max-w-[200px] rounded-[2rem] bg-[#111827] p-[7px] shadow-[0_28px_50px_-24px_rgba(30,58,138,0.45)] sm:max-w-[320px] sm:rounded-[2.75rem] sm:p-[10px]">
                <div className="relative overflow-hidden rounded-[1.6rem] bg-black sm:rounded-[2.2rem]">
                  <span aria-hidden className="pointer-events-none absolute top-2.5 left-1/2 z-10 h-6 w-24 -translate-x-1/2 rounded-full bg-black" />
                  {scenes.length ? (
                    phone && !playerOn ? (
                      // 메이 12/13 아이폰: 편집기를 열자마자(나레이션 생성 직후 포함) 탭이 꺼졌다 — 휴대폰은 눌러야 미리보기를 켠다.
                      <button type="button" onClick={() => setPlayerOn(true)} className="relative block aspect-[9/16] w-full bg-black">
                        {videoProps.scenes[0]?.shots[0]?.imageSrc ? (
                          // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
                          <img src={videoProps.scenes[0].shots[0].imageSrc} alt="" className="size-full object-cover opacity-80" />
                        ) : null}
                        <span className="absolute inset-0 flex items-center justify-center">
                          <span className="rounded-full bg-black/70 px-4 py-2 text-sm font-bold text-white">▶ 미리보기 보기</span>
                        </span>
                      </button>
                    ) : (
                      <EditorPlayer ref={player} props={videoProps} onFrame={onFrame} onPlaying={onPlaying} />
                    )
                  ) : (
                    <div className="flex aspect-[9/16] items-center justify-center p-8 text-center text-sm text-white/70">대본을 먼저 만들어 주세요.</div>
                  )}
                </div>
              </div>
              <div className="mx-auto flex w-full max-w-[320px] flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-line bg-surface px-3 py-2">
                {/* 끌어서 원하는 곳 자막·장면을 멈춘 채로 본다 (메이 12/28 「움직일 수 있는 바가 있어야」) */}
                <input
                  type="range"
                  aria-label="영상 위치"
                  min={0}
                  max={Math.max(0, (starts.at(-1)?.to ?? 1) - 1)}
                  value={Math.min(frame, Math.max(0, (starts.at(-1)?.to ?? 1) - 1))}
                  disabled={!scenes.length || (phone && !playerOn)}
                  onChange={(e) => {
                    if (playing) player.current?.toggle();
                    seek(Number(e.target.value));
                  }}
                  className="h-2 w-full basis-full cursor-pointer accent-[var(--color-accent)] disabled:opacity-40"
                />
                <button type="button" aria-label="처음으로" onClick={() => seek(0)} className="text-muted hover:text-fg">
                  ⏮
                </button>
                <button
                  type="button"
                  aria-label={playing ? "일시정지" : "재생"}
                  onClick={(e) => (player.current ? player.current.toggle(e) : setPlayerOn(true))}
                  className="flex size-9 items-center justify-center rounded-full bg-accent text-white"
                >
                  {playing ? "❚❚" : "▶"}
                </button>
                <span className="tabular text-xs text-muted">
                  {seconds(frame)}초 / {seconds(starts.at(-1)?.to ?? 0)}초
                </span>
                <button
                  type="button"
                  aria-label="전체보기"
                  title="크게 보기"
                  disabled={!scenes.length}
                  onClick={() => {
                    if (playing) player.current?.toggle();
                    setBig(true);
                  }}
                  className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40"
                >
                  <ExpandIcon />
                  전체보기
                </button>
              </div>
              {big ? <BigPreview props={videoProps} onClose={() => setBig(false)} /> : null}
            </div>

            {/* Tabs */}
            <div className="min-w-0 rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
              <nav className="flex gap-1 overflow-x-auto border-b border-line px-3 pt-3" role="tablist">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={cx(
                      "shrink-0 rounded-t-xl px-3 py-2 text-sm font-semibold whitespace-nowrap transition sm:px-4",
                      tab === t.id ? "bg-fg text-white" : "text-muted hover:text-fg",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>

              {/* 휴대폰은 안쪽 상자 스크롤 없이 화면 전체로 내려가게 (상자 안 스크롤에서 문장이 잘렸다) */}
              <div className="p-3 sm:p-4 lg:max-h-[56dvh] lg:overflow-y-auto">
                {tab === "scenes" ? (
                  <div className="flex flex-col gap-3">
                    {/* 자막 크기·위치 바는 스타일 단계로 옮겨서 장면 탭에선 뺌 (메이 12/28 「장면에 자막 위치랑 크기 조절하는 거 없애」) */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted">장면을 누르면 그 위치로 이동해요. 대본을 고친 뒤에는 목소리를 다시 만들어 주세요.</p>
                      {voiced ? (
                        <button
                          type="button"
                          onClick={() => void saveNarration()}
                          disabled={savingVoice}
                          className={buttonClass({ variant: "secondary", size: "sm" })}
                        >
                          {savingVoice ? <Spinner className="size-3" /> : null}
                          ⬇ 나레이션 저장
                        </button>
                      ) : null}
                      {voiceOn ? (
                        <button
                          type="button"
                          onClick={() => void regenerateVoice()}
                          disabled={voicing}
                          className={buttonClass({ variant: "secondary", size: "sm" })}
                        >
                          {voicing ? <Spinner className="size-3" /> : null}
                          목소리 다시 만들기
                        </button>
                      ) : null}
                    </div>
                    {scenes.map((scene, i) => {
                      const range = starts[i];
                      const thumb = assetSrc(scene.assetId);
                      const shopFrame = project.shop ? shopThumb(scene.id) : null;
                      return (
                        <div
                          key={scene.id}
                          className={cx(
                            "grid grid-cols-[64px_minmax(0,1fr)] gap-3 rounded-2xl border p-3 transition",
                            activeScene === scene.id ? "border-accent bg-accent/[0.04] ring-2 ring-accent/15" : "border-line",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => range && seek(range.from)}
                            className="relative aspect-[9/16] overflow-hidden rounded-lg bg-surface-3 bg-cover bg-center"
                            style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
                            aria-label={`${i + 1}번 장면으로 이동`}
                          >
                            {shopFrame ? (
                              <video src={`${shopFrame.src}#t=${shopFrame.t}`} preload="metadata" muted playsInline className="pointer-events-none absolute inset-0 size-full object-cover" />
                            ) : null}
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="flex size-5 items-center justify-center rounded-full bg-fg text-[11px] font-bold text-white">{i + 1}</span>
                              <span className="tabular font-semibold text-muted">
                                {range ? `${seconds(range.from)}~${seconds(range.to)}초` : ""} · 컷 {project.shop ? shopCutsOf(scene.id).length : 1 + scene.extraAssetIds.length}개
                              </span>
                              {scene.audioFile ? (
                                <button type="button" onClick={() => playVoice(scene)} className="ml-auto rounded-full border border-line px-2 py-0.5 font-semibold text-fg hover:border-accent">
                                  {voicePlaying === scene.id ? "■ 멈추기" : "▶ 목소리 듣기"}
                                </button>
                              ) : null}
                            </div>
                            <textarea
                              aria-label={`${i + 1}번 장면 나레이션`}
                              value={scene.narration}
                              rows={3}
                              maxLength={200}
                              onChange={(e) =>
                                updateScene(scene.id, {
                                  narration: e.target.value,
                                  durationSec: project.style.template === "review" ? speechSeconds(e.target.value) : scene.durationSec,
                                })
                              }
                              className="mt-2 w-full resize-none rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm leading-relaxed outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
                            />
                            {/* 쇼핑: 컷마다 「여기부터·여기까지만 쓰기」 (메이 12/28 「장면에 왜 아직도 여기서 여기까지 쓰기가 없어 여행처럼」) */}
                            {project.shop
                              ? shopCutsOf(scene.id).map((cut, k) => {
                                  const index = project.shop!.cuts.indexOf(cut);
                                  const source = project.shop!.sources.find((x) => x.id === cut.sourceId);
                                  if (!source?.file) return null;
                                  return (
                                    <ShopCutTrim
                                      key={`${cut.sourceId}-${cut.clipId}-${k}`}
                                      projectId={project.id}
                                      index={index}
                                      src={projectFileUrl(project.id, source.file)}
                                      poster={source.coverFile ? projectFileUrl(project.id, source.coverFile) : ""}
                                      clipSec={source.durationSec ?? Math.max(cut.clipEnd, 4)}
                                      start={cut.clipStart}
                                      end={cut.clipEnd}
                                      label={`컷 ${k + 1} · 자막 ${(cut.end - cut.start).toFixed(1)}초`}
                                      run={editor.run}
                                    />
                                  );
                                })
                              : null}
                            {[scene.assetId, ...scene.extraAssetIds].map((aid, k) => {
                              const any = aid ? project.assets.find((a) => a.id === aid) : undefined;
                              // 메이 12/27 양양 파르나스: AI 영상이 없는 사진 컷은 목록에서 빠져 「메인 사진만 나온다」로 보였다 → 사진 컷도 보여 준다
                              if (any && !any.videoFile)
                                return (
                                  <div key={`${aid}-${k}`} className="mt-2 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-2">
                                    <div className="aspect-[9/16] w-10 shrink-0 rounded-md bg-surface-3 bg-cover bg-center" style={{ backgroundImage: `url(${projectFileUrl(project.id, any.file)})` }} />
                                    <p className="min-w-0 text-xs">
                                      <span className="font-semibold">{`컷 ${k + 1}${any.label ? ` · ${any.label}` : ""}`}</span>
                                      <span className="block text-muted">사진 컷이에요. 영상이 없어서 길이 조절 없이 사진 그대로 나와요.</span>
                                    </p>
                                  </div>
                                );
                              const asset = any?.videoFile ? any : undefined;
                              return asset ? (
                                <ClipTrim
                                  key={`${aid}-${k}`}
                                  src={projectFileUrl(project.id, asset.videoFile!)}
                                  poster={projectFileUrl(project.id, asset.file)}
                                  clipSec={clipSecFromFile(asset.videoFile) ?? 4}
                                  startSec={asset.clipStartSec || 0}
                                  endSec={asset.clipEndSec || 0}
                                  label={`컷 ${k + 1}${asset.label ? ` · ${asset.label}` : ""}`}
                                  onChange={(range) => editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, ...range } : a)))}
                                />
                              ) : null;
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {tab === "cover" ? (
                  // 쇼핑·여행 같게 (메이 12/28 「여행 편집기 썸네일 탭도 쇼핑처럼」): 미리보기 | 화면 선택 (같은 세로 길이), 그 아래 문구 후보 두 칸씩
                  <div className="grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                    <div className="mx-auto w-full max-w-[200px] md:max-w-none">
                      <div className="overflow-hidden rounded-2xl bg-surface-3 shadow-[var(--shadow-card)]">
                        <CoverPreview props={videoProps} />
                      </div>
                    </div>
                    <div className="relative flex min-h-[320px] min-w-0 flex-col">
                      <p className="text-sm font-bold">썸네일 화면 선택</p>
                      <div className="relative mt-2 min-h-0 flex-1">
                        <div className="absolute inset-0 overflow-y-auto pr-1">
                          <CoverFramePicker project={project} scenes={videoProps.scenes} run={editor.run} />
                        </div>
                      </div>
                    </div>
                    <div className="min-w-0 md:col-span-2">
                      {project.shop?.thumbTexts.length ? (
                        <>
                          <p className="text-sm font-bold">썸네일 문구 고르기</p>
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            {project.shop.thumbTexts.map((t, i) => {
                              const text = t.split("|").map((l) => l.trim()).join("\n").slice(0, 60);
                              const on = (scenes[0]?.caption ?? "").replace(/\s+/g, " ").trim() === text.replace(/\s+/g, " ").trim();
                              return (
                                <button
                                  key={i}
                                  type="button"
                                  onClick={() => scenes[0] && updateScene(scenes[0].id, { caption: text })}
                                  className={cx(
                                    "whitespace-pre-line rounded-xl border px-3 py-2 text-left text-sm font-bold leading-snug transition",
                                    on ? "border-accent bg-accent/10 text-fg ring-2 ring-accent" : "border-line bg-surface hover:border-accent",
                                  )}
                                >
                                  {text}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      ) : null}
                      <div className="mt-5 flex items-center justify-between gap-3">
                        <p className="text-sm font-bold">썸네일 문구 직접 고치기</p>
                        <button
                          type="button"
                          onClick={() => void writeCover()}
                          disabled={coverWriting}
                          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold hover:border-faint disabled:opacity-50"
                        >
                          {coverWriting ? "쓰는 중…" : "AI로 썸네일 문구 쓰기"}
                        </button>
                      </div>
                      {scenes[0] ? (
                        <textarea
                          aria-label="썸네일 문구"
                          value={scenes[0].caption}
                          rows={2}
                          maxLength={60}
                          onChange={(e) => updateScene(scenes[0].id, { caption: e.target.value })}
                          className="mt-2 w-full resize-none rounded-xl border border-line bg-surface-2 px-3 py-2 font-display text-lg leading-snug font-extrabold outline-none focus:border-accent"
                        />
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {tab === "copy" ? <CopyStep {...stepProps} /> : null}
                {tab === "export" ? <ExportStep {...stepProps} renderer={renderer} /> : null}
              </div>
            </div>
          </div>

          {scenes.length ? (
            <div className="mx-auto mt-5 max-w-[1400px]">
              <Timeline
                props={videoProps}
                currentFrame={frame}
                onSeek={seek}
                activeScene={activeScene}
                onSplits={(id, subtitleSplits) => updateScene(id, { subtitleSplits })}
                playing={playing || voicePlaying !== null}
                onTogglePlay={() => {
                  if (voicePlaying !== null) {
                    audio.current?.pause();
                    setVoicePlaying(null);
                    if (!playing) return;
                  }
                  if (player.current) player.current.toggle();
                  else setPlayerOn(true);
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

/**
 * 「여기부터·여기까지만 쓰기」 (메이 2026-12-11): an AI clip that warps at the start or halfway is used only between the two
 * seconds. The little player jumps to the handle being dragged; past the end the video holds that frame instead of playing on.
 */
function ClipTrim({
  src,
  poster,
  clipSec,
  startSec,
  endSec,
  label,
  onChange,
}: {
  src: string;
  poster: string;
  clipSec: number;
  startSec: number;
  endSec: number;
  label: string;
  onChange: (range: { clipStartSec?: number; clipEndSec?: number }) => void;
}) {
  // 메이 12/13: 「쓰는 구간 보기」를 누르면 큰 화면이 떠서 영상을 보며 고친다. 카드엔 사진·구간만 (영상을 미리 불러오지 않아
  // 아이폰에서 장면 수만큼 영상이 한꺼번에 뜨지 않는다).
  const [open, setOpen] = useState(false);
  const end = endSec > 0 ? Math.min(endSec, clipSec) : clipSec;
  const start = Math.min(startSec, end - 0.5);
  const trimmed = startSec > 0 || endSec > 0;
  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-2.5">
      <button type="button" onClick={() => setOpen(true)} className="shrink-0" aria-label={`${label} 쓰는 구간 고르기`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- user media served by our own API */}
        <img src={poster} alt="" className="h-24 w-[54px] rounded-md bg-black object-cover" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="truncate text-xs font-semibold text-muted">{label}</span>
        <span className="tabular text-sm font-bold text-fg">{trimmed ? `${start.toFixed(1)}~${end.toFixed(1)}초만 쓰기` : `전체 (${clipSec.toFixed(1)}초)`}</span>
        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={() => setOpen(true)} className="rounded-full bg-accent px-3 py-1.5 font-bold text-white">
            ✂ 쓰는 구간 보기·고치기
          </button>
          {trimmed ? (
            <button type="button" onClick={() => onChange({ clipStartSec: 0, clipEndSec: 0 })} className="rounded-full border border-line bg-surface px-3 py-1.5 font-semibold text-muted hover:text-fg">
              전체 쓰기
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <ClipTrimSheet src={src} poster={poster} clipSec={clipSec} start={start} end={end} trimmed={trimmed} label={label} onChange={onChange} onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}

/** 쇼핑 컷 하나의 쓰는 구간: 카드 → 큰 화면에서 고치고 닫으면 저장 (편집 단계 「✂ 쓰는 구간」과 같은 서버 기능) */
function ShopCutTrim({
  projectId,
  index,
  src,
  poster,
  clipSec,
  start,
  end,
  label,
  run,
}: {
  projectId: string;
  index: number;
  src: string;
  poster: string;
  clipSec: number;
  start: number;
  end: number;
  label: string;
  run: StepProps["editor"]["run"];
}) {
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  // 되돌리기 (메이 12/28): 바꾸기 전 구간을 기억해 두고 한 번 누르면 그 구간으로 돌아감
  const [prev, setPrev] = useState<{ start: number; end: number } | null>(null);
  async function apply(r: { start: number; end: number }) {
    await run(() => api<{ project: Project }>(`/api/projects/${projectId}/shop/cut-range`, { method: "POST", json: { index, clipStart: r.start, clipEnd: r.end } }));
  }
  async function save() {
    const r = range;
    setRange(null);
    if (!r || (Math.abs(r.start - start) < 0.01 && Math.abs(r.end - end) < 0.01)) return;
    try {
      await apply(r);
      setPrev({ start, end });
      toast.success(`${label.split(" · ")[0]} 쓰는 구간을 바꿨어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  async function undo() {
    if (!prev) return;
    try {
      await apply(prev);
      setPrev(null);
      toast.success("전 구간으로 되돌렸어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-2.5">
      <button type="button" onClick={() => setRange({ start, end })} className="shrink-0" aria-label={`${label} 쓰는 구간 고르기`}>
        <video src={`${src}#t=${start}`} poster={poster || undefined} preload="metadata" muted playsInline className="h-24 w-[54px] rounded-md bg-black object-cover" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="truncate text-xs font-semibold text-muted">{label}</span>
        <span className="tabular text-sm font-bold text-fg">{`${start.toFixed(1)}~${end.toFixed(1)}초 쓰기`}</span>
        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={() => setRange({ start, end })} className="rounded-full bg-accent px-3 py-1.5 font-bold text-white">
            ✂ 쓰는 구간 보기·고치기
          </button>
          {prev ? (
            <button type="button" onClick={() => void undo()} className="rounded-full border border-line bg-surface px-3 py-1.5 font-semibold text-muted hover:text-fg">
              ↩ 되돌리기
            </button>
          ) : null}
        </div>
      </div>
      {range ? (
        <ClipTrimSheet
          src={src}
          poster={poster}
          clipSec={clipSec}
          start={range.start}
          end={range.end}
          trimmed
          noFull
          label={label}
          onChange={(r) =>
            setRange((t) => (t ? { ...t, ...(r.clipStartSec !== undefined ? { start: r.clipStartSec } : {}), ...(r.clipEndSec !== undefined ? { end: r.clipEndSec || clipSec } : {}) } : t))
          }
          onClose={() => void save()}
        />
      ) : null}
    </div>
  );
}

/** The big trim screen: the clip large, thick bars with big handles, 0.1 s − + buttons, and a play of the kept part. */
export function ClipTrimSheet({
  src,
  poster,
  clipSec,
  start,
  end,
  trimmed,
  label,
  onChange,
  onClose,
  noFull,
}: {
  src: string;
  poster: string;
  clipSec: number;
  start: number;
  end: number;
  trimmed: boolean;
  /** 쇼핑은 「전체 쓰기」 버튼 없음 (메이 12/28) — 원본 소스 영상 전체가 한 컷에 들어가면 안 됨 */
  noFull?: boolean;
  label: string;
  onChange: (range: { clipStartSec?: number; clipEndSec?: number }) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  // 되돌리기 (메이 12/28 「지금 켠 화면에서 되돌리기 버튼」): 이 화면을 열었을 때의 구간으로
  const [initial] = useState({ start, end });
  const changed = Math.abs(initial.start - start) > 0.01 || Math.abs(initial.end - end) > 0.01;
  const [now, setNow] = useState(start);
  const [playing, setPlaying] = useState(false);
  const show = (sec: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.max(0, Math.min(sec, clipSec) - 0.05);
  };
  const playKept = () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) {
      v.pause();
      return;
    }
    v.currentTime = start;
    void v.play();
  };
  const setStart = (value: number) => {
    const sec = Math.round(Math.max(0, Math.min(value, end - 0.5)) * 10) / 10;
    show(sec);
    onChange({ clipStartSec: sec <= 0.05 ? 0 : sec });
  };
  const setEnd = (value: number) => {
    const sec = Math.round(Math.min(clipSec, Math.max(value, start + 0.5)) * 10) / 10;
    show(sec);
    onChange({ clipEndSec: sec >= clipSec - 0.05 ? 0 : sec });
  };
  const slider =
    "h-10 w-full min-w-0 cursor-pointer appearance-none bg-transparent " +
    "[&::-webkit-slider-runnable-track]:h-3 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-line " +
    "[&::-webkit-slider-thumb]:-mt-[10px] [&::-webkit-slider-thumb]:size-8 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full " +
    "[&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-accent [&::-webkit-slider-thumb]:shadow-md " +
    "[&::-moz-range-track]:h-3 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-line " +
    "[&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-4 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-accent";
  const step = "flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-lg font-bold text-fg active:bg-surface-3";
  const keptLeft = (start / clipSec) * 100;
  const keptWidth = ((end - start) / clipSec) * 100;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/80 sm:items-center sm:justify-center sm:p-6" role="dialog" aria-label={`${label} 쓰는 구간`}>
      <div className="mt-auto flex max-h-[100dvh] w-full flex-col gap-3 overflow-y-auto rounded-t-2xl bg-surface p-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:mt-0 sm:max-w-md sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-bold">{label}</p>
          <button type="button" onClick={onClose} className="rounded-full bg-fg px-4 py-1.5 text-sm font-bold text-white">
            완료
          </button>
        </div>
        <video
          ref={video}
          src={src}
          poster={poster}
          muted
          playsInline
          preload="auto"
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setNow(t);
            if (!e.currentTarget.paused && t >= end - 0.05) e.currentTarget.pause();
          }}
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = start;
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          className="mx-auto max-h-[42dvh] w-auto rounded-xl bg-black"
        />
        {/* 전체 길이 중 쓰는 부분(파랑)과 지금 위치(흰 선) */}
        <div className="relative h-3 rounded-full bg-line">
          <div className="absolute inset-y-0 rounded-full bg-accent/60" style={{ left: `${keptLeft}%`, width: `${keptWidth}%` }} />
          <div className="absolute inset-y-[-3px] w-0.5 bg-fg" style={{ left: `${(Math.min(now, clipSec) / clipSec) * 100}%` }} />
        </div>
        <p className="tabular text-center text-sm font-bold">
          {trimmed ? `${start.toFixed(1)}~${end.toFixed(1)}초만 쓰기` : `전체 (${clipSec.toFixed(1)}초) 쓰기`} · 지금 {now.toFixed(1)}초
        </p>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs font-semibold text-muted">
            <span>여기부터</span>
            <span className="tabular text-base text-fg">{start.toFixed(1)}초</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="여기부터 0.1초 앞으로" onClick={() => setStart(start - 0.1)} className={step}>−</button>
            <input type="range" aria-label={`${label} 여기부터 쓰기`} min={0} max={clipSec} step={0.1} value={start} onChange={(e) => setStart(Number(e.target.value))} className={slider} />
            <button type="button" aria-label="여기부터 0.1초 뒤로" onClick={() => setStart(start + 0.1)} className={step}>+</button>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs font-semibold text-muted">
            <span>여기까지</span>
            <span className="tabular text-base text-fg">{end.toFixed(1)}초</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="여기까지 0.1초 앞으로" onClick={() => setEnd(end - 0.1)} className={step}>−</button>
            <input type="range" aria-label={`${label} 여기까지만 쓰기`} min={0} max={clipSec} step={0.1} value={end} onChange={(e) => setEnd(Number(e.target.value))} className={slider} />
            <button type="button" aria-label="여기까지 0.1초 뒤로" onClick={() => setEnd(end + 0.1)} className={step}>+</button>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={playKept} className="flex-1 rounded-full bg-accent py-2.5 text-sm font-bold text-white">
            {playing ? "■ 멈추기" : "▶ 쓰는 구간 보기"}
          </button>
          {/* 늘 보이게, 바꾼 게 없으면 흐리게 (메이 12/28 「왜 캐리어 바퀴에는 안 나와」) */}
          {
            <button
              type="button"
              disabled={!changed}
              onClick={() => {
                show(initial.start);
                onChange({ clipStartSec: initial.start <= 0.05 ? 0 : initial.start, clipEndSec: initial.end >= clipSec - 0.05 ? 0 : initial.end });
              }}
              className="rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-muted disabled:opacity-40"
            >
              ↩ 되돌리기
            </button>
          }
          {trimmed && !noFull ? (
            <button type="button" onClick={() => onChange({ clipStartSec: 0, clipEndSec: 0 })} className="rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-muted">
              전체 쓰기
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
