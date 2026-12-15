"use client";

import dynamic from "next/dynamic";
import { joinNarration, saveBlob, saveFromUrl } from "@/lib/client/save-file";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { buttonClass, cx, Spinner } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { speechSeconds } from "@/lib/script/subtitles";
import { COVER_FONTS, type CoverTemplate, type Project, type Scene } from "@/lib/types";
import { clipSecFromFile, FPS, transitionFramesFor, type VideoProps } from "@/lib/video/props";
import { BigPreview, ExpandIcon } from "./BigPreview";
import { CopyStep } from "./CopyStep";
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

const COVER_OPTIONS: { id: CoverTemplate; label: string; hint: string }[] = [
  { id: "auto", label: "자동", hint: "영상 스타일에 맞춰요" },
  { id: "bold", label: "굵은 한 방", hint: "두꺼운 테두리 글씨" },
  { id: "may", label: "메이 썸네일", hint: "색 한 줄 + 흰 한 줄" },
  { id: "magazine", label: "매거진", hint: "명조 제목" },
  // 정보 카드·가격 강조·감성 프레임·위아래 분할은 뺌 (메이 12/10 「이 종류는 그냥 빼줘」). Old projects using them fall back to 자동.
];

/** 메이 썸네일 first-line colours from her CSS; any other colour can be typed in. */
const MAY_LINE_COLORS = ["#FFFFFF", "#00F0FF", "#A5F49D", "#FFE600", "#FF8FC7", "#C77DFF"];
const COVER_FONT_LABELS: Record<(typeof COVER_FONTS)[number], string> = { konkon: "콘콘체", yache: "야체", paperlogy: "페이퍼로지", blackhan: "검은고딕(굵은 한 방)" };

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
  // 커버 사진 후보: 장면 순서대로 쓴 사진(중복 없이).
  const coverChoices = (() => {
    const seen = new Set<string>();
    return project.scenes
      .flatMap((sc) => [sc.assetId, ...sc.extraAssetIds])
      .flatMap((id) => {
        const asset = id && !seen.has(id) ? project.assets.find((a) => a.id === id) : undefined;
        if (!asset?.file) return [];
        seen.add(asset.id);
        return [asset];
      });
  })();
  const assetSrc = (id: string | null) => {
    const asset = id ? project.assets.find((a) => a.id === id) : undefined;
    return asset ? projectFileUrl(project.id, asset.file) : null;
  };
  const seconds = (f: number) => (f / FPS).toFixed(1);

  return (
    <dialog
      ref={ref}
      aria-labelledby="video-editor-title"
      onClose={() => {
        audio.current?.pause();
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
              <div className="mx-auto flex w-full max-w-[320px] items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2">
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
                            className="aspect-[9/16] overflow-hidden rounded-lg bg-surface-3 bg-cover bg-center"
                            style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
                            aria-label={`${i + 1}번 장면으로 이동`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="flex size-5 items-center justify-center rounded-full bg-fg text-[11px] font-bold text-white">{i + 1}</span>
                              <span className="tabular font-semibold text-muted">
                                {range ? `${seconds(range.from)}~${seconds(range.to)}초` : ""} · 컷 {1 + scene.extraAssetIds.length}개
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
                            {[scene.assetId, ...scene.extraAssetIds].map((aid, k) => {
                              const asset = aid ? project.assets.find((a) => a.id === aid && a.videoFile) : undefined;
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
                  <div className="grid gap-6 md:grid-cols-[240px_minmax(0,1fr)]">
                    <div className="mx-auto w-full max-w-[200px] md:max-w-none">
                      <div className="overflow-hidden rounded-2xl bg-surface-3 shadow-[var(--shadow-card)]">
                        <CoverPreview props={videoProps} />
                      </div>
                      <p className="mt-2 text-center text-[11px] text-muted">
                        {render.thumbnailFile ? "영상을 다시 만들면 커버 파일에 반영돼요." : "영상을 만들 때 이 커버가 함께 저장돼요."}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold">커버 디자인</p>
                      <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-7" role="radiogroup" aria-label="커버 디자인">
                        {COVER_OPTIONS.map((option) => {
                          const active = project.style.coverTemplate === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => editor.change("style", (s) => ({ ...s, coverTemplate: option.id }))}
                              className={cx(
                                "group rounded-xl border p-1.5 text-left transition",
                                active ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-accent/40",
                              )}
                            >
                              {/* 휴대폰은 커버 7개를 다 그리면 무거워서(아이폰 탭 꺼짐) 이름만 — 고르면 위 큰 커버가 바뀐다 */}
                              {phone ? null : (
                                <div className="pointer-events-none overflow-hidden rounded-lg bg-surface-3">
                                  <CoverPreview props={{ ...videoProps, style: { ...videoProps.style, coverTemplate: option.id } }} />
                                </div>
                              )}
                              <p className={cx("mt-1.5 truncate text-xs font-bold", active ? "text-accent" : "text-fg")}>{option.label}</p>
                              <p className="truncate text-[10px] text-muted">{option.hint}</p>
                            </button>
                          );
                        })}
                      </div>
                      {/* 메이 12/15 「썸네일은 이미지컷을 고를 수 있게」: 장면에 쓴 사진 중에서 커버 배경을 고른다. */}
                      <p className="mt-5 text-sm font-bold">커버 사진</p>
                      <p className="mt-0.5 text-xs text-muted">영상에 쓴 장면 사진 중에서 커버 배경을 골라요. 처음엔 첫 장면 사진이에요.</p>
                      <div className="mt-2 flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="커버 사진">
                        {coverChoices.map((asset, i) => {
                          const active = (project.style.coverAssetId ?? coverChoices[0]?.id) === asset.id;
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              aria-label={`커버 사진 ${i + 1}`}
                              onClick={() => editor.change("style", (s) => ({ ...s, coverAssetId: i === 0 ? null : asset.id }))}
                              className={cx(
                                "relative aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-lg border-2 transition",
                                active ? "border-accent ring-2 ring-accent/30" : "border-transparent opacity-80 hover:opacity-100",
                              )}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={projectFileUrl(project.id, asset.file)} alt="" loading="lazy" className="size-full object-cover" />
                              <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[10px] font-bold text-white">{i + 1}</span>
                            </button>
                          );
                        })}
                      </div>
                      <label className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-2 px-4 py-3">
                        <span>
                          <span className="block text-sm font-bold">영상 맨 앞(0.03초)에 커버 넣기</span>
                          <span className="block text-xs text-muted">
                            켜면 영상 첫 프레임이 이 커버가 돼요. 인스타가 자동으로 고르는 커버도 이 디자인이 돼요.
                          </span>
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={project.style.coverInVideo}
                          onClick={() => editor.change("style", (s) => ({ ...s, coverInVideo: !s.coverInVideo }))}
                          className={cx(
                            "relative h-7 w-12 shrink-0 rounded-full transition",
                            project.style.coverInVideo ? "bg-accent" : "bg-surface-3",
                          )}
                        >
                          <span
                            className={cx(
                              "absolute top-1 size-5 rounded-full bg-white shadow transition-all",
                              project.style.coverInVideo ? "left-6" : "left-1",
                            )}
                          />
                          <span className="sr-only">{project.style.coverInVideo ? "켜짐" : "꺼짐"}</span>
                        </button>
                      </label>
                      {project.style.coverTemplate === "bold" ? (
                        <div className="mt-4 rounded-xl border border-line bg-surface-2 px-4 py-3">
                          <p className="text-sm font-bold">색 줄 색</p>
                          <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label="굵은 한 방 색 줄 색">
                            {MAY_LINE_COLORS.map((color) => {
                              const current = project.style.coverBoldColor || project.style.accentColor;
                              return (
                                <button
                                  key={color}
                                  type="button"
                                  role="radio"
                                  aria-checked={current === color}
                                  aria-label={color}
                                  onClick={() => editor.change("style", (s) => ({ ...s, coverBoldColor: color }))}
                                  className={cx("size-7 rounded-full border-2 transition", current === color ? "border-fg" : "border-white shadow")}
                                  style={{ background: color }}
                                />
                              );
                            })}
                            <input
                              type="color"
                              aria-label="색 줄 색 직접 고르기"
                              value={project.style.coverBoldColor || project.style.accentColor}
                              onChange={(e) => editor.change("style", (s) => ({ ...s, coverBoldColor: e.target.value.toUpperCase() }))}
                              className="size-7 cursor-pointer rounded-full border border-line bg-transparent"
                            />
                          </div>
                          <p className="mt-2 text-[11px] text-muted">둘째 줄 색이에요. 고르지 않으면 스타일·음성의 포인트 색을 써요.</p>
                        </div>
                      ) : null}
                      {project.style.coverTemplate === "may" ? (
                        <div className="mt-4 grid gap-4 rounded-xl border border-line bg-surface-2 px-4 py-3 sm:grid-cols-2">
                          <div>
                            <p className="text-sm font-bold">썸네일 글꼴</p>
                            <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="썸네일 글꼴">
                              {COVER_FONTS.map((font) => (
                                <button
                                  key={font}
                                  type="button"
                                  role="radio"
                                  aria-checked={project.style.coverFont === font}
                                  onClick={() => editor.change("style", (s) => ({ ...s, coverFont: font }))}
                                  className={cx(
                                    "rounded-lg border px-3 py-1.5 text-xs font-semibold transition",
                                    project.style.coverFont === font ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-accent/40",
                                  )}
                                >
                                  {COVER_FONT_LABELS[font]}
                                </button>
                              ))}
                            </div>
                          </div>
                          {/* 메이 12/15 「둘째 줄 색은 첫 줄 색 아래에」: 두 색을 한 칸에 위아래로 */}
                          <div className="space-y-4">
                            <div>
                              <p className="text-sm font-bold">첫 줄 색</p>
                              <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label="썸네일 첫 줄 색">
                                {MAY_LINE_COLORS.map((color) => (
                                  <button
                                    key={color}
                                    type="button"
                                    role="radio"
                                    aria-checked={project.style.coverLineColor === color}
                                    aria-label={color}
                                    onClick={() => editor.change("style", (s) => ({ ...s, coverLineColor: color }))}
                                    className={cx(
                                      "size-7 rounded-full border-2 transition",
                                      project.style.coverLineColor === color ? "border-fg" : "border-white shadow",
                                    )}
                                    style={{ background: color }}
                                  />
                                ))}
                                <input
                                  type="color"
                                  aria-label="첫 줄 색 직접 고르기"
                                  value={project.style.coverLineColor}
                                  onChange={(e) => editor.change("style", (s) => ({ ...s, coverLineColor: e.target.value.toUpperCase() }))}
                                  className="size-7 cursor-pointer rounded-full border border-line bg-transparent"
                                />
                              </div>
                            </div>
                            <div>
                              <p className="text-sm font-bold">둘째 줄 색</p>
                              <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label="썸네일 둘째 줄 색">
                                {MAY_LINE_COLORS.map((color) => (
                                  <button
                                    key={color}
                                    type="button"
                                    role="radio"
                                    aria-checked={project.style.coverLine2Color === color}
                                    aria-label={color}
                                    onClick={() => editor.change("style", (s) => ({ ...s, coverLine2Color: color }))}
                                    className={cx(
                                      "size-7 rounded-full border-2 transition",
                                      project.style.coverLine2Color === color ? "border-fg" : "border-white shadow",
                                    )}
                                    style={{ background: color }}
                                  />
                                ))}
                                <input
                                  type="color"
                                  aria-label="둘째 줄 색 직접 고르기"
                                  value={project.style.coverLine2Color}
                                  onChange={(e) => editor.change("style", (s) => ({ ...s, coverLine2Color: e.target.value.toUpperCase() }))}
                                  className="size-7 cursor-pointer rounded-full border border-line bg-transparent"
                                />
                              </div>
                            </div>
                          </div>
                          <p className="text-[11px] text-muted sm:col-span-2">처음엔 두 줄 다 흰색이에요. 글자가 넘치면 150px에서 4px씩 줄여 최소 110px까지 맞춰요.</p>
                        </div>
                      ) : null}
                      <div className="mt-6 flex items-center justify-between gap-3">
                        <p className="text-sm font-bold">커버 문구</p>
                        <button
                          type="button"
                          onClick={() => void writeCover()}
                          disabled={coverWriting}
                          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold hover:border-faint disabled:opacity-50"
                        >
                          {coverWriting ? "쓰는 중…" : "AI로 썸네일 문구 쓰기"}
                        </button>
                      </div>
                      <p className="mt-1 text-xs text-muted">2줄, 숫자·소구점이 앞에 오면 프로필 격자에서 잘 보여요. 자막과 따로예요.</p>
                      {scenes[0] ? (
                        <textarea
                          aria-label="커버 문구"
                          value={scenes[0].caption}
                          rows={2}
                          maxLength={60}
                          onChange={(e) => updateScene(scenes[0].id, { caption: e.target.value })}
                          className="mt-3 w-full resize-none rounded-xl border border-line bg-surface-2 px-3 py-2 font-display text-lg leading-snug font-extrabold outline-none focus:border-accent"
                        />
                      ) : null}
                      {render.carouselFiles.length ? (
                        <>
                          <p className="mt-5 text-sm font-bold">캐러셀 {render.carouselFiles.length}장</p>
                          <div className="mt-2 flex gap-2 overflow-x-auto">
                            {render.carouselFiles.map((f) => (
                              // eslint-disable-next-line @next/next/no-img-element -- rendered output served by our own API
                              <img key={f} src={projectFileUrl(project.id, f, render.finishedAt)} alt="" className="h-28 rounded-lg" />
                            ))}
                          </div>
                        </>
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

/** The big trim screen: the clip large, thick bars with big handles, 0.1 s − + buttons, and a play of the kept part. */
function ClipTrimSheet({
  src,
  poster,
  clipSec,
  start,
  end,
  trimmed,
  label,
  onChange,
  onClose,
}: {
  src: string;
  poster: string;
  clipSec: number;
  start: number;
  end: number;
  trimmed: boolean;
  label: string;
  onChange: (range: { clipStartSec?: number; clipEndSec?: number }) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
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
          {trimmed ? (
            <button type="button" onClick={() => onChange({ clipStartSec: 0, clipEndSec: 0 })} className="rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-muted">
              전체 쓰기
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
