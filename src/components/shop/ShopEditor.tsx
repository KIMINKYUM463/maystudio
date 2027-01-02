"use client";

import { createPortal } from "react-dom";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/components/toast";
import {
  Badge,
  Button,
  Card,
  Field,
  SectionTitle,
  Spinner,
  cx,
  inputClass,
} from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { scanCuts } from "@/lib/client/ref-cuts";
import { ShopLookSaveCard } from "./ShopLookSave";
import { joinNarration, saveBlob } from "@/lib/client/save-file";
import { ClipTrimSheet } from "@/components/editor/VideoEditorDialog";
import { AiWorking } from "@/components/editor/AiWorking";
import { SubtitleStyleCard } from "@/components/editor/SubtitleStyleCard";
import { usePreviewJump } from "@/components/editor/usePreviewJump";
import { CoverStyleControls } from "@/components/editor/CoverStyleControls";
import { matchSourceToRef, tinyAt, tinySame } from "@/lib/client/ref-match";
import { framesAt, sceneFrames } from "@/lib/client/scene-frames";
import { originalVerdict } from "@/lib/shop/match";
import { tikhubReady, ttsReady, vmakeReady } from "@/lib/settings-view";
import {
  baseClipId,
  clipBounds,
  eraseTargets,
  MIN_SLOW_RATE,
  sceneUsable,
  scenePieces,
  textOnlyExclude,
} from "@/lib/shop/cuts";
import { findJumps, STILL_MOTION } from "@/lib/client/jump-check";
import { fillFrameFor } from "@/lib/client/letterbox";
import {
  SHOP_STEPS,
  type Shop,
  type ShopPlatform,
  type ShopSource,
  type ShopStep,
} from "@/lib/shop/types";
import type { Project } from "@/lib/types";
import {
  FPS,
  formatDuration,
  videoDurationInFrames,
  type VideoProps,
} from "@/lib/video/props";
import type { StepProps } from "@/components/editor/useProjectEditor";
import { VideoEditorDialog } from "@/components/editor/VideoEditorDialog";
import { ShopFinder } from "./ShopFinder";
import "./shop-theme.css";
import { VoicePickerDialog } from "@/components/editor/VoicePickerDialog";
import { VoiceAvatar } from "@/components/editor/VoiceAvatar";
import {
  ELEVENLABS_VOICES,
  FISHAUDIO_VOICES,
  GEMINI_VOICES,
  TYPECAST_VOICES,
} from "@/lib/types";

const PreviewPlayer = dynamic(
  () => import("@/components/editor/PreviewPlayer"),
  {
    ssr: false,
    loading: () => (
      <div className="aspect-[9/16] w-full animate-pulse rounded-[20px] bg-surface-2" />
    ),
  },
);

/** 화면 7단계 ← 키트 순서 ①~⑬ (메이 12/27) */
/** 단계를 끝냈는지 (메이 12/28 「쇼핑도 단계 끝냈는지 보고 ✓」): 그 단계에서 만든 결과가 있으면 ✓ */
function shopStepDone(
  s: ShopStep,
  project: Project,
  stepIndex: number,
): boolean {
  const shop = project.shop;
  if (!shop) return false;
  switch (s) {
    case "find":
      return Boolean(shop.ref.url || shop.ref.file);
    case "ref":
      return Boolean(shop.ref.analyzedAt);
    case "script":
      return shop.scriptPick !== null;
    case "voice":
      return (
        project.scenes.length > 0 && project.scenes.every((sc) => sc.audioFile)
      );
    case "sources":
      return shop.sources.some((x) => x.picked && x.file);
    case "edit":
      return shop.confirmed;
    case "style":
      // 스타일은 고를 게 없어도 되는 단계: 초안 확정 뒤 다음으로 넘어갔으면 끝낸 것
      return (
        shop.confirmed &&
        (stepIndex > SHOP_STEPS.indexOf("style") ||
          project.render?.status === "done")
      );
    case "finish":
      return (
        project.render?.status === "done" && Boolean(project.render.outputFile)
      );
  }
}

/** 웹사이트판: 컴퓨터 프로그램(ffmpeg)이 필요한 Vmake 글자 지우기·4K 는 아직 컴퓨터판만 */

const LABELS: Record<ShopStep, string> = {
  find: "아이템 찾기",
  ref: "레퍼 분석",
  script: "대본",
  voice: "나레이션",
  sources: "소스 고르기",
  edit: "편집",
  style: "스타일",
  finish: "완성",
};

const PLATFORM_LABEL: Record<ShopPlatform, string> = {
  tiktok: "틱톡",
  douyin: "더우인",
  xiaohongshu: "샤오홍슈",
  youtube: "유튜브",
  instagram: "인스타",
  file: "내 파일",
};
/** 검색어 하나 찾는 값(원, 2026-12 TikHub 가격 · 1달러 1,450원) */
const SEARCH_KRW: Record<ShopPlatform, number> = {
  tiktok: 2,
  youtube: 3,
  instagram: 3,
  douyin: 15,
  xiaohongshu: 15,
  file: 0,
};
/** 담은 영상 하나 받기 (상세 한 번 + 장면 나누기 제미나이) */
const PICK_KRW: Record<ShopPlatform, number> = {
  tiktok: 17,
  douyin: 17,
  youtube: 21,
  instagram: 27,
  xiaohongshu: 30,
  file: 15,
};

type Renderer = {
  start: () => Promise<void>;
  starting: boolean;
  active: boolean;
};

async function fileOf(projectId: string, rel: string): Promise<File> {
  const res = await fetch(projectFileUrl(projectId, rel));
  if (!res.ok) throw new Error("받은 영상을 열지 못했어요.");
  return new File([await res.blob()], "video.mp4", { type: "video/mp4" });
}

/** 알림 글이 가리키는 컷 번호들 ("4번 컷: …", "2·3번 컷: …") */
function noteCuts(note: string): number[] {
  const m = note.match(/^([\d·,\s]+)번\s*컷/);
  return m
    ? m[1]
        .split(/[·,\s]+/)
        .map(Number)
        .filter((n) => n > 0)
    : [];
}

export function ShopEditor(
  props: StepProps & { videoProps: VideoProps; renderer: Renderer },
) {
  const { project, editor } = props;
  const shop = project.shop!;
  const [editorOpen, setEditorOpen] = useState(false);
  const step = shop.step;
  const stepIndex = SHOP_STEPS.indexOf(step);
  const setShop = (change: Partial<Shop> | ((s: Shop) => Shop)) =>
    editor.change("shop", (prev) =>
      typeof change === "function" ? change(prev!) : { ...prev!, ...change },
    );
  // 메이 12/28 「완성은 바로 편집기가 열리게」: 완성 단계로 가면 편집기를 바로 연다
  const goTo = (next: ShopStep) => {
    setShop({ step: next });
    if (next === "finish" && shop.cuts.length) setEditorOpen(true);
  };
  const seconds = formatDuration(videoDurationInFrames(props.videoProps));
  const hasVideo = props.videoProps.scenes.some((s) => s.shots.length);

  // 메이 12/28 「썸네일이 없더라도 첫 클립 첫 화면으로」: 썸네일 화면을 안 골랐으면 1번 컷 첫 화면을 찍어 둔다(브라우저, 무료)
  const cut0 = shop.cuts[0];
  const cut0Src = cut0
    ? shop.sources.find((x) => x.id === cut0.sourceId)
    : undefined;
  const coverKey =
    cut0 && cut0Src?.file
      ? JSON.stringify([
          cut0.sourceId,
          cut0.clipStart,
          cut0.flip,
          cut0.zoom,
          cut0.panX,
          cut0.panY,
          shop.textMode === "vmake" ? cut0.erasedFile : null,
        ])
      : "";
  const needAutoCover =
    Boolean(coverKey) &&
    !project.style.coverFrameFile &&
    !project.style.coverAssetId &&
    shop.autoCoverKey !== coverKey;
  const coverTried = useRef("");
  useEffect(() => {
    if (
      !needAutoCover ||
      !cut0 ||
      !cut0Src?.file ||
      coverTried.current === coverKey
    )
      return;
    coverTried.current = coverKey;
    const erased =
      shop.textMode === "vmake" && cut0.erasedFile ? cut0.erasedFile : null;
    void (async () => {
      try {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.src = projectFileUrl(project.id, erased ?? cut0Src.file!);
        await new Promise<void>((ok, bad) => {
          v.onloadeddata = () => ok();
          v.onerror = () => bad(new Error("영상을 못 불러왔어요"));
        });
        v.currentTime = erased ? 0.05 : cut0.clipStart + 0.05;
        await new Promise<void>((ok) => (v.onseeked = () => ok()));
        const W = 1080;
        const H = 1920;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const g = canvas.getContext("2d")!;
        const z = cut0.zoom ?? 1;
        g.translate(W / 2 + (cut0.panX ?? 0) * W, H / 2 + (cut0.panY ?? 0) * H);
        g.scale(z * (cut0.flip ? -1 : 1), z);
        const k = Math.max(W / v.videoWidth, H / v.videoHeight); // object-cover
        g.drawImage(
          v,
          (-v.videoWidth * k) / 2,
          (-v.videoHeight * k) / 2,
          v.videoWidth * k,
          v.videoHeight * k,
        );
        const blob = await new Promise<Blob | null>((ok) =>
          canvas.toBlob(ok, "image/jpeg", 0.9),
        );
        if (!blob) return;
        const form = new FormData();
        form.set("file", blob, "cover.jpg");
        form.set("auto", "1");
        form.set("key", coverKey);
        await editor.run(() =>
          api<{ project: Project }>(`/api/projects/${project.id}/cover`, {
            method: "PUT",
            body: form,
          }),
        );
      } catch (error) {
        console.warn("auto cover", error);
      }
    })();
  }, [
    needAutoCover,
    coverKey,
    cut0,
    cut0Src,
    shop.textMode,
    project.id,
    editor,
  ]);

  const styleJump = usePreviewJump(project);
  // 메이 12/28 「오른쪽엔 언제 반영이 되는 거야?」: 컷을 바꾸면(장면·순서·합치기·확대) 오른쪽 미리보기가 바로 그 컷으로 넘어간다
  const cutKeys = shop.cuts.map((c) =>
    JSON.stringify([
      c.start,
      c.sourceId,
      c.clipId,
      c.clipStart,
      c.clipEnd,
      c.flip,
      c.zoom,
      c.panX,
      c.panY,
    ]),
  );
  const cutSig = cutKeys.join("|");
  const [jumpState, setJumpState] = useState<{
    sig: string;
    keys: string[];
    style?: string;
    n: number;
    jump?: { key: string; frame: number };
  }>({ sig: cutSig, keys: cutKeys, style: styleJump?.key, n: 0 });
  if (jumpState.sig !== cutSig) {
    const k = cutKeys.findIndex((x, i) => x !== jumpState.keys[i]);
    const at = k >= 0 ? shop.cuts[k] : undefined;
    const n = jumpState.n + 1;
    setJumpState({
      ...jumpState,
      sig: cutSig,
      keys: cutKeys,
      n,
      jump:
        at && jumpState.keys.length
          ? { key: `cut${n}`, frame: Math.round(at.start * FPS) + 2 }
          : jumpState.jump,
    });
  } else if (styleJump && styleJump.key !== jumpState.style) {
    setJumpState({ ...jumpState, style: styleJump.key, jump: styleJump });
  }
  const previewJump = jumpState.jump;

  const body: Record<ShopStep, ReactNode> = {
    // 메이 12/29: 파인더에서 뜬 영상을 고르면 그 링크를 레퍼로 넣고 다음 단계(레퍼 분석)로
    find: (
      <ShopFinder
        onPick={(url) => {
          setShop((s) => ({ ...s, ref: { ...s.ref, url }, step: "ref" }));
          window.scrollTo({ top: 0, behavior: "smooth" });
          toast.success('레퍼 링크를 넣었어요. "받아서 분석"을 눌러 주세요.');
        }}
      />
    ),
    ref: <RefStep {...props} setShop={setShop} />,
    script: <ScriptStepShop {...props} setShop={setShop} />,
    voice: <VoiceStepShop {...props} />,
    sources: <SourcesStep {...props} setShop={setShop} />,
    edit: <EditStepShop {...props} setShop={setShop} />,
    style: <StyleStepShop {...props} setShop={setShop} />,
    finish: (
      <FinishStep
        {...props}
        setShop={setShop}
        openEditor={() => setEditorOpen(true)}
      />
    ),
  };

  return (
    <div className="shop-theme">
      <div className="mx-auto max-w-7xl px-5 py-6">
        <VideoEditorDialog
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          videoProps={props.videoProps}
          renderer={props.renderer}
          project={project}
          editor={editor}
          settings={props.settings}
        />
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/"
            className="text-sm font-semibold text-muted hover:text-fg"
          >
            ← 대시보드
          </Link>
          <span className="text-xs text-faint">
            {editor.saveState === "saving"
              ? "저장 중…"
              : editor.saveState === "saved"
                ? "저장됨"
                : ""}
          </span>
        </div>
        <h1 className="mt-2 font-display text-2xl font-extrabold tracking-[-0.02em]">
          <span className="mr-2 rounded-lg bg-accent/10 px-2 py-0.5 text-sm font-bold text-accent align-middle">
            쇼핑숏폼
          </span>
          {project.title}
        </h1>
        {/* 여행과 같은 단계 막대 (메이 12/28 「쇼핑도 이렇게 넣어줘야지」) */}
        <nav
          aria-label="만드는 단계"
          className="mt-5 overflow-x-auto rounded-2xl border border-line bg-surface px-2 pt-4 pb-3 shadow-[var(--shadow-card)]"
        >
          <ol
            className="relative grid min-w-[560px]"
            style={{
              gridTemplateColumns: `repeat(${SHOP_STEPS.length}, minmax(0, 1fr))`,
            }}
          >
            <span
              aria-hidden
              className="absolute top-[18px] h-0.5 bg-line"
              style={{
                left: `${50 / SHOP_STEPS.length}%`,
                right: `${50 / SHOP_STEPS.length}%`,
              }}
            />
            <span
              aria-hidden
              className="absolute top-[18px] h-0.5 bg-accent transition-[width] duration-500"
              style={{
                left: `${50 / SHOP_STEPS.length}%`,
                width: `${(stepIndex / (SHOP_STEPS.length - 1)) * (100 - 100 / SHOP_STEPS.length)}%`,
              }}
            />
            {SHOP_STEPS.map((s, i) => {
              const active = s === step;
              const done = !active && shopStepDone(s, project, stepIndex);
              return (
                <li key={s} className="relative">
                  <button
                    type="button"
                    onClick={() => goTo(s)}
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
                      {done ? (
                        <svg
                          viewBox="0 0 20 20"
                          fill="none"
                          className="size-4"
                          aria-hidden
                        >
                          <path
                            d="M5 10.5l3.2 3.2L15 7"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : (
                        i + 1
                      )}
                    </span>
                    <span
                      className={cx(
                        "text-center text-xs font-semibold sm:text-sm",
                        active ? "text-fg" : "text-muted group-hover:text-fg",
                      )}
                    >
                      {LABELS[s]}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* 메이 12/29 「1단계에서는 미리보기 없애줘」: 아이템 찾기는 파인더를 넓게, 오른쪽 미리보기 없음 */}
        <div
          className={cx(
            "mt-5 grid gap-6",
            step !== "find" && "lg:grid-cols-[minmax(0,1fr)_320px]",
          )}
        >
          <div className="min-w-0">
            {body[step]}
            <div className="mt-6 flex justify-between">
              <Button
                variant="ghost"
                disabled={stepIndex === 0}
                onClick={() => goTo(SHOP_STEPS[stepIndex - 1])}
              >
                ← 이전
              </Button>
              {stepIndex < SHOP_STEPS.length - 1 ? (
                <Button
                  variant="primary"
                  onClick={() => goTo(SHOP_STEPS[stepIndex + 1])}
                >
                  다음: {LABELS[SHOP_STEPS[stepIndex + 1]]} →
                </Button>
              ) : null}
            </div>
          </div>
          {step === "find" ? null : (
            <aside className="lg:sticky lg:top-20 lg:self-start">
              <div className="mb-2 flex items-baseline justify-between px-1 text-sm font-bold">
                미리보기{" "}
                <span className="tabular text-xs font-semibold text-muted">
                  {hasVideo ? seconds : ""}
                </span>
              </div>
              <div className="overflow-hidden rounded-[22px] border border-line bg-black">
                {hasVideo && !editorOpen ? (
                  <PreviewPlayer
                    props={props.videoProps}
                    seekBar
                    jump={previewJump}
                  />
                ) : shop.ref.file ? (
                  <video
                    src={projectFileUrl(project.id, shop.ref.file)}
                    controls
                    playsInline
                    className="aspect-[9/16] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[9/16] items-center justify-center p-6 text-center text-sm text-white/60">
                    레퍼 영상을 받으면 여기서 보여요.
                  </div>
                )}
              </div>
              <p className="mt-2 px-1 text-xs text-faint">
                {hasVideo
                  ? "편집한 영상이에요."
                  : shop.ref.file
                    ? "지금은 레퍼 영상이에요. 편집하면 바뀌어요."
                    : ""}
              </p>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

type ShopStepProps = StepProps & {
  setShop: (change: Partial<Shop> | ((s: Shop) => Shop)) => void;
};

/* ---------------- 1. 레퍼 분석 ---------------- */
function RefStep({ project, editor, settings, setShop }: ShopStepProps) {
  const shop = project.shop!;
  const [url, setUrl] = useState(shop.ref.url);
  const [busy, setBusy] = useState<"" | "fetch" | "scan" | "analyze">("");
  const ref = shop.ref;
  // 예전에 링크 칸에 바로 넣은 일반 쿠팡 주소도 상품 주소로 읽음
  const rawAffiliate = isAffiliate(project.product.affiliateUrl)
    ? ""
    : project.product.affiliateUrl;
  const coupangSource = project.product.sourceUrl || rawAffiliate;

  async function analyze(p: Project) {
    const rel = p.shop!.ref.file!;
    setBusy("scan");
    const scan = await scanCuts(await fileOf(p.id, rel));
    setBusy("analyze");
    await editor.run(() =>
      api<{ project: Project }>(`/api/projects/${p.id}/shop/analyze`, {
        method: "POST",
        json: { cuts: scan.cuts, duration: scan.duration },
      }),
    );
  }

  async function start(file?: File) {
    try {
      setBusy("fetch");
      let p: Project;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        p = (
          await editor.run(() =>
            api<{ project: Project }>(`/api/projects/${project.id}/shop/ref`, {
              method: "POST",
              body: form,
            }),
          )
        ).project;
      } else {
        if (!tikhubReady(settings))
          throw new Error(
            "링크로 받으려면 설정에서 TikHub 키를 넣어 주세요. 영상 파일을 올려도 돼요.",
          );
        p = (
          await editor.run(() =>
            api<{ project: Project }>(`/api/projects/${project.id}/shop/ref`, {
              method: "POST",
              json: { url },
            }),
          )
        ).project;
      }
      await analyze(p);
      toast.success("레퍼를 뜯어봤어요. 정보 카드를 확인해 주세요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title="레퍼런스 링크"
          description="이 영상을 뜯어봐서 대본·장면의 뼈대로 써요. 문장은 새로 써요."
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="인스타·틱톡·유튜브 쇼츠 링크"
          />
          <Button
            variant="primary"
            loading={busy !== ""}
            disabled={!url.trim()}
            onClick={() => void start()}
          >
            받아서 분석
          </Button>
        </div>
        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-accent">
          <input
            type="file"
            accept="video/mp4,video/*"
            className="hidden"
            onChange={(e) =>
              e.target.files?.[0] && void start(e.target.files[0])
            }
          />
          또는 영상 파일 올리기
        </label>
        {/* 쿠팡 상품 링크는 레퍼와 같이 받아 둔다 (메이 12/28) — 상품 주소로만 저장, 수익링크는 업로드 문구에서 버튼으로 */}
        <Field
          label="쿠팡 상품 링크"
          hint={
            '업로드 문구 단계에서 "쿠팡 수익링크 만들기"를 누르면 내 파트너스 링크로 바뀌어요.'
          }
          className="mt-4"
        >
          <input
            className={inputClass}
            value={coupangSource}
            onChange={(e) =>
              editor.change("product", (p) => ({
                ...p,
                sourceUrl: e.target.value.trim(),
                affiliateUrl: isAffiliate(p.affiliateUrl) ? p.affiliateUrl : "",
              }))
            }
            placeholder="https://www.coupang.com/vp/products/…"
          />
        </Field>
        {busy === "fetch" || busy === "scan" ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted">
            <Spinner /> {busy === "fetch" ? "영상 받는 중…" : "컷 재는 중…"}
          </p>
        ) : busy ? (
          <AiWorking
            title="AI가 레퍼 영상을 뜯어보는 중"
            expectSec={30}
            steps={[
              "영상 장면 나누기",
              "자막·말 받아쓰기",
              "훅·소구점 찾기",
              "컷 순서 정리하기",
            ]}
            tips={[
              "0~1.5초에 무엇으로 붙잡았는지가 제일 중요해요.",
              "분석이 끝나면 레퍼 대본과 소구점이 아래에 나와요.",
            ]}
          />
        ) : null}
        {ref.file && !ref.analyzedAt && !busy ? (
          <Button
            className="mt-3"
            onClick={() =>
              void analyze(project)
                .catch((e) => toast.error(errorMessage(e)))
                .finally(() => setBusy(""))
            }
          >
            받은 영상 다시 분석
          </Button>
        ) : null}
      </Card>

      {ref.analyzedAt ? (
        <>
          <Card>
            <SectionTitle
              title="정보 카드"
              description="대본은 이것만 보고 써요. 틀린 곳은 고쳐 주세요."
            />
            <InfoCard shop={shop} setShop={setShop} />
            {/* 제품 정보 단계에 있던 칸 (메이 12/28 단계 합침) */}
            <div className="mt-3 grid gap-3">
              <Field
                label="오늘 가격"
                hint={
                  shop.ref.info.price
                    ? `레퍼 가격: ${shop.ref.info.price} (그날 값이라 그대로 안 써요)`
                    : undefined
                }
              >
                <input
                  className={inputClass}
                  value={shop.priceToday}
                  onChange={(e) => setShop({ priceToday: e.target.value })}
                  placeholder="예: 1만 9천원대 (모르면 비워 두면 가격을 안 써요)"
                />
              </Field>
              <Field label="확인한 사실 (크기·구성·재질·리뷰 수 등, 선택)">
                <textarea
                  className={cx(inputClass, "min-h-24")}
                  value={shop.productFacts}
                  onChange={(e) => setShop({ productFacts: e.target.value })}
                />
              </Field>
            </div>
          </Card>
          <Card>
            <SectionTitle title="나레이션 받아쓰기" />
            <p className="whitespace-pre-wrap text-sm leading-relaxed">
              {ref.transcript || "(말 없음)"}
            </p>
          </Card>
          <Card>
            <SectionTitle
              title={`컷 ${ref.shots.length}개`}
              description="레퍼가 어떤 장면을 어떤 말과 붙였는지"
            />
            {/* 컷마다 영상 + 대사 + 장면, 한 줄에 3~4칸 (메이 12/28) — 받은 레퍼 영상을 그 구간만 보여 줘서 돈 안 듦 */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {ref.shots.map((s, i) => (
                <RefShotCard
                  key={i}
                  shot={s}
                  src={ref.file ? projectFileUrl(project.id, ref.file) : null}
                />
              ))}
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}

/** 레퍼 컷 한 칸: 그 구간 첫 화면 → 마우스 올리거나 누르면 그 구간만 반복 재생 */
/** 쿠팡 파트너스 수익링크인지 (link.coupang.com) */
function isAffiliate(url: string): boolean {
  return /link\.coupang\.com/.test(url);
}

function RefShotCard({
  shot,
  src,
}: {
  shot: Shop["ref"]["shots"][number];
  src: string | null;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [from, to] = shot.t.split(/[–~-]/).map((x) => Number.parseFloat(x));
  const start = Number.isFinite(from) ? from : 0;
  const end = Number.isFinite(to) && to > start ? to : start + 1.5;
  const play = () => {
    const v = ref.current;
    if (!v) return;
    if (v.currentTime < start || v.currentTime >= end) v.currentTime = start;
    void v.play().catch(() => {});
  };
  const stop = () => {
    const v = ref.current;
    if (!v) return;
    v.pause();
    v.currentTime = start;
  };
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {src ? (
        <video
          ref={ref}
          src={`${src}#t=${start}`}
          preload="metadata"
          muted
          playsInline
          className="aspect-[9/16] w-full cursor-pointer bg-black object-cover"
          onMouseEnter={play}
          onMouseLeave={stop}
          onClick={() => (ref.current?.paused ? play() : stop())}
          onTimeUpdate={(e) => {
            if (e.currentTarget.currentTime >= end)
              e.currentTarget.currentTime = start;
          }}
        />
      ) : null}
      <div className="flex flex-col gap-1 p-2">
        <div className="flex items-center gap-1.5">
          {shot.role ? <Badge>{shot.role}</Badge> : null}
          <span className="tabular text-[11px] text-faint">{shot.t}초</span>
        </div>
        {shot.line ? (
          <p className="text-sm font-semibold leading-snug">{shot.line}</p>
        ) : null}
        {shot.scene ? (
          <p className="text-xs leading-snug text-muted">{shot.scene}</p>
        ) : null}
      </div>
    </div>
  );
}

function InfoCard({
  shop,
  setShop,
}: {
  shop: Shop;
  setShop: ShopStepProps["setShop"];
}) {
  const info = shop.ref.info;
  const set = (key: keyof typeof info, value: string) =>
    setShop((s) => ({
      ...s,
      ref: {
        ...s.ref,
        info: {
          ...s.ref.info,
          [key]:
            key === "merits" || key === "facts"
              ? value
                  .split("\n")
                  .map((x) => x.trim())
                  .filter(Boolean)
              : value,
        },
      },
    }));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="제품">
        <input
          className={inputClass}
          value={info.product}
          onChange={(e) => set("product", e.target.value)}
        />
      </Field>
      <Field label="분류">
        <input
          className={inputClass}
          value={info.category}
          onChange={(e) => set("category", e.target.value)}
        />
      </Field>
      <Field label="핵심 소구점 (5안 모두에)">
        <input
          className={inputClass}
          value={info.hero}
          onChange={(e) => set("hero", e.target.value)}
        />
      </Field>
      <Field label="차별점 (3안 이상에)">
        <input
          className={inputClass}
          value={info.diff}
          onChange={(e) => set("diff", e.target.value)}
        />
      </Field>
      <Field label="장점 (줄마다 하나)">
        <textarea
          className={cx(inputClass, "min-h-24")}
          value={info.merits.join("\n")}
          onChange={(e) => set("merits", e.target.value)}
        />
      </Field>
      <Field label="레퍼 가격">
        <input
          className={inputClass}
          value={info.price}
          onChange={(e) => set("price", e.target.value)}
        />
      </Field>
    </div>
  );
}

/* ---------------- 3. 대본 ---------------- */
function ScriptStepShop({ project, editor, setShop }: ShopStepProps) {
  const shop = project.shop!;
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});

  async function write() {
    setBusy(true);
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/scripts`, {
          method: "POST",
          json: {},
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function pick(index: number) {
    setPicking(index);
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/pick-script`,
          {
            method: "POST",
            json: { index, text: edits[index] ?? shop.scripts[index].text },
          },
        ),
      );
      toast.success("대본을 정했어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPicking(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title="대본 5안"
          description="레퍼 아이템에 맞는 유형 5개를 골라 한 안씩 써요."
          action={
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void write()}
              disabled={!shop.ref.analyzedAt}
            >
              {shop.scripts.length ? "다시 쓰기" : "5안 쓰기"}
            </Button>
          }
        />
        <SpeakerPicker
          value={shop.speaker}
          onChange={(speaker) => setShop({ speaker })}
        />
        {!shop.ref.analyzedAt ? (
          <p className="mt-3 text-sm text-muted">
            먼저 1단계에서 레퍼를 분석해 주세요.
          </p>
        ) : null}
        {busy ? (
          <AiWorking
            title="AI가 대본 5안을 쓰는 중"
            expectSec={60}
            steps={[
              "레퍼 대본·소구점 다시 읽기",
              "아이템에 맞는 유형 고르기",
              "유형에 맞는 말투·훅 방식 맞추기",
              "1안~5안 쓰기",
              "글자 수·겹치는 말 확인하기",
            ]}
            tips={[
              "5안은 유형이 서로 달라서 첫 문장 모양이 달라요.",
              '마음에 드는 안을 골라 직접 고친 뒤 "이 대본으로"를 누르면 돼요.',
              "핵심 소구점은 5안 모두에 들어가요.",
              "다 쓰면 안마다 글자 수가 같이 나와요.",
            ]}
          />
        ) : null}
      </Card>
      {shop.scripts.map((d, i) => {
        const text = edits[i] ?? d.text;
        const chars = text.replace(/[\s.,!?~"'“”·…]/g, "").length;
        return (
          <Card
            key={i}
            className={cx(shop.scriptPick === i && "ring-2 ring-accent")}
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-bold">{i + 1}안</span>
              {d.formula ? (
                <Badge tone="neutral">{formulaLabel(d.formula)}</Badge>
              ) : null}
              <span className="tabular text-xs text-muted">
                {chars}자{d.estSec ? ` · 약 ${d.estSec}초` : ""}
              </span>
            </div>
            <textarea
              className={cx(inputClass, "min-h-28 leading-relaxed")}
              value={text}
              onChange={(e) => setEdits({ ...edits, [i]: e.target.value })}
            />
            <div className="mt-2 flex justify-end">
              <Button
                variant={shop.scriptPick === i ? "secondary" : "primary"}
                loading={picking === i}
                onClick={() => void pick(i)}
              >
                {shop.scriptPick === i
                  ? "이 대본으로 다시 정하기"
                  : "이걸로 할게요"}
              </Button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

/* ---------------- 4. 나레이션 ---------------- */
function VoiceStepShop({ project, editor, settings }: StepProps) {
  const [busy, setBusy] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voice = project.voice;
  const ready = voice.provider !== "none" && ttsReady(settings, voice.provider);
  async function make() {
    setBusy(true);
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/voice`, {
          method: "POST",
        }),
      );
      toast.success("나레이션을 만들었어요. 들어 보고 이상하면 다시 만들어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  const total = project.scenes.reduce(
    (s, x) => s + (x.audioDurationSec ?? 0),
    0,
  );
  const [saving, setSaving] = useState(false);
  /** 나레이션 전체 듣기 (메이 12/28): 장면 나레이션을 한 파일로 이어 붙여 처음부터 끝까지 재생 */
  const [full, setFull] = useState<{ key: string; url: string } | null>(null);
  const [joining, setJoining] = useState(false);
  const fullAudio = useRef<HTMLAudioElement>(null);
  // 나레이션을 다시 만들면 예전에 이어 붙인 소리는 안 쓴다
  const audioKey = project.scenes.map((x) => x.audioFile ?? "").join("|");
  const fullUrl = full?.key === audioKey ? full.url : "";
  async function playAll() {
    if (fullUrl) {
      void fullAudio.current?.play();
      return;
    }
    setJoining(true);
    try {
      const urls = project.scenes
        .filter((x) => x.audioFile)
        .map((x) => projectFileUrl(project.id, x.audioFile!));
      const url = URL.createObjectURL(await joinNarration(urls));
      setFull((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { key: audioKey, url };
      });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setJoining(false);
    }
  }
  /** 나레이션 설정 저장 (메이 12/28): 새 쇼핑숏폼이 이 목소리·속도로 시작 */
  const [savingVoice, setSavingVoice] = useState(false);
  async function saveVoice() {
    setSavingVoice(true);
    try {
      await api("/api/settings", {
        method: "PUT",
        json: {
          shopVoice: {
            provider: voice.provider,
            voiceId: voice.voiceId,
            speed: voice.speed,
          },
        },
      });
      toast.success("저장했어요. 새 쇼핑숏폼은 이 목소리·속도로 시작해요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingVoice(false);
    }
  }
  /** 나레이션 전체를 한 파일로 내려받기 (메이 12/28) — 편집기 「나레이션 내려받기」와 같은 방식 */
  async function download() {
    setSaving(true);
    try {
      const urls = project.scenes
        .filter((s) => s.audioFile)
        .map((s) => projectFileUrl(project.id, s.audioFile!));
      await saveBlob(
        await joinNarration(urls),
        `${project.title || "쇼핑숏폼"}_나레이션.wav`,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card>
      <SectionTitle
        title="나레이션"
        description="대본 전체를 한 번에 읽혀서 자연스럽게 이어지게 해요. 이상한 곳이 있으면 다시 만들어요."
        action={
          <div className="flex flex-wrap gap-2">
            {project.scenes.some((s) => s.audioFile) ? (
              <>
                <Button loading={joining} onClick={() => void playAll()}>
                  ▶ 전체 듣기
                </Button>
                <Button loading={saving} onClick={() => void download()}>
                  나레이션 받기
                </Button>
              </>
            ) : null}
            <Button
              variant="primary"
              loading={busy}
              disabled={!ready || !project.scenes.length}
              onClick={() => void make()}
            >
              {project.scenes.some((s) => s.audioFile)
                ? "다시 만들기"
                : "나레이션 만들기"}
            </Button>
          </div>
        }
      />
      {/* 여행 나레이션과 같은 목소리 카드 (메이 12/27) */}
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface-2 p-4">
        <VoiceAvatar
          seed={voice.voiceId || voice.provider}
          gender={voiceInfo(voice).gender}
          size={64}
        />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold">{voiceInfo(voice).name}</p>
          <p className="text-xs text-muted">{voiceInfo(voice).tone}</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setVoiceOpen(true)}>
          목소리 고르기
        </Button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {voice.provider === "elevenlabs" || voice.provider === "fishaudio" ? (
          <Field
            label={
              voice.provider === "fishaudio" ? "목소리 ID" : "Voice ID (선택)"
            }
          >
            <input
              className={inputClass}
              maxLength={60}
              value={voice.voiceId}
              onChange={(e) =>
                editor.change("voice", {
                  ...voice,
                  voiceId: e.target.value.trim(),
                })
              }
            />
          </Field>
        ) : null}
        <Field label={`말하기 속도 ${voice.speed.toFixed(2)}x`}>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.05}
            value={voice.speed}
            onChange={(e) =>
              editor.change("voice", {
                ...voice,
                speed: Number(e.target.value),
              })
            }
            className="w-full"
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2">
        <Button
          size="sm"
          loading={savingVoice}
          disabled={voice.provider === "none"}
          onClick={() => void saveVoice()}
        >
          설정 저장
        </Button>
        <span className="text-xs text-muted">
          새 쇼핑숏폼이 이 목소리·속도로 시작해요.
        </span>
      </div>
      <VoicePickerDialog
        open={voiceOpen}
        voice={voice}
        settings={settings}
        onClose={() => setVoiceOpen(false)}
        onPick={(patch) => editor.change("voice", { ...voice, ...patch })}
      />
      {!ready ? (
        <p className="mt-3 text-sm text-danger">
          설정에서 이 목소리의 API 키를 넣어 주세요.
        </p>
      ) : null}
      {!project.scenes.length ? (
        <p className="mt-3 text-sm text-muted">
          먼저 2단계에서 대본을 정해 주세요.
        </p>
      ) : null}
      {fullUrl ? (
        <div className="mt-4 rounded-xl border border-accent/40 bg-accent/5 p-3">
          <p className="mb-1.5 text-xs font-bold text-accent">나레이션 전체</p>
          <audio
            ref={fullAudio}
            src={fullUrl}
            controls
            autoPlay
            className="h-9 w-full"
          />
        </div>
      ) : null}
      <ol className="mt-4 flex flex-col gap-2">
        {project.scenes.map((s, i) => (
          <li key={s.id} className="rounded-xl border border-line p-3">
            <p className="text-sm">
              <span className="mr-2 font-bold text-muted">{i + 1}</span>
              {s.narration}
            </p>
            {s.audioFile ? (
              <audio
                src={projectFileUrl(project.id, s.audioFile)}
                controls
                className="mt-2 h-8 w-full"
              />
            ) : null}
          </li>
        ))}
      </ol>
      {total ? (
        <p className="mt-3 text-xs text-muted tabular">
          전체 {total.toFixed(1)}초
        </p>
      ) : null}
    </Card>
  );
}

/* ---------------- 5. 소스 고르기 ---------------- */
type Chip = { platform: ShopPlatform; query: string };

function SourcesStep({ project, editor, settings, setShop }: ShopStepProps) {
  const shop = project.shop!;
  const [ownChips, setOwnChips] = useState<Chip[]>([]);
  const chips = useMemo<Chip[]>(() => {
    const k = shop.ref.keywords;
    const base: Chip[] = [
      ...k.en.slice(0, 3).flatMap((q) => [
        { platform: "tiktok" as const, query: q },
        { platform: "youtube" as const, query: q },
      ]),
      // 메이 12/28 「검색어 개선」: 이름 후보가 여러 개라 더우인은 6개 다, 샤오홍슈는 앞 2개만
      ...k.zh
        .slice(0, 6)
        .map((q) => ({ platform: "douyin" as const, query: q })),
      ...k.zh
        .slice(0, 2)
        .map((q) => ({ platform: "xiaohongshu" as const, query: q })),
      // 메이 12/28 「인스타 검색을 빼주라」: 인스타 검색어 단추 없음 (인스타 링크는 "링크로 넣기"로는 그대로 돼요)
    ];
    // 메이 12/29 「검색어 넣기로 넣으면 내가 넣은 검색어를 찾을 수 없어」: 직접 넣은 것·써 본 것도 단추로 보여 준다
    const seen = new Set(base.map((c) => `${c.platform}|${c.query}`));
    const extra: Chip[] = [];
    for (const c of [
      ...ownChips,
      ...(shop.searches ?? []).map((x) => ({
        platform: x.platform,
        query: x.query,
      })),
    ]) {
      const key = `${c.platform}|${c.query}`;
      if (
        !c.query ||
        seen.has(key) ||
        !["tiktok", "youtube", "douyin", "xiaohongshu"].includes(c.platform)
      )
        continue;
      seen.add(key);
      extra.push(c);
    }
    return [...base, ...extra];
  }, [shop.ref.keywords, shop.searches, ownChips]);
  // 추천 검색어 (메이 12/28 「추천 검색어도 파란색으로 체크」 → 「틱톡은 하지 말고 지금은 더우인에서」):
  // 더우인 검색어 앞 2개를 처음부터 골라 둔다. 같은 상품 원본이 제일 많은 곳.
  const recommended = useMemo(
    () =>
      shop.ref.keywords.zh
        .slice(0, 2)
        .filter(Boolean)
        .map((q) => `douyin|${q}`),
    [shop.ref.keywords],
  );
  // 직접 고르기 전까지는 늘 추천대로 (추천이 바뀌면 같이 바뀐다)
  const [picks, setPicks] = useState<string[] | null>(null);
  const chosen = picks ?? recommended;
  const setChosen = (v: string[]) => setPicks(v);
  // 메이 12/28: 중국어 검색어에 한국어 뜻이 없으면 한 번 받아 둔다(약 1원).
  const needKo = [
    ...shop.ref.keywords.zh,
    ...(shop.problemKeywords ?? []),
  ].some((q) => q && !shop.zhKo?.[q]);
  const askedKo = useRef("");
  useEffect(() => {
    const key = [...shop.ref.keywords.zh, ...(shop.problemKeywords ?? [])].join(
      "|",
    );
    if (!needKo || askedKo.current === key || !settings?.geminiKey) return;
    askedKo.current = key;
    void editor
      .run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/translate-keywords`,
          { method: "POST", json: {} },
        ),
      )
      .catch(() => undefined);
  }, [
    needKo,
    shop.ref.keywords.zh,
    shop.problemKeywords,
    settings?.geminiKey,
    editor,
    project.id,
  ]);
  // 메이 12/28 「컬러 넣은 검색어도 넣어 줘」: 더우인 검색어에 색 낱말이 하나도 없으면 레퍼 첫 화면을 보고 색 검색어 2개를 한 번 받아 둔다(약 1원).
  const needColor =
    Boolean(shop.ref.coverFile) &&
    shop.ref.keywords.zh.length > 0 &&
    !shop.ref.keywords.zh.some((q) =>
      /[白黑红黄蓝绿灰粉紫棕橙米]色|奶白|米白/.test(q),
    );
  const askedColor = useRef(false);
  useEffect(() => {
    if (!needColor || askedColor.current || !settings?.geminiKey) return;
    askedColor.current = true;
    void editor
      .run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/color-keywords`,
          { method: "POST", json: {} },
        ),
      )
      .catch(() => undefined);
  }, [needColor, settings?.geminiKey, editor, project.id]);
  // 메이 12/28 「검색어 개선」: 제품을 흔히 부르는 이름·원래 디자인 이름으로 검색어를 한 번 받아 둔다(약 1원).
  // 색 검색어를 먼저 받은 뒤에 (둘이 동시에 검색어 맨 앞을 바꾸지 않게)
  const askedName = useRef(false);
  useEffect(() => {
    if (
      !shop.ref.coverFile ||
      shop.nameKeywordsAt ||
      needColor ||
      askedName.current ||
      !settings?.geminiKey
    )
      return;
    askedName.current = true;
    void editor
      .run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/name-keywords`,
          { method: "POST", json: {} },
        ),
      )
      .then(
        () => setPicks(null),
        () => undefined,
      );
  }, [
    shop.ref.coverFile,
    shop.nameKeywordsAt,
    needColor,
    settings?.geminiKey,
    editor,
    project.id,
  ]);
  async function remakeNames() {
    setBusy("names");
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/name-keywords`,
          { method: "POST", json: {} },
        ),
      );
      setPicks(null);
      setOrigNote(null);
      toast.success(
        "제품 이름으로 검색어를 새로 만들었어요. 맨 앞 추천 검색어로 찾아 보세요.",
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  // 메이 12/28 「검색 결과 싹 비우고 싶어」: 받지 않은 결과만 지운다(담은 것·받은 것·내 파일은 남김). 실수 막으려고 한 번 더 누르게
  const [askClear, setAskClear] = useState(false);
  const clearable = shop.sources.filter(
    (s) => !s.picked && s.status === "found" && s.platform !== "file",
  ).length;
  async function clearFound() {
    setAskClear(false);
    setBusy("clear");
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/clear-found`,
          { method: "POST", json: {} },
        ),
      );
      setOrigNote(null);
      toast.success("검색 결과를 비웠어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  const [own, setOwn] = useState("");
  const [ownPf, setOwnPf] = useState<ShopPlatform | "auto">("auto");
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState<ShopPlatform | "all">("all");
  const [link, setLink] = useState("");
  const [progress, setProgress] = useState("");
  const keyOf = (c: Chip) => `${c.platform}|${c.query}`;
  const cost = chosen.reduce(
    (s, k) => s + SEARCH_KRW[k.split("|")[0] as ShopPlatform],
    0,
  );

  async function search(given?: { platform: ShopPlatform; query: string }[]) {
    const queries =
      given ??
      chosen.map((k) => ({
        platform: k.split("|")[0] as ShopPlatform,
        query: k.split("|").slice(1).join("|"),
      }));
    setBusy("search");
    setOrigNote(null);
    const before = new Set(shop.sources.map((s) => s.id));
    try {
      const r = await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/search`, {
          method: "POST",
          json: { queries },
        }),
      );
      if (!given) setChosen([]);
      // 메이 12/28 「검색어에 하나도 안 나오면 어떡해」: 새로 나온 영상이 없으면 그 자리에 다음 할 일을 남긴다
      const fresh = (r?.project.shop?.sources ?? []).filter(
        (s) => !before.has(s.id),
      );
      const added = fresh.length;
      // 메이 12/28 「여전히 안 나오고」: 찾자마자 썸네일로 같은 제품인지 본다(약 2원) → 이 검색어가 맞는지 바로 알 수 있게
      if (added && shop.ref.coverFile && settings?.geminiKey) {
        setProgress("찾은 영상 썸네일을 레퍼와 비교하는 중…");
        const checked = await editor
          .run(() =>
            api<{ project: Project }>(
              `/api/projects/${project.id}/shop/screen-covers`,
              {
                method: "POST",
                json: { sourceIds: fresh.map((s) => s.id).slice(0, 20) },
              },
            ),
          )
          .catch(() => null);
        setProgress("");
        const now = (checked?.project.shop?.sources ?? []).filter(
          (s) => !before.has(s.id),
        );
        const same = now.filter((s) => s.coverSame === true).length;
        if (now.some((s) => s.coverSame !== undefined))
          setOrigNote(
            same
              ? {
                  tone: "found",
                  text: `새로 찾은 ${added}개 중 ${same}개가 썸네일로 보니 레퍼와 같은 제품 같아요. 아래 "레퍼 원본 찾기"로 받아서 대조해 보세요.`,
                }
              : {
                  tone: "none",
                  text: `새로 찾은 ${added}개는 썸네일로 보니 모두 레퍼와 다른 제품이에요. 이 검색어로는 원본이 안 나와요.`,
                },
          );
      }
      // 검색이 실패한 건 서버가 searches에만 적어 둬서 화면에 안 보였다 → 그 이유를 같이 보여 준다
      const failed = (r?.project.shop?.searches ?? [])
        .slice(-queries.length)
        .filter((x) => x.error);
      if (failed.length)
        toast.error(
          failed
            .map(
              (x) => `${PLATFORM_LABEL[x.platform]} "${x.query}": ${x.error}`,
            )
            .join("\n"),
        );
      if (!added)
        setOrigNote({
          tone: "none",
          text:
            failed.length === queries.length
              ? `검색이 안 됐어요 — ${failed[0].error}`
              : `"${queries.map((q) => q.query).join('", "')}"(으)로는 새 영상이 안 나왔어요. 다른 검색어로 찾아 보세요.`,
        });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  /** 원본 찾기·검색 결과 안내 — 토스트는 금방 사라져서 버튼 아래에 남겨 둔다 (메이 12/28 「아무 안내 없이 행동도 없고」) */
  const [origNote, setOrigNote] = useState<{
    tone: "found" | "none";
    text: string;
  } | null>(null);
  /** 아직 안 써 본 더우인 검색어 (원본이 안 나왔을 때 바로 눌러 찾게) */
  const usedQueries = new Set(
    shop.sources.map((s) => `${s.platform}|${s.query}`),
  );
  const unusedZh = shop.ref.keywords.zh
    .filter((q) => q && !usedQueries.has(`douyin|${q}`))
    .slice(0, 4);

  /** 문제 장면 찾기: 대본이 말하는 불편을 다른 상품 영상에서 (더우인) */
  async function searchProblem(query: string) {
    setBusy(`p:${query}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/search`, {
          method: "POST",
          json: { queries: [{ platform: "douyin", query }], problem: true },
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function makeProblemKeywords() {
    setBusy("pk");
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/problem-keywords`,
          { method: "POST", json: {} },
        ),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  /** 대조하려고 받기만 하고 안 담은 영상 (이미 돈 씀) — 한 번에 담기 (메이 12/28) */
  // 장면까지 나눈 건 내가 「빼기」한 것 — 다시 담지 않는다
  const gotNotPicked = shop.sources.filter(
    (x) => !x.picked && x.file && x.status !== "error" && !x.scenes.length,
  );
  async function takeAllGot() {
    setBusy("takeAll");
    try {
      for (const src of gotNotPicked) {
        setProgress(
          `받은 영상 담는 중 ${gotNotPicked.indexOf(src) + 1}/${gotNotPicked.length}`,
        );
        await split(project.id, src);
        setShop((s) => ({
          ...s,
          sources: s.sources.map((x) =>
            x.id === src.id ? { ...x, picked: true } : x,
          ),
        }));
      }
      toast.success(`받은 영상 ${gotNotPicked.length}개를 담았어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
      setProgress("");
    }
  }
  async function take(src: ShopSource) {
    setBusy(src.id);
    try {
      const p = src.file
        ? project
        : (
            await editor.run(() =>
              api<{ project: Project }>(
                `/api/projects/${project.id}/shop/download`,
                { method: "POST", json: { sourceId: src.id } },
              ),
            )
          ).project;
      let got = p.shop!.sources.find((s) => s.id === src.id)!;
      if (got.refMatch === undefined) {
        const r = await match(p.id, got).catch(() => null);
        if (r) got = r.p.shop!.sources.find((s) => s.id === src.id)!;
      }
      await split(p.id, got);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  /** 키트 ⑥ 원본대조: 레퍼와 화면을 1초마다 비교(브라우저, 무료) → 점수 저장 */
  async function match(projectId: string, src: ShopSource) {
    if (!shop.ref.file || !src.file) return null;
    const refFile = shop.ref.file;
    const hits = await matchSourceToRef(
      `${projectId}:${refFile}`,
      () => fileOf(projectId, refFile),
      await fileOf(projectId, src.file),
      shop.ref.capBands,
    );
    const p = (
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${projectId}/shop/match`, {
          method: "POST",
          json: { sourceId: src.id, hits },
        }),
      )
    ).project;
    return { p, verdict: originalVerdict(hits) };
  }
  const brandHit = (s: ShopSource) =>
    shop.ref.brand.some(
      (b) =>
        b.length >= 2 &&
        (s.query.toLowerCase().includes(b.toLowerCase()) ||
          s.title.toLowerCase().includes(b.toLowerCase())),
    )
      ? 1
      : 0;
  /** 레퍼 원본 찾기: 찾은 영상을 좋아요 순으로 받아(장면 나누기 없이) 대조 → 원본이면 담고 장면까지 나눈다. */
  const waitingOrig = shop.sources.filter(
    (s) =>
      !s.picked &&
      !s.problem &&
      !s.korean &&
      s.status !== "error" &&
      s.refMatch === undefined &&
      (s.durationSec ?? 0) <= 120 &&
      (filter === "all" || s.platform === filter),
  );
  /** 원본 찾기 전에 몇 개·얼마인지 먼저 묻는다 (메이 12/28 「의사도 안 물어보고 너무 많이 받았어」) */
  const [askOrig, setAskOrig] = useState(false);
  async function findOriginals(max: number, force = false) {
    setAskOrig(false);
    setOrigNote(null);
    const waiting = waitingOrig;
    if (!waiting.length)
      return setOrigNote({
        tone: "none",
        text: "대조할 영상이 없어요. 위에서 검색어로 먼저 찾아 주세요.",
      });
    setBusy("originals");
    let found = 0;
    try {
      // 메이 12/28: 받기 전에 썸네일로 먼저 거른다(약 1원) — 다른 제품으로 보이는 영상은 받지 않는다.
      let sources = shop.sources;
      if (!shop.ref.coverFile) {
        // 레퍼 첫 화면이 없으면 거르기 없이 예전처럼
      } else if (waiting.some((s) => s.coverUrl && s.coverV !== 2)) {
        setProgress("썸네일로 같은 제품 고르는 중");
        // 썸네일 거르기가 실패해도 멈추지 않고 거르기 없이 이어 간다 (메이 12/28 「원본 찾기 했는데 아무것도 안 됨」)
        try {
          const r = await editor.run(() =>
            api<{ project: Project }>(
              `/api/projects/${project.id}/shop/screen-covers`,
              { method: "POST", json: { sourceIds: waiting.map((s) => s.id) } },
            ),
          );
          sources = r.project.shop!.sources;
        } catch (error) {
          console.warn("screen-covers failed", error);
        }
      }
      // 썸네일이 달라도 속은 원본인 영상이 있다(12/28 캐리어: 썸네일은 초록 캐리어, 속은 레퍼 장면).
      // 이미 찾은 원본과 제목 앞부분(판매처 문구)이 같으면 썸네일과 상관없이 받는다.
      const origTitles = sources
        .filter((s) => (s.refMatch ?? 0) >= 75)
        .map((s) => s.title.replace(/\s|#.*/g, "").slice(0, 10));
      const sameTemplate = (t: string) =>
        origTitles.some(
          (o) =>
            o.length >= 8 && t.replace(/\s/g, "").startsWith(o.slice(0, 8)),
        );
      const list = sources
        .filter(
          (s) =>
            waiting.some((w) => w.id === s.id) &&
            (force || s.coverSame !== false || sameTemplate(s.title)),
        )
        // 브랜드 글자가 검색어·제목에 들어간 영상 먼저 (원본일 가능성이 가장 큼), 그다음 좋아요 순
        .sort(
          (a, b) =>
            Number(b.coverSame === true || sameTemplate(b.title)) -
              Number(a.coverSame === true || sameTemplate(a.title)) ||
            // 메이 12/29 「레퍼원본찾기에 원본소스를 두고 다른걸 3개 받았어」: 썸네일이 레퍼와 더 똑같은 것부터
            (b.coverScore ?? 50) - (a.coverScore ?? 50) ||
            brandHit(b) - brandHit(a) ||
            (b.likes ?? 0) - (a.likes ?? 0),
        )
        .slice(0, max);
      if (!list.length) {
        setOrigNote({
          tone: "none",
          text: `썸네일을 보니 찾은 ${waiting.length}개 모두 레퍼와 다른 제품이라 받지 않았어요. 이 검색어에는 원본이 없는 것 같아요.`,
        });
        return;
      }
      let best = 0;
      let kept = 0;
      let skipped = 0;
      for (const [i, src] of list.entries()) {
        setProgress(`원본 찾는 중 ${i + 1}/${list.length} · 원본 ${found}개`);
        try {
          let p = src.file
            ? project
            : (
                await editor.run(() =>
                  api<{ project: Project }>(
                    `/api/projects/${project.id}/shop/download`,
                    { method: "POST", json: { sourceId: src.id, pick: false } },
                  ),
                )
              ).project;
          const got = p.shop!.sources.find((s) => s.id === src.id)!;
          const r = await match(p.id, got);
          best = Math.max(
            best,
            r?.p.shop?.sources.find((s) => s.id === src.id)?.refMatch ?? 0,
          );
          if (r?.verdict.level === "original") {
            found++;
            p = r.p;
            await split(
              p.id,
              p.shop!.sources.find((s) => s.id === src.id)!,
            );
            setShop((s) => ({
              ...s,
              sources: s.sources.map((x) =>
                x.id === src.id ? { ...x, picked: true } : x,
              ),
            }));
            // 원본을 하나 찾으면 거기서 멈춘다 — 더 받지 않는다 (메이 12/28)
            break;
          }
          // 메이 12/28 「대조하려고 받은 건 왜 안 담았어? 또 찾아서 담기 눌러야 하잖아」: 원본이 아니어도 돈 내고 받은 건 담아 둔다
          const now = r?.p ?? p;
          const mine = now.shop!.sources.find((s) => s.id === src.id);
          // 메이 12/29 「또 이상한걸 담았네」: 받은 것 중 같은 제품으로 보이는 것만 담는다 (썸네일 60점↑ 또는 화면 대조 "눈으로 확인")
          const sameItem =
            (mine?.coverScore ?? 0) >= 60 || r?.verdict.level === "maybe";
          if (mine?.file && !sameItem) skipped++;
          if (mine?.file && sameItem) {
            await split(now.id, mine);
            kept++;
            setShop((s) => ({
              ...s,
              sources: s.sources.map((x) =>
                x.id === src.id ? { ...x, picked: true } : x,
              ),
            }));
          }
        } catch (error) {
          console.warn("original check failed", src.id, error);
        }
      }
      setOrigNote(
        found
          ? {
              tone: "found",
              text: `레퍼 원본 ${found}개를 찾아 담았어요.${kept ? ` 대조하려고 받은 ${kept}개도 같이 담았어요.` : ""}${skipped ? ` 받아 보니 다른 제품 같은 ${skipped}개는 담지 않았어요.` : ""}`,
            }
          : {
              tone: "none",
              text: `${list.length}개를 받아서 대조했지만 레퍼 원본은 없었어요 (가장 비슷한 영상 ${best}점).${kept ? ` 같은 제품 같은 ${kept}개는 담아 뒀어요.` : ""}${skipped ? ` 다른 제품 같은 ${skipped}개는 담지 않았어요.` : ""} 다른 검색어로 더 찾아 보세요.`,
            },
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
      setProgress("");
    }
  }
  async function split(projectId: string, src: ShopSource) {
    const file = await fileOf(projectId, src.file!);
    const scan = await scanCuts(file);
    // 조각 사진(처음·가운데·끝)으로 설명하게 — 못 뽑으면 예전처럼 영상째로
    const shots = await sceneFrames(file, scan.cuts, scan.duration).catch(
      () => null,
    );
    await editor.run(() =>
      api<{ project: Project }>(`/api/projects/${projectId}/shop/split`, {
        method: "POST",
        json: {
          sourceId: src.id,
          cuts: scan.cuts,
          duration: scan.duration,
          ...(shots ? { pieces: shots.pieces, frames: shots.frames } : {}),
        },
      }),
    );
  }
  async function addLink() {
    // 메이 12/28: 샤오홍슈 검색 화면에서 링크를 여러 개 복사해 한 번에 넣을 수 있게.
    // 앱 공유 글("… http://xhslink.com/o/… 复制后打开【小红书】…")을 그대로 붙여 넣어도 주소만 뽑는다.
    const urls = [
      ...new Set(link.match(/https?:\/\/[^\s"'<>，。！【】]+/g) ?? []),
    ];
    const list = urls.length ? urls : [link.trim()];
    setBusy("link");
    let done = 0;
    const fails: string[] = [];
    for (const [i, url] of list.entries()) {
      try {
        if (list.length > 1)
          toast.info(`링크 ${i + 1}/${list.length} 받는 중…`);
        const before = new Set(shop.sources.map((s) => s.id));
        let p = (
          await editor.run(() =>
            api<{ project: Project }>(
              `/api/projects/${project.id}/shop/add-link`,
              { method: "POST", json: { url } },
            ),
          )
        ).project;
        // 메이 12/28: 링크 주소가 바뀌어 저장되면(rednote → xiaohongshu) 못 찾아서 장면 나누기가 안 됐다 → 새로 생긴 것으로 찾는다
        let src =
          p.shop!.sources.find((s) => !before.has(s.id) && s.file) ??
          p.shop!.sources.find((s) => s.url === url && s.file);
        if (src) {
          // 레퍼 원본인지 화면 대조(무료)도 같이
          if (src.refMatch === undefined) {
            const r = await match(p.id, src).catch(() => null);
            if (r) {
              p = r.p;
              src = p.shop!.sources.find((s) => s.id === src!.id) ?? src;
            }
          }
          await split(p.id, src);
        }
        done++;
      } catch (error) {
        fails.push(`${i + 1}번: ${errorMessage(error)}`);
      }
    }
    if (fails.length) toast.error(fails.join("\n"));
    else if (list.length > 1) toast.success(`링크 ${done}개를 다 넣었어요.`);
    if (!fails.length) setLink("");
    setBusy("");
  }
  async function addFile(file: File) {
    setBusy("file");
    try {
      const form = new FormData();
      form.append("file", file);
      let p = (
        await editor.run(() =>
          api<{ project: Project }>(
            `/api/projects/${project.id}/shop/add-file`,
            { method: "POST", body: form },
          ),
        )
      ).project;
      let src = p.shop!.sources[p.shop!.sources.length - 1];
      if (src?.file) {
        // 파일로 넣은 영상도 레퍼 원본인지 화면 대조(무료)
        const r = await match(p.id, src).catch(() => null);
        if (r) {
          p = r.p;
          src = p.shop!.sources.find((x) => x.id === src.id) ?? src;
        }
        await split(p.id, src);
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  const toggleScene = (srcId: string, clipId: string) =>
    setShop((s) => ({
      ...s,
      sources: s.sources.map((x) =>
        x.id === srcId
          ? {
              ...x,
              scenes: x.scenes.map((c) =>
                c.id === clipId ? { ...c, off: !c.off || undefined } : c,
              ),
            }
          : x,
      ),
    }));
  const [splitting, setSplitting] = useState<{
    sourceId: string;
    clipId: string;
  } | null>(null);
  async function splitScene(sourceId: string, clipId: string, at: number) {
    setBusy(`m${sourceId}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/split-scene`,
          { method: "POST", json: { sourceId, clipId, at } },
        ),
      );
      toast.success(`${at.toFixed(1)}초에서 나눴어요.`);
      setSplitting(null);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function mergeScene(sourceId: string, clipId: string) {
    setBusy(`m${sourceId}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/merge-scene`,
          { method: "POST", json: { sourceId, clipId } },
        ),
      );
      toast.success("다음 장면과 합쳤어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  const drop = (srcId: string) =>
    setShop((s) => ({
      ...s,
      sources: s.sources.map((x) =>
        x.id === srcId ? { ...x, picked: false } : x,
      ),
    }));

  const picked = shop.sources.filter((s) => s.picked);
  const found = shop.sources.filter(
    (s) => !s.picked && (filter === "all" || s.platform === filter),
  );
  const usable = picked.flatMap((s) =>
    s.korean ? [] : s.scenes.filter(sceneUsable),
  );
  const usableSec = usable.reduce((t, c) => t + (c.end - c.start), 0);

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title="같은 상품 영상 찾기"
          description="해외(틱톡·더우인·샤오홍슈·유튜브) 영상에서 찾아요. 한국 영상은 쓰지 않아요."
        />
        {!tikhubReady(settings) ? (
          <p className="mb-3 text-sm text-danger">
            설정에서 TikHub 키를 넣어야 찾을 수 있어요.
          </p>
        ) : null}
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {shop.productNames?.length ? (
            <span className="text-muted">
              이 제품을 부르는 이름:{" "}
              <b className="text-ink">{shop.productNames.join(" · ")}</b>
            </span>
          ) : null}
          {shop.ref.coverFile ? (
            <Button
              size="sm"
              variant="primary"
              disabled={busy === "names"}
              onClick={() => void remakeNames()}
            >
              {busy === "names"
                ? "만드는 중…"
                : `🔄 ${shop.nameKeywordsAt ? "원본이 안 나오면: 제품 이름 검색어 다시 만들기" : "제품 이름으로 검색어 만들기"} (약 1원)`}
            </Button>
          ) : null}
        </div>
        {/* 메이 12/28 「틱톡·유튜브·더우인·샤오홍슈 칸을 나누기」 */}
        <div className="flex flex-col gap-2">
          {(["tiktok", "youtube", "douyin", "xiaohongshu"] as const)
            .filter((pf) => chips.some((c) => c.platform === pf))
            .map((pf) => (
              <div
                key={pf}
                className="flex flex-col gap-1.5 rounded-xl border border-line p-2.5 sm:flex-row sm:items-start"
              >
                <div className="shrink-0 pt-1 sm:w-24">
                  <p className="text-sm font-bold">{PLATFORM_LABEL[pf]}</p>
                  <p className="text-[11px] text-muted">
                    검색 1번 약 {SEARCH_KRW[pf]}원
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {chips
                    .filter((c) => c.platform === pf)
                    .map((c) => {
                      const k = keyOf(c);
                      const on = chosen.includes(k);
                      return (
                        <span key={k} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() =>
                              setChosen(
                                on
                                  ? chosen.filter((x) => x !== k)
                                  : chosen.length >= 2
                                    ? [...chosen.slice(1), k]
                                    : [...chosen, k],
                              )
                            }
                            className={cx(
                              "rounded-l-full border px-3 py-1 text-sm",
                              on
                                ? "border-accent bg-accent text-white"
                                : "border-line hover:border-faint",
                            )}
                          >
                            {recommended.includes(k) ? (
                              <span
                                className={cx(
                                  "mr-1 rounded px-1 text-[10px] font-bold",
                                  on
                                    ? "bg-white/25"
                                    : "bg-accent/10 text-accent",
                                )}
                              >
                                추천
                              </span>
                            ) : null}
                            {c.query}
                            {shop.zhKo[c.query] ? (
                              <span className="ml-1 text-[11px] opacity-70">
                                ({shop.zhKo[c.query]})
                              </span>
                            ) : null}
                            {(() => {
                              // 써 본 검색어: 찾은 수 · 썸네일로 같은 제품 수
                              const got = shop.sources.filter(
                                (x) =>
                                  x.platform === c.platform &&
                                  x.query === c.query,
                              );
                              if (!got.length) return null;
                              const same = got.filter(
                                (x) => x.coverSame === true || x.picked,
                              ).length;
                              const seen = got.some(
                                (x) => x.coverSame !== undefined,
                              );
                              return (
                                <span
                                  className={cx(
                                    "ml-1 rounded px-1 text-[10px] font-semibold",
                                    on
                                      ? "bg-white/25"
                                      : same
                                        ? "bg-success/15 text-success"
                                        : "bg-line text-muted",
                                  )}
                                >
                                  {seen
                                    ? `같은 제품 ${same}/${got.length}`
                                    : `찾음 ${got.length}`}
                                </span>
                              );
                            })()}
                          </button>
                          {/* 메이 12/28: 검색어를 복사해서 샤오홍슈·더우인 앱에서 직접 찾을 수 있게(무료) */}
                          <button
                            type="button"
                            title="검색어 복사"
                            onClick={() =>
                              void navigator.clipboard.writeText(c.query).then(
                                () =>
                                  toast.success(
                                    `"${c.query}" 복사했어요. ${PLATFORM_LABEL[c.platform]}에서 붙여 넣어 찾아보세요.`,
                                  ),
                                () => toast.error("복사하지 못했어요."),
                              )
                            }
                            className={cx(
                              "rounded-r-full border border-l-0 px-2 py-1 text-xs",
                              on
                                ? "border-accent bg-accent text-white"
                                : "border-line text-muted hover:border-faint",
                            )}
                          >
                            복사
                          </button>
                        </span>
                      );
                    })}
                </div>
              </div>
            ))}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            placeholder="직접 검색어 (자동: 중국어는 더우인, 그 밖은 틱톡)"
          />
          <select
            className={cx(inputClass, "sm:w-36")}
            value={ownPf}
            onChange={(e) => setOwnPf(e.target.value as ShopPlatform | "auto")}
            aria-label="찾을 곳"
          >
            <option value="auto">자동</option>
            <option value="douyin">더우인</option>
            <option value="xiaohongshu">샤오홍슈</option>
            <option value="tiktok">틱톡</option>
            <option value="youtube">유튜브</option>
          </select>
          <Button
            disabled={!own.trim()}
            onClick={() => {
              const c: Chip = {
                platform:
                  ownPf !== "auto"
                    ? ownPf
                    : /[\u4e00-\u9fff]/.test(own)
                      ? "douyin"
                      : "tiktok",
                query: own.trim(),
              };
              const k = keyOf(c);
              setOwnChips((l) =>
                l.some((x) => keyOf(x) === k) ? l : [...l, c],
              );
              setChosen([...chosen.filter((x) => x !== k).slice(-1), k]);
              setOwn("");
              toast.success(
                `${PLATFORM_LABEL[c.platform]} 칸에 "${c.query}"를 넣고 골라 뒀어요.`,
              );
            }}
          >
            검색어 넣기
          </Button>
        </div>
        {/* 메이 12/28 「검색어로 검색하기 버튼을 크게」 */}
        <Button
          size="lg"
          variant="primary"
          className="mt-4 w-full"
          loading={busy === "search"}
          disabled={!chosen.length || !tikhubReady(settings)}
          onClick={() => void search()}
        >
          🔍 고른 검색어로 검색하기
          {chosen.length ? ` (${chosen.length}개 · 약 ${cost}원)` : ""}
        </Button>
        <p className="mt-1.5 text-center text-xs text-muted">
          {chosen.length
            ? "파란색 검색어로 찾아요. 검색어는 2개까지 고를 수 있어요."
            : "위에서 검색어를 눌러 골라 주세요 (2개까지)."}
        </p>
        <div className="mt-4 rounded-xl border border-line p-3">
          <p className="text-sm font-semibold">문제 장면 찾기</p>
          <p className="mb-2 text-xs text-muted">
            {shop.problemNote
              ? `대본이 말하는 불편: ${shop.problemNote} — 다른 상품 영상이어도 되고, 불편을 말하는 줄에만 써요.`
              : "대본에 불편(문제)을 말하는 줄이 있으면 그 모습을 다른 상품 영상에서 찾아요."}
          </p>
          <div className="flex flex-wrap gap-2">
            {shop.problemKeywords.map((q) => (
              <Button
                key={q}
                size="sm"
                loading={busy === `p:${q}`}
                disabled={Boolean(busy) || !tikhubReady(settings)}
                onClick={() => void searchProblem(q)}
              >
                더우인 “{q}”{shop.zhKo[q] ? ` (${shop.zhKo[q]})` : ""} 찾기 (약{" "}
                {SEARCH_KRW.douyin}원)
              </Button>
            ))}
            {!shop.problemKeywords.length ? (
              <Button
                size="sm"
                loading={busy === "pk"}
                disabled={Boolean(busy) || shop.scriptPick === null}
                onClick={() => void makeProblemKeywords()}
              >
                문제 장면 검색어 만들기 (약 1원)
              </Button>
            ) : null}
          </div>
        </div>
        {shop.searches
          .filter((s) => s.error)
          .slice(-3)
          .map((s, i) => (
            <p key={i} className="mt-2 text-xs text-danger">
              {PLATFORM_LABEL[s.platform]} “{s.query}”: {s.error}
            </p>
          ))}
        <div className="mt-4 border-t border-line pt-4">
          {shop.ref.keywords.zh[0] ? (
            // 메이 12/28 「링크로 영상 넣기 위에」: 직접 찾아 링크로 넣는 사람용(무료). 샤오홍슈는 로그인해야 결과가 보여요.
            <a
              href={`https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(shop.ref.keywords.zh[0])}&source=web_search_result_notes`}
              target="_blank"
              rel="noreferrer"
              className="flex w-full flex-col items-center rounded-xl border-2 border-[#ff2442] bg-[#ff2442]/5 px-4 py-2.5 text-center hover:bg-[#ff2442]/10"
            >
              <span className="text-sm font-bold text-[#ff2442]">
                📕 샤오홍슈에서 직접 찾기 ↗
              </span>
              <span className="mt-0.5 text-xs text-muted">
                샤오홍슈 검색 화면이 새 창으로 열려요(무료, 로그인 필요). 찾은
                영상 링크를 아래 &ldquo;링크로 넣기&rdquo;에 붙여 넣어요.
              </span>
            </a>
          ) : null}
        </div>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="링크로 영상 넣기 (여러 개를 한 번에 붙여 넣어도 돼요)"
          />
          <Button
            loading={busy === "link"}
            disabled={!link.trim()}
            onClick={() => void addLink()}
          >
            링크로 넣기
          </Button>
          <label
            className={cx(
              "inline-flex cursor-pointer items-center justify-center rounded-xl border border-line px-3 text-sm font-semibold",
              busy === "file" && "opacity-50",
            )}
          >
            <input
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) =>
                e.target.files?.[0] && void addFile(e.target.files[0])
              }
            />
            파일 넣기
          </label>
        </div>
      </Card>

      {picked.length ? (
        <Card>
          <SectionTitle
            title={`담은 영상 ${picked.length}개`}
            description={`쓸 장면 ${usable.length}개 · 약 ${Math.round(usableSec)}초 — 다른 상품·한국어 글자 장면은 자동으로 뺐어요. 눌러서 빼고 넣을 수 있어요.`}
          />
          <div className="flex flex-col gap-4">
            {picked.map((src) => (
              <div key={src.id} className="rounded-xl border border-line p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <Badge>{PLATFORM_LABEL[src.platform]}</Badge>
                  <span className="min-w-0 flex-1 truncate">
                    {src.title || src.author || src.url}
                  </span>
                  {src.korean ? (
                    <Badge tone="danger">한국 영상 — 안 씀</Badge>
                  ) : null}
                  <MatchBadge src={src} />
                  {src.problem ? (
                    <Badge tone="warning">문제 장면용</Badge>
                  ) : null}
                  {src.status === "downloading" ||
                  src.status === "splitting" ||
                  busy === src.id ? (
                    <Spinner />
                  ) : null}
                  {src.status === "error" ? (
                    <Button size="sm" onClick={() => void take(src)}>
                      다시
                    </Button>
                  ) : null}
                  {src.status === "ready" &&
                  src.file &&
                  !src.scenes.length &&
                  busy !== src.id ? (
                    <Button size="sm" onClick={() => void take(src)}>
                      장면 나누기
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => drop(src.id)}
                  >
                    빼기
                  </Button>
                </div>
                {src.error ? (
                  <p className="mb-2 text-xs text-danger">{src.error}</p>
                ) : null}
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {[...src.scenes]
                    .sort((a, b) => a.start - b.start)
                    .map((c, k, arr) => {
                      const off = !sceneUsable(c);
                      return (
                        <div key={c.id} className="relative">
                          <button
                            type="button"
                            onClick={() => toggleScene(src.id, c.id)}
                            className={cx(
                              "overflow-hidden rounded-lg border text-left",
                              off
                                ? "border-line opacity-40"
                                : "border-accent/50",
                            )}
                            title={c.excluded ?? c.desc}
                          >
                            {src.file ? (
                              <video
                                src={`${projectFileUrl(project.id, src.file)}#t=${((c.start + c.end) / 2).toFixed(2)}`}
                                preload="metadata"
                                muted
                                className="aspect-[9/16] w-full bg-black object-cover"
                              />
                            ) : null}
                            <span className="block p-1 text-[11px] leading-tight">
                              <span className="tabular text-muted">
                                {(c.end - c.start).toFixed(1)}초{" "}
                              </span>
                              {c.excluded ? (
                                <span
                                  className={
                                    textOnlyExclude(c.excluded)
                                      ? "text-warning"
                                      : "text-danger"
                                  }
                                >
                                  {textOnlyExclude(c.excluded)
                                    ? "글자 있음(지우거나 그대로)"
                                    : c.excluded}{" "}
                                  ·{" "}
                                </span>
                              ) : null}
                              {c.desc}
                            </span>
                          </button>
                          {src.file ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSplitting({ sourceId: src.id, clipId: c.id })
                              }
                              className="absolute top-1 left-1 z-10 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-accent"
                              title="이 장면을 둘로 나눠요 (재생하다 Enter)"
                            >
                              ✂ 나누기
                            </button>
                          ) : null}
                          {/* 메이 12/28 「장면 합치기」 — 칸 사이에 마우스를 올리면 + 버튼 → 다음 장면과 이어 붙여 길게 */}
                          {k < arr.length - 1 ? (
                            <div className="group absolute inset-y-0 -right-2.5 z-10 flex w-5 items-center justify-center">
                              <button
                                type="button"
                                disabled={busy === `m${src.id}`}
                                onClick={() => void mergeScene(src.id, c.id)}
                                className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-base leading-none font-bold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 focus:opacity-100 disabled:opacity-40"
                                title="이 장면과 다음 장면을 하나로 합쳐요"
                                aria-label="다음 장면과 합치기"
                              >
                                +
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                </div>
                {splitting?.sourceId === src.id && src.file
                  ? (() => {
                      const sc = src.scenes.find(
                        (x) => x.id === splitting.clipId,
                      );
                      return sc ? (
                        <SceneSplitter
                          key={sc.id + sc.start + sc.end}
                          src={projectFileUrl(project.id, src.file)}
                          start={sc.start}
                          end={sc.end}
                          busy={busy === `m${src.id}`}
                          onSplit={(at) => void splitScene(src.id, sc.id, at)}
                          onClose={() => setSplitting(null)}
                        />
                      ) : null;
                    })()
                  : null}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {shop.sources.some((s) => !s.picked) ? (
        <Card>
          <SectionTitle
            // 받아 두기만 한 영상(대조용)과 담은 영상을 헷갈리지 않게 (메이 12/28 「받아 둠 여러 개인데 왜 1개만」)
            title={`찾은 영상${shop.sources.some((x) => !x.picked && x.file) ? ` · 대조하려고 받은 ${shop.sources.filter((x) => !x.picked && x.file).length}개 (약 ${shop.sources.filter((x) => !x.picked && x.file).reduce((t, x) => t + PICK_KRW[x.platform], 0)}원 씀 · 아직 안 담음)` : ""}`}
            description="먼저 「레퍼 원본 찾기」로 레퍼가 실제로 쓴 원본 영상을 찾아요(화면 대조는 무료, 받기만 영상마다 1~15원). 원본이면 자동으로 담아요."
            action={
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={busy === "originals"}
                  disabled={Boolean(busy) && busy !== "originals"}
                  onClick={() => {
                    setOrigNote(null);
                    if (!waitingOrig.length)
                      return setOrigNote({
                        tone: "none",
                        text: "대조할 영상이 없어요. 위에서 검색어로 먼저 찾아 주세요.",
                      });
                    // 썸네일 검사로 전부 다른 제품이면 돈 드는 질문 없이 바로 알려 준다
                    if (
                      shop.ref.coverFile &&
                      waitingOrig.every((x) => x.coverSame === false)
                    )
                      return setOrigNote({
                        tone: "none",
                        text: `찾은 ${waitingOrig.length}개는 썸네일로 보니 모두 레퍼와 다른 제품이에요. 이 검색어에는 원본이 없는 것 같아요.`,
                      });
                    setAskOrig(true);
                  }}
                >
                  레퍼 원본 찾기
                </Button>
                {gotNotPicked.length ? (
                  <Button
                    size="sm"
                    variant="primary"
                    loading={busy === "takeAll"}
                    disabled={Boolean(busy) && busy !== "takeAll"}
                    onClick={() => void takeAllGot()}
                  >
                    받은 {gotNotPicked.length}개 모두 담기 (무료)
                  </Button>
                ) : null}
                {clearable ? (
                  <Button
                    size="sm"
                    disabled={Boolean(busy)}
                    onClick={() => setAskClear(true)}
                  >
                    🗑 결과 비우기 ({clearable}개)
                  </Button>
                ) : null}
                <select
                  className={cx(inputClass, "w-auto")}
                  value={filter}
                  onChange={(e) =>
                    setFilter(e.target.value as ShopPlatform | "all")
                  }
                >
                  <option value="all">전체</option>
                  {(
                    [
                      "tiktok",
                      "douyin",
                      "xiaohongshu",
                      "youtube",
                      "instagram",
                    ] as const
                  ).map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_LABEL[p]}
                    </option>
                  ))}
                </select>
              </div>
            }
          />
          {askClear && clearable ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm">
              <span>
                받지 않은 검색 결과 {clearable}개를 지울까요? 담은 영상·받은
                영상은 남아요.
              </span>
              <Button
                size="sm"
                variant="danger"
                disabled={busy === "clear"}
                onClick={() => void clearFound()}
              >
                비우기
              </Button>
              <Button size="sm" onClick={() => setAskClear(false)}>
                그만두기
              </Button>
            </div>
          ) : null}
          {askOrig ? (
            <div className="mb-4 rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm">
              <p className="font-semibold">
                영상을 받아서 레퍼와 대조할게요. 몇 개까지 받을까요?
              </p>
              <p className="mt-1 text-xs text-muted">
                썸네일로 다른 제품을 먼저 거르고(약 1원), 좋아요 많은 순으로
                하나씩 받아요. 원본을 찾으면 거기서 멈춰요. 영상 하나에 약{" "}
                {PICK_KRW.douyin}원.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[3, 5]
                  .filter((n) => n < waitingOrig.length)
                  .map((n) => (
                    <Button
                      key={n}
                      size="sm"
                      variant={n === 3 ? "primary" : undefined}
                      onClick={() => void findOriginals(n)}
                    >
                      {n}개까지 (최대 약 {n * PICK_KRW.douyin}원)
                    </Button>
                  ))}
                <Button
                  size="sm"
                  variant={waitingOrig.length <= 3 ? "primary" : undefined}
                  onClick={() =>
                    void findOriginals(Math.min(10, waitingOrig.length))
                  }
                >
                  {Math.min(10, waitingOrig.length)}개까지 (최대 약{" "}
                  {Math.min(10, waitingOrig.length) * PICK_KRW.douyin}원)
                </Button>
                <Button size="sm" onClick={() => setAskOrig(false)}>
                  취소
                </Button>
              </div>
            </div>
          ) : null}
          {progress ? (
            <p className="mb-3 text-sm text-accent">{progress}</p>
          ) : null}
          {origNote && !busy ? (
            <div
              className={cx(
                "mb-4 rounded-xl border p-3 text-sm",
                origNote.tone === "found"
                  ? "border-success/40 bg-success/5"
                  : "border-warning/50 bg-warning/5",
              )}
            >
              <p className="font-semibold">
                {origNote.tone === "found" ? "✓ " : "원본을 못 찾았어요 — "}
                {origNote.text}
              </p>
              {origNote.tone === "none" ? (
                <div className="mt-2 flex flex-col gap-2">
                  {unusedZh.length ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">
                        안 써 본 검색어로 찾기:
                      </span>
                      {unusedZh.map((q) => (
                        <Button
                          key={q}
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            void search([{ platform: "douyin", query: q }])
                          }
                        >
                          더우인 &ldquo;{shop.zhKo[q] || q}&rdquo; (약{" "}
                          {SEARCH_KRW.douyin}원)
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted">
                      추천 검색어는 다 써 봤어요. 위 &ldquo;직접 검색어&rdquo;
                      칸에 다른 말로 넣어 찾아 보세요.
                    </p>
                  )}
                  {shop.ref.coverFile ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">
                        모양을 풀어 쓴 말보다 제품 이름으로 찾아야 잘 나와요:
                      </span>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy === "names"}
                        onClick={() => void remakeNames()}
                      >
                        제품 이름으로 검색어{" "}
                        {shop.nameKeywordsAt ? "다시 " : ""}만들기 (약 1원)
                      </Button>
                    </div>
                  ) : null}
                  {waitingOrig.some((x) => x.coverSame === false) ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">
                        썸네일만 다르고 속은 같을 수도 있어요:
                      </span>
                      <Button
                        size="sm"
                        onClick={() =>
                          void findOriginals(
                            Math.min(3, waitingOrig.length),
                            true,
                          )
                        }
                      >
                        그래도 {Math.min(3, waitingOrig.length)}개 받아서
                        대조하기 (최대 약{" "}
                        {Math.min(3, waitingOrig.length) * PICK_KRW.douyin}원)
                      </Button>
                    </div>
                  ) : null}
                  <p className="text-xs text-muted">
                    원본 영상 주소를 알면 위 &ldquo;링크로 영상 넣기&rdquo; 칸에
                    넣어도 돼요.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {found.map((src) => (
              <div
                key={src.id}
                className={cx(
                  "overflow-hidden rounded-xl border border-line",
                  src.korean && "opacity-50",
                )}
              >
                <CoverImg url={src.coverUrl} platform={src.platform} />
                <div className="p-2 text-xs">
                  <p className="line-clamp-2 font-semibold">
                    {src.title || "(제목 없음)"}
                  </p>
                  <p className="mt-1 text-muted">
                    {PLATFORM_LABEL[src.platform]}
                    {src.durationSec
                      ? ` · ${Math.round(src.durationSec)}초`
                      : ""}
                    {src.korean ? " · 한국 영상" : ""}
                  </p>
                  <MatchBadge src={src} />
                  <div className="mt-2 flex gap-1">
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 rounded-lg border border-line py-1 text-center"
                    >
                      원본
                    </a>
                    <Button
                      size="sm"
                      variant="primary"
                      className="flex-1"
                      loading={busy === src.id}
                      disabled={Boolean(busy)}
                      onClick={() => void take(src)}
                    >
                      {src.file
                        ? "담기 (받음)"
                        : `담기 ${PICK_KRW[src.platform]}원`}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/** 레퍼 원본 대조 결과: 원본★ / 비슷(눈으로 확인) / 다른 영상 */
function MatchBadge({ src }: { src: ShopSource }) {
  if (src.refMatch === undefined || !src.refHits?.length) {
    if (src.coverSame === false)
      return (
        <span className="text-[11px] text-muted">
          썸네일: 다른 제품{src.coverWhy ? ` · ${src.coverWhy}` : ""}
        </span>
      );
    if (src.coverSame === true) return <Badge>썸네일: 같은 제품 같아요</Badge>;
    return null;
  }
  const v = originalVerdict(src.refHits as [number, number, number][]);
  if (v.level === "original")
    return <Badge tone="success">레퍼 원본★ {Math.round(v.best)}점</Badge>;
  if (v.level === "maybe")
    return <Badge>비슷함 {Math.round(v.best)}점 · 눈으로 확인</Badge>;
  return (
    <span className="text-[11px] text-muted">
      원본 아님 {Math.round(v.best)}점
    </span>
  );
}

/* ---------------- 6. 편집 ---------------- */
/** 이어진 장면을 그대로 둬도 되는 길이 (메이 12/28 「이어 써도 2.9초 미만이면 사용해도 돼」) */
const CONTINUOUS_MAX_SEC = 2.9;

function EditStepShop({ project, editor, settings, setShop }: ShopStepProps) {
  const shop = project.shop!;
  const [busy, setBusy] = useState("");
  // 바꿀 수 있는 장면: 화면 전환마다 나눈 장면 전부, 영상 순서·시간 순서대로.
  // 메이 12/28 「장면 바꾸기에 화면 컷마다 다 나와 있었으면 — 띄엄띄엄 있다」: 자동으로 뺀 장면(큰 글자·다른 상품 같음·멈춘 화면)도
  // 숨기지 않고 이유를 적어 보여 준다(골라도 된다). 짧은 조각만 뺀다.
  const clips = shop.sources
    .filter((s) => s.picked && s.file && !s.korean && s.status === "split")
    .flatMap((s) =>
      [...s.scenes]
        .sort((a, b) => a.start - b.start)
        .flatMap((c) =>
          scenePieces(c)
            .filter((pc) => pc.end - pc.start >= 0.3)
            .map((pc) => ({
              key: `${s.id}:${pc.id}`,
              src: s,
              clip: { ...c, ...pc },
              note: c.korean
                ? "한국어 글자"
                : c.excluded
                  ? textOnlyExclude(c.excluded)
                    ? "글자 있음"
                    : c.excluded
                  : c.still
                    ? "멈춘 화면"
                    : c.off
                      ? "뺀 장면"
                      : "",
            })),
        ),
    );
  const [picking, setPicking] = useState<number | null>(null);
  const hasVoice = project.scenes.some((s) => s.audioFile);

  async function plan() {
    // 지운 영상은 컷을 다시 짜면 풀린다 — 유료로 다시 지워야 하니 먼저 알린다 (메이 12/27)
    if (
      shop.cuts.some((c) => c.erasedFile) &&
      !window.confirm(
        "컷을 다시 짜면 Vmake로 지운 영상이 풀려서, 확정 뒤에 다시 지워야 해요(유료). 다시 짤까요?",
      )
    )
      return;
    setBusy("jumps");
    try {
      // 컷 짜기 전에: 아직 안 잰 소스는 장면마다 튀는 곳을 프레임마다 잰다(브라우저, 무료) → 컷은 튀는 곳 사이 조각만 쓴다
      // 글자 장면을 새로 쓰게 되면(메이 12/28) 아직 안 잰 장면만 다시 잰다
      for (const src of shop.sources.filter(
        (s) =>
          s.picked &&
          s.file &&
          s.status === "split" &&
          s.scenes.length &&
          (!s.jumpScanned ||
            s.scenes.some((c) => sceneUsable(c) && c.jumps === undefined)),
      )) {
        const usable = src.jumpScanned
          ? src.scenes.filter((c) => sceneUsable(c) && c.jumps === undefined)
          : src.scenes.filter(sceneUsable);
        const found = await findJumps(
          await fileOf(project.id, src.file!),
          usable.map((c) => [c.start, c.end] as [number, number]),
        ).catch(() => null);
        if (found)
          await editor.run(() =>
            api<{ project: Project }>(
              `/api/projects/${project.id}/shop/source-jumps`,
              {
                method: "POST",
                json: {
                  sourceId: src.id,
                  scenes: usable.map((c, k) => ({
                    id: c.id,
                    jumps: found[k]?.jumps ?? [],
                    still: (found[k]?.motion ?? 1) < STILL_MOTION,
                  })),
                },
              },
            ),
          );
      }
      setBusy("plan");
      const p = (
        await editor.run(() =>
          api<{ project: Project }>(`/api/projects/${project.id}/shop/cuts`, {
            method: "POST",
            json: {},
          }),
        )
      ).project;
      setBusy("jumps");
      await checkJumps(p);
      setBusy("continuous");
      await fixContinuous();
      setBusy("review");
      await reviewCuts();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  /**
   * 이어진 장면 찾기 (메이 12/28, 무료·브라우저): 옆 컷이 다른 파일이어도 원래 한 영상에서 바로 이어지면
   * (앞 컷 끝 화면이 뒤 컷 영상의 시작 바로 앞에 있거나, 뒤 컷 첫 화면이 앞 컷 영상의 끝 바로 뒤에 있으면) 뒤 컷을 바꾼다.
   */
  async function fixContinuous() {
    const latest =
      (
        await api<{ project: Project }>(`/api/projects/${project.id}`).catch(
          () => null,
        )
      )?.project ?? project;
    const sh = latest.shop!;
    const blobs = new Map<string, Blob>();
    const blobOf = async (sourceId: string) => {
      const src = sh.sources.find((x) => x.id === sourceId);
      if (!src?.file) return null;
      if (!blobs.has(sourceId))
        blobs.set(sourceId, await fileOf(latest.id, src.file));
      return blobs.get(sourceId)!;
    };
    const endOf = (c: (typeof sh.cuts)[number]) =>
      Math.min(c.clipEnd, c.clipStart + (c.end - c.start) * c.rate);
    const near = (t: number, dir: 1 | -1) =>
      Array.from({ length: 7 }, (_, k) => t + dir * k * 0.1);
    const list: number[] = [];
    // 이어진 장면이어도 이어진 덩어리 전체가 2.9초 미만이면 그대로 쓴다 (메이 12/28)
    let run = sh.cuts[0] ? sh.cuts[0].end - sh.cuts[0].start : 0;
    for (let i = 1; i < sh.cuts.length; i++) {
      const a = sh.cuts[i - 1];
      const b = sh.cuts[i];
      if (a.sourceId === b.sourceId || a.flip !== b.flip) {
        run = b.end - b.start;
        continue;
      }
      const fa = await blobOf(a.sourceId);
      const fb = await blobOf(b.sourceId);
      if (!fa || !fb) {
        run = b.end - b.start;
        continue;
      }
      try {
        const [aLast] = await tinyAt(fa, [endOf(a) - 0.05]);
        const [bFirst] = await tinyAt(fb, [b.clipStart + 0.05]);
        if (!aLast || !bFirst) {
          run = b.end - b.start;
          continue;
        }
        const beforeB = await tinyAt(fb, near(b.clipStart - 0.05, -1));
        const afterA = await tinyAt(fa, near(endOf(a) + 0.05, 1));
        const hit =
          beforeB.some((f) => f && tinySame(f, aLast) >= 93) ||
          afterA.some((f) => f && tinySame(f, bFirst) >= 93);
        if (hit && run + (b.end - b.start) >= CONTINUOUS_MAX_SEC) {
          list.push(i);
          run = 0;
          continue;
        }
        run = hit ? run + (b.end - b.start) : b.end - b.start;
        continue;
      } catch (error) {
        console.warn("continuous check", error);
      }
      run = b.end - b.start;
    }
    if (list.length)
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/continuous`,
          { method: "POST", json: { list } },
        ),
      );
  }
  /** 안 맞는 컷 검사 (메이 12/28): 컷마다 가운데 화면 한 장 → AI가 자막과 비교해 안 맞는 컷 + 바꿀 장면 추천 (약 3원) */
  async function reviewCuts() {
    const latest =
      (
        await api<{ project: Project }>(`/api/projects/${project.id}`).catch(
          () => null,
        )
      )?.project ?? project;
    const sh = latest.shop!;
    const frames: string[] = sh.cuts.map(() => "");
    const bySource = new Map<string, number[]>();
    sh.cuts.forEach((c, i) =>
      bySource.set(c.sourceId, [...(bySource.get(c.sourceId) ?? []), i]),
    );
    for (const [sourceId, idx] of bySource) {
      const src = sh.sources.find((x) => x.id === sourceId);
      if (!src?.file) continue;
      const times = idx.map((i) => {
        const c = sh.cuts[i];
        const end = Math.min(
          c.clipEnd,
          c.clipStart + (c.end - c.start) * c.rate,
        );
        return (c.clipStart + end) / 2;
      });
      const got = await framesAt(
        await fileOf(latest.id, src.file),
        times,
      ).catch(() => times.map(() => ""));
      idx.forEach((i, k) => (frames[i] = got[k] ?? ""));
    }
    await editor.run(() =>
      api<{ project: Project }>(
        `/api/projects/${project.id}/shop/review-cuts`,
        { method: "POST", json: { frames } },
      ),
    );
  }
  async function runReview() {
    setBusy("continuous");
    try {
      await fixContinuous();
      setBusy("review");
      await reviewCuts();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function applyAll() {
    const list = (shop.cutReview ?? []).filter((r) => r.suggest);
    for (const r of list) await setCut(r.index, r.suggest!);
  }
  const eraseList = eraseTargets(shop);
  const eraseLeft = eraseList.filter((t) => !shop.cuts[t.index]?.erasedFile);
  const eraseSec = eraseLeft.reduce((a, t) => a + t.sec, 0);
  async function erase() {
    setBusy("erase");
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/erase`, {
          method: "POST",
          json: {},
        }),
      );
      toast.success("글자를 지웠어요. 컷마다 눈으로 확인해 주세요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  /** 컷마다 쓰는 장면을 프레임마다 다시 봐서 튀는 곳을 찾고(브라우저, 무료) 서버가 피해서 옮긴다. */
  async function checkJumps(p: Project, only?: number, keepScenes = false) {
    const sh = p.shop!;
    const bySource = new Map<string, number[]>();
    sh.cuts.forEach((c, i) => {
      if (only !== undefined && i !== only) return;
      bySource.set(c.sourceId, [...(bySource.get(c.sourceId) ?? []), i]);
    });
    const list: Array<{ index: number; jumps: number[] }> = [];
    for (const [sourceId, idx] of bySource) {
      const src = sh.sources.find((x) => x.id === sourceId);
      if (!src?.file) continue;
      const ranges = idx.map((i) => {
        const sc = src.scenes.find(
          (x) => x.id === baseClipId(sh.cuts[i].clipId),
        );
        const b = sc
          ? clipBounds(sc, sh.cuts[i].clipId)
          : { start: sh.cuts[i].clipStart, end: sh.cuts[i].clipEnd };
        // 앞뒤 0.15초 더 본다: 컷 첫 프레임 바로 뒤의 튐은 범위 끝에 걸리면 못 잡았다 (메이 12/28 「14초 튀는 장면」)
        return [
          Math.max(0, Math.min(b.start, sh.cuts[i].clipStart) - 0.15),
          Math.max(b.end, sh.cuts[i].clipEnd) + 0.15,
        ] as [number, number];
      });
      try {
        const found = await findJumps(await fileOf(p.id, src.file), ranges);
        idx.forEach((i, k) =>
          list.push({ index: i, jumps: found[k]?.jumps ?? [] }),
        );
      } catch (error) {
        console.warn("jump check", error);
      }
    }
    return (
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${p.id}/shop/jumps`, {
          method: "POST",
          json: { list, keepScenes },
        }),
      )
    ).project;
  }
  async function cutJumps() {
    setBusy("jumpsAll");
    try {
      const before = JSON.stringify(
        project.shop!.cuts.map((c) => [
          c.sourceId,
          c.clipId,
          c.clipStart,
          c.clipEnd,
        ]),
      );
      const after = (await checkJumps(project, undefined, true)).shop;
      const changed = after
        ? after.cuts.filter(
            (c, i) =>
              JSON.stringify([c.sourceId, c.clipId, c.clipStart, c.clipEnd]) !==
              JSON.stringify(JSON.parse(before)[i]),
          ).length
        : 0;
      if (changed)
        toast.success(
          `컷 ${changed}개는 화면이 바뀌는 부분을 빼고 잘라냈어요.`,
        );
      else toast.success("튀는 장면이 없어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  const [trimming, setTrimming] = useState<{
    index: number;
    start: number;
    end: number;
  } | null>(null);
  // 되돌리기 (메이 12/28): 마지막으로 바꾼 컷의 전 구간
  const [trimUndo, setTrimUndo] = useState<{
    index: number;
    start: number;
    end: number;
  } | null>(null);
  async function undoTrim() {
    const u = trimUndo;
    if (!u) return;
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/cut-range`,
          {
            method: "POST",
            json: { index: u.index, clipStart: u.start, clipEnd: u.end },
          },
        ),
      );
      setTrimUndo(null);
      toast.success(`${u.index + 1}번 컷을 전 구간으로 되돌렸어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  function chainHeadOf(i: number) {
    let h = i;
    while (h > 0 && shop.cuts[h]?.joinPrev) h -= 1;
    return h;
  }
  function chainLabel(h: number) {
    let e = h + 1;
    while (e < shop.cuts.length && shop.cuts[e].joinPrev) e += 1;
    const sec = shop.cuts
      .slice(h, e)
      .reduce((t, x) => t + (x.end - x.start), 0);
    return e - h > 1
      ? `${h + 1}~${e}번 컷 (한 장면) · 자막 ${sec.toFixed(1)}초`
      : `${h + 1}번 컷 · 자막 ${sec.toFixed(1)}초`;
  }
  async function unjoinCut(index: number) {
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/unjoin-cut`,
          { method: "POST", json: { index } },
        ),
      );
      toast.success(`${index + 1}번 컷을 따로 고칠 수 있게 풀었어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  async function saveTrim() {
    const t = trimming;
    setTrimming(null);
    if (!t) return;
    const c = shop.cuts[t.index];
    if (
      c &&
      Math.abs(c.clipStart - t.start) < 0.01 &&
      Math.abs(c.clipEnd - t.end) < 0.01
    )
      return;
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/cut-range`,
          {
            method: "POST",
            json: { index: t.index, clipStart: t.start, clipEnd: t.end },
          },
        ),
      );
      if (c)
        setTrimUndo({ index: t.index, start: c.clipStart, end: c.clipEnd });
      toast.success(
        `${t.index + 1}번 컷 쓰는 구간을 바꿨어요.${shop.textMode === "vmake" ? " 글자 지우기를 이 컷만 다시 해 주세요." : ""}`,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  /** 컷 끌어서 순서 바꾸기 (메이 12/28) */
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [zoom, setZoom] = useState<ZoomClip | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  async function setFrame(
    index: number,
    zoom: number,
    panX: number,
    panY: number,
  ) {
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/cut-frame`,
          { method: "POST", json: { index, zoom, panX, panY } },
        ),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  /** 메이 12/29 「가로 화면 영상은 위아래가 안 맞는데 꽉 채우는 버튼」: 위아래 검은 띠가 있는 컷만 꽉 차게 확대 (브라우저, 무료) */
  /** 컷 하나의 띠를 재서 꽉 채우는 확대·위치 (브라우저, 무료). 띠가 없으면 null */
  async function fitFor(
    c: (typeof shop.cuts)[number],
    files?: Map<string, File>,
    soft = false,
  ) {
    const src = shop.sources.find((x) => x.id === c.sourceId);
    const erased = c.erasedFile && shop.textMode === "vmake";
    const rel = erased ? c.erasedFile! : src?.file;
    if (!rel) return null;
    const a = erased ? 0 : c.clipStart;
    const b = erased
      ? (c.erasedSec ?? c.clipEnd - c.clipStart)
      : Math.max(a + 0.2, c.clipEnd);
    let file = files?.get(rel);
    if (!file) {
      file = await fileOf(project.id, rel);
      files?.set(rel, file);
    }
    return fillFrameFor(
      file,
      [a + 0.1, (a + b) / 2, Math.max(a + 0.1, b - 0.15)],
      soft,
    ).catch(() => null);
  }
  /** 메이 12/29 「버튼 하나 누르면 화면에 꽉 차게」: 컷 하나만 바로 꽉 채우기 */
  async function fillOne(index: number) {
    const head = chainHeadOf(index);
    const c = shop.cuts[head];
    if (!c) return null;
    setBusy(`fill${head}`);
    try {
      const fit = await fitFor(c, undefined, true);
      if (!fit) {
        toast.success(
          `${head + 1}번 컷은 위아래에 빈 띠가 없어서 이미 꽉 차 있어요.`,
        );
        return null;
      }
      await setFrame(head, fit.zoom, fit.panX, fit.panY);
      toast.success(
        `${head + 1}번 컷을 꽉 채웠어요 (${Math.round(fit.zoom * 100)}%).`,
      );
      return fit;
    } catch (error) {
      toast.error(errorMessage(error));
      return null;
    } finally {
      setBusy("");
    }
  }
  /** 메이 12/29 「가로 화면 영상은 위아래가 안 맞는데 꽉 채우는 버튼」: 위아래 띠가 있는 컷만 꽉 차게 확대 (브라우저, 무료) */
  async function fillBars() {
    setBusy("fillBars");
    try {
      const files = new Map<string, File>();
      let done = 0;
      let kept = 0;
      for (let i = 0; i < shop.cuts.length; i++) {
        const c = shop.cuts[i];
        if (c.joinPrev) continue; // 묶음은 첫 컷 확대를 같이 쓴다
        if (c.zoom && c.zoom > 1.001) {
          kept++;
          continue; // 손으로 맞춘 건 그대로
        }
        const fit = await fitFor(c, files);
        if (!fit) continue;
        await setFrame(i, fit.zoom, fit.panX, fit.panY);
        done++;
      }
      if (done)
        toast.success(
          `컷 ${done}개의 위아래 빈 띠를 꽉 차게 채웠어요. 마음에 안 들면 그 컷의 %를 눌러 되돌리세요.${kept ? ` (직접 확대한 ${kept}개는 그대로 뒀어요)` : ""}`,
        );
      else
        toast.success(
          kept
            ? `위아래 빈 띠가 있는 컷이 없어요. (직접 확대한 ${kept}개는 그대로 뒀어요)`
            : "위아래 빈 띠가 있는 컷이 없어요.",
        );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function mergeCut(index: number) {
    setBusy(`c${index}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/merge-cut`,
          { method: "POST", json: { index } },
        ),
      );
      toast.success(`${index + 1}번과 ${index + 2}번 컷을 합쳤어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function splitCut(index: number, at: number) {
    setBusy(`c${index}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(
          `/api/projects/${project.id}/shop/split-cut`,
          { method: "POST", json: { index, at } },
        ),
      );
      toast.success(`${index + 1}번 컷을 둘로 나눴어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function moveCut(from: number, to: number) {
    setBusy(`c${to}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/move-cut`, {
          method: "POST",
          json: { from, to },
        }),
      );
      toast.success(`${from + 1}번 장면을 ${to + 1}번 자리로 옮겼어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function undoCut(index: number) {
    setBusy(`u${index}`);
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/shop/undo-cut`, {
          method: "POST",
          json: { index },
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function aiPickCut(index: number) {
    setBusy(`ai${index}`);
    try {
      const p = (
        await editor.run(() =>
          api<{ project: Project }>(
            `/api/projects/${project.id}/shop/ai-pick-cut`,
            { method: "POST", json: { index } },
          ),
        )
      ).project;
      await checkJumps(p, index, true);
      toast.success(
        `${index + 1}번 컷 장면을 바꿨어요. 마음에 안 들면 한 번 더 누르면 다른 장면으로 바꿔요.`,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  async function setCut(index: number, clip: string, flip?: boolean) {
    setBusy(`c${index}`);
    try {
      const p = (
        await editor.run(() =>
          api<{ project: Project }>(
            `/api/projects/${project.id}/shop/set-cut`,
            { method: "POST", json: { index, clip, flip } },
          ),
        )
      ).project;
      // 직접 고른 장면은 절대 다른 장면으로 바꾸지 않는다 (메이 12/28 「왜 4번에 영상이 안 바뀌냐」 — 점검이 바로 되돌렸다)
      await checkJumps(p, index, true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title={
            shop.cuts.length
              ? `초안 ${shop.draftNo} · 컷 ${shop.cuts.length}개`
              : "자막에 맞춰 컷 짜기"
          }
          description="자막에 맞춰 장면을 자동으로 넣어요."
          action={
            <Button
              variant="primary"
              loading={
                busy === "plan" ||
                busy === "jumps" ||
                busy === "continuous" ||
                busy === "review"
              }
              disabled={!hasVoice}
              onClick={() => void plan()}
            >
              {busy === "jumps"
                ? "튀는 곳 찾는 중"
                : busy === "continuous"
                  ? "이어진 장면 찾는 중"
                  : busy === "review"
                    ? "안 맞는 컷 찾는 중"
                    : shop.cuts.length
                      ? "처음부터 다시 짜기"
                      : "자동으로 짜기"}
            </Button>
          }
        />
        {!hasVoice ? (
          <p className="text-sm text-muted">
            먼저 3단계에서 나레이션을 만들어 주세요.
          </p>
        ) : null}
        <p className="text-xs text-faint">장면 고르기 약 3원(Gemini)</p>
        {shop.checks.length ? (
          <>
            {shop.checks.some((c) => noteCuts(c).length) ? (
              <p className="mt-3 text-sm text-danger">
                알림이 있는 컷 {new Set(shop.checks.flatMap(noteCuts)).size}개 —
                아래 해당 컷에 적어 두었어요.
              </p>
            ) : null}
            {shop.checks.some((c) => !noteCuts(c).length) ? (
              <ul className="mt-2 list-disc pl-5 text-sm text-danger">
                {shop.checks
                  .filter((c) => !noteCuts(c).length)
                  .map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
              </ul>
            ) : null}
          </>
        ) : shop.cuts.length ? (
          <p className="mt-3 text-sm text-success">규칙 검사 통과</p>
        ) : null}
      </Card>
      {shop.cuts.length ? (
        <Card>
          <SectionTitle
            title="안 맞는 컷 검사"
            description="자막과 안 맞는 컷을 찾아 바꿀 장면을 추천해요."
            action={
              <Button
                loading={busy === "review" || busy === "continuous"}
                disabled={Boolean(busy)}
                onClick={() => void runReview()}
              >
                {shop.cutReview ? "다시 검사" : "검사하기"} (약 3원)
              </Button>
            }
          />
          <div className="flex gap-1 overflow-x-auto pb-1">
            {shop.cuts.map((c, i) => {
              const src = shop.sources.find((s) => s.id === c.sourceId);
              const bad = shop.cutReview?.some((r) => r.index === i);
              return (
                <div
                  key={i}
                  className={cx(
                    "w-16 shrink-0 overflow-hidden rounded-lg border-2",
                    bad ? "border-danger" : "border-transparent",
                  )}
                  title={c.text}
                >
                  {src?.file ? (
                    <ClipThumb
                      src={projectFileUrl(project.id, src.file)}
                      from={c.clipStart}
                      to={Math.min(
                        c.clipEnd,
                        c.clipStart + (c.end - c.start) * c.rate,
                      )}
                      rate={c.rate}
                      flip={c.flip}
                      className="w-full"
                    />
                  ) : null}
                  <p className="truncate px-0.5 text-[10px] leading-tight">
                    <b>{i + 1}</b> {c.text}
                  </p>
                </div>
              );
            })}
          </div>
          {shop.cutReview === undefined ? null : shop.cutReview.length === 0 ? (
            <p className="mt-3 text-sm text-success">
              자막과 안 맞는 컷이 없어요.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              {shop.cutReview.map((r) => (
                <div
                  key={r.index}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/5 p-2 text-sm"
                >
                  <span className="font-semibold">{r.index + 1}번</span>
                  <span className="min-w-0 flex-1">
                    “{shop.cuts[r.index]?.text}” — {r.why}
                    {r.suggestDesc ? (
                      <span className="block text-xs text-muted">
                        추천 장면: {r.suggestDesc}
                      </span>
                    ) : (
                      <span className="block text-xs text-muted">
                        맞는 장면이 없어요. 아래 “이 장면 바꾸기”에서 골라
                        주세요.
                      </span>
                    )}
                  </span>
                  {r.suggest ? (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busy === `c${r.index}`}
                      disabled={Boolean(busy)}
                      onClick={() => void setCut(r.index, r.suggest!)}
                    >
                      추천대로 바꾸기
                    </Button>
                  ) : null}
                </div>
              ))}
              {shop.cutReview.filter((r) => r.suggest).length > 1 ? (
                <Button
                  className="self-end"
                  disabled={Boolean(busy)}
                  onClick={() => void applyAll()}
                >
                  추천대로 모두 바꾸기
                </Button>
              ) : null}
            </div>
          )}
        </Card>
      ) : null}
      {trimming && shop.cuts[trimming.index]
        ? (() => {
            const c = shop.cuts[trimming.index];
            const src = shop.sources.find((s) => s.id === c.sourceId);
            if (!src?.file) return null;
            const total = src.durationSec ?? Math.max(trimming.end, c.clipEnd);
            return (
              <ClipTrimSheet
                src={projectFileUrl(project.id, src.file)}
                poster={
                  src.coverFile ? projectFileUrl(project.id, src.coverFile) : ""
                }
                clipSec={total}
                start={trimming.start}
                end={trimming.end}
                trimmed
                noFull
                label={chainLabel(trimming.index)}
                onChange={(r) =>
                  setTrimming((t) =>
                    t
                      ? {
                          ...t,
                          ...(r.clipStartSec !== undefined
                            ? { start: r.clipStartSec }
                            : {}),
                          ...(r.clipEndSec !== undefined
                            ? { end: r.clipEndSec || total }
                            : {}),
                        }
                      : t,
                  )
                }
                onClose={() => void saveTrim()}
              />
            );
          })()
        : null}
      {shop.cuts.length ? (
        <Card>
          {zoom ? (
            <ClipZoom
              clip={zoom}
              onClose={() => setZoom(null)}
              onCommit={
                zoom.index !== undefined
                  ? (z, x, y) => void setFrame(zoom.index!, z, x, y)
                  : undefined
              }
              onFill={
                zoom.index !== undefined
                  ? () => fillOne(zoom.index!)
                  : undefined
              }
            />
          ) : null}
          <SectionTitle
            title="컷마다 장면"
            description="문장과 안 맞는 장면은 바꿔 주세요. ⠿ 를 끌면 순서 바꾸기 · 컷 사이에 마우스를 올리면 + 합치기 · 자막 글자 사이를 누르고 Enter 하면 나누기."
            action={
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === "fillBars"}
                  disabled={Boolean(busy)}
                  onClick={() => void fillBars()}
                  title="위아래가 검은 가로 화면 영상을 세로 화면에 꽉 차게 키워요 (무료)"
                >
                  {busy === "fillBars"
                    ? "검은 띠 찾는 중"
                    : "↕ 위아래 꽉 채우기"}
                </Button>
                {/* 메이 12/28 「컷 목록 제일 상단에, 컷마다 말고 전체 점검」: 모든 컷을 프레임마다 다시 봐서(브라우저, 무료) 튀는 곳을 피해 구간을 옮긴다 */}
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === "jumpsAll"}
                  disabled={Boolean(busy)}
                  onClick={() => void cutJumps()}
                >
                  {busy === "jumpsAll"
                    ? "전체 컷 점검 중"
                    : "✂ 튀는 장면 전체 점검"}
                </Button>
              </div>
            }
          />
          <ol className="flex flex-col gap-2">
            {shop.cuts.map((c, i) => {
              const src = shop.sources.find((s) => s.id === c.sourceId);
              return (
                <li
                  key={i}
                  onDragOver={(e) => {
                    if (dragFrom === null) return;
                    e.preventDefault();
                    if (dragOver !== i) setDragOver(i);
                  }}
                  onDragLeave={() => dragOver === i && setDragOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragFrom;
                    setDragFrom(null);
                    setDragOver(null);
                    if (from !== null && from !== i) void moveCut(from, i);
                  }}
                  className={cx(
                    "relative flex flex-wrap gap-3 rounded-xl border p-2 transition-colors",
                    dragOver === i && dragFrom !== i
                      ? "border-accent bg-accent/5"
                      : "border-line",
                    dragFrom === i && "opacity-40",
                  )}
                >
                  {/* 메이 12/28 「칸 사이에 마우스 올리면 더하기 버튼」 → 다음 컷과 합쳐 한 장면으로 길게 */}
                  {shop.cuts[i + 1] ? (
                    <div className="group absolute inset-x-0 -bottom-4 z-10 flex h-6 items-center justify-center">
                      <button
                        type="button"
                        onClick={() => void mergeCut(i)}
                        className="flex h-6 items-center gap-1 rounded-full bg-accent px-3 text-xs font-bold text-white opacity-25 shadow-md transition-opacity group-hover:opacity-100 focus:opacity-100"
                        title={`${i + 1}번과 ${i + 2}번 컷을 한 장면으로 이어요`}
                      >
                        + 합치기
                      </button>
                    </div>
                  ) : null}
                  <span
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(i));
                      setDragFrom(i);
                    }}
                    onDragEnd={() => {
                      setDragFrom(null);
                      setDragOver(null);
                    }}
                    title="끌어서 순서 바꾸기"
                    className="flex w-5 cursor-grab items-center justify-center self-stretch rounded text-lg text-muted select-none hover:bg-surface-2 active:cursor-grabbing"
                  >
                    ⠿
                  </span>
                  {c.erasedFile && shop.textMode === "vmake" ? (
                    <CutFrameThumb
                      src={projectFileUrl(project.id, c.erasedFile)}
                      from={0.05}
                      to={c.erasedSec ?? c.clipEnd - c.clipStart}
                      rate={c.rate}
                      flip={c.flip}
                      zoom={c.zoom ?? 1}
                      panX={c.panX ?? 0}
                      panY={c.panY ?? 0}
                      onCommit={(z, x, y) => void setFrame(i, z, x, y)}
                      onFill={() => void fillOne(i)}
                      filling={busy === `fill${chainHeadOf(i)}`}
                      onOpen={() =>
                        setZoom({
                          src: projectFileUrl(project.id, c.erasedFile!),
                          from: 0.05,
                          to: c.erasedSec ?? c.clipEnd - c.clipStart,
                          rate: c.rate,
                          flip: c.flip,
                          label: `${i + 1}번 · ${c.text}`,
                          index: i,
                          frame: c.zoom
                            ? { zoom: c.zoom, x: c.panX ?? 0, y: c.panY ?? 0 }
                            : undefined,
                        })
                      }
                    />
                  ) : src?.file ? (
                    <CutFrameThumb
                      src={projectFileUrl(project.id, src.file)}
                      from={c.clipStart}
                      to={Math.min(
                        c.clipEnd,
                        c.clipStart + (c.end - c.start) * c.rate,
                      )}
                      rate={c.rate}
                      flip={c.flip}
                      zoom={c.zoom ?? 1}
                      panX={c.panX ?? 0}
                      panY={c.panY ?? 0}
                      onCommit={(z, x, y) => void setFrame(i, z, x, y)}
                      onFill={() => void fillOne(i)}
                      filling={busy === `fill${chainHeadOf(i)}`}
                      onOpen={() =>
                        setZoom({
                          src: projectFileUrl(project.id, src.file!),
                          from: c.clipStart,
                          to: Math.min(
                            c.clipEnd,
                            c.clipStart + (c.end - c.start) * c.rate,
                          ),
                          rate: c.rate,
                          flip: c.flip,
                          label: `${i + 1}번 · ${c.text}`,
                          index: i,
                          frame: c.zoom
                            ? { zoom: c.zoom, x: c.panX ?? 0, y: c.panY ?? 0 }
                            : undefined,
                        })
                      }
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      <span className="tabular mr-2 text-xs text-muted">
                        {i + 1} · {(c.end - c.start).toFixed(1)}초
                        {c.rate < 1 ? ` · ${c.rate.toFixed(2)}배` : ""}
                      </span>
                      {/* 메이 12/28 「한 번에 길이 조정」: 문단이 바뀌는 곳을 합치면 한 장면 묶음 — 장면·구간·반전·확대는 묶음 첫 컷에서 */}
                      {c.joinPrev ? (
                        <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                          🔗 {i}번과 한 장면
                          <button
                            type="button"
                            className="underline opacity-70 hover:opacity-100"
                            onClick={() => void unjoinCut(i)}
                            title="묶음을 풀고 이 컷 장면을 따로 고쳐요"
                          >
                            풀기
                          </button>
                        </span>
                      ) : null}
                    </p>
                    {/* 메이 12/28 「나눌 때는 브루처럼 엔터」: 글자 사이를 누르고 Enter → 그 자리 가까운 자막 줄에서 컷을 둘로 */}
                    <input
                      value={c.text}
                      onChange={() => undefined}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        void splitCut(i, e.currentTarget.selectionStart ?? 0);
                      }}
                      title="나눌 자리를 누르고 Enter"
                      className="w-full cursor-text rounded border border-transparent bg-transparent px-0.5 text-sm font-semibold outline-none hover:border-line focus:border-accent"
                    />
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {
                        src?.scenes.find((x) => x.id === baseClipId(c.clipId))
                          ?.desc
                      }
                    </p>
                    {/* 메이 12/28 「알림을 위에 띄우는 게 아니고 해당 컷에 남겨 줘야지」 */}
                    {shop.checks
                      .filter((x) => noteCuts(x).includes(i + 1))
                      .map((x, k) => (
                        <p
                          key={k}
                          className="mt-1 rounded-md border border-danger/40 bg-danger/5 px-2 py-1 text-xs text-danger"
                        >
                          ⚠{" "}
                          {/^[\d·,\s]+번\s*컷\s*:/.test(x)
                            ? x.replace(/^[\d·,\s]+번\s*컷\s*:\s*/, "")
                            : x}
                        </p>
                      ))}
                    {c.joinPrev ? (
                      <p className="mt-1.5 text-xs text-muted">
                        장면·쓰는 구간·확대는 위 {chainHeadOf(i) + 1}번 컷에서
                        한 번에 바꿔요.
                      </p>
                    ) : (
                      <div className="mt-1.5 flex gap-2">
                        <Button
                          size="sm"
                          variant={picking === i ? "primary" : "secondary"}
                          loading={busy === `c${i}`}
                          onClick={() => setPicking(picking === i ? null : i)}
                        >
                          {picking === i ? "닫기" : "이 장면 바꾸기"}
                        </Button>
                        {/* 메이 12/28 「ai가 알아서 장면 바꿔 넣어주는 버튼」 */}
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busy === `ai${i}`}
                          disabled={Boolean(busy)}
                          onClick={() => void aiPickCut(i)}
                        >
                          🤖 AI로 바꾸기
                        </Button>
                        {c.prev ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={busy === `u${i}`}
                            disabled={Boolean(busy)}
                            onClick={() => void undoCut(i)}
                            title="바로 전 장면으로 돌아가요. 한 번 더 누르면 다시 지금 장면으로."
                          >
                            ↩ 되돌리기
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void setCut(i, `${c.sourceId}:${c.clipId}`, !c.flip)
                          }
                        >
                          좌우 반전
                        </Button>
                        {/* 메이 12/28 「장면 여기서 여기까지 쓰기」 */}
                        {src?.file ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setTrimming({
                                index: i,
                                start: c.clipStart,
                                end: c.clipEnd,
                              })
                            }
                          >
                            ✂ 쓰는 구간
                          </Button>
                        ) : null}
                        {trimUndo?.index === i ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void undoTrim()}
                          >
                            ↩ 되돌리기
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>
                  {picking === i ? (
                    <div className="mt-2 w-full basis-full">
                      <p className="mb-2 text-xs text-muted">
                        {
                          '마우스를 올리면 움직여요. 누르면 그 장면으로 바뀌어요. "짧음"은 자막보다 짧아서 원본 영상 앞뒤를 늘려 써요(늘린 뒤 "✂ 쓰는 구간"에서 고칠 수 있어요).'
                        }
                      </p>
                      <div className="grid max-h-[28rem] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6 lg:grid-cols-8">
                        {clips.map(({ key, src: s, clip, note }, ci) => {
                          const firstOfSource =
                            ci === 0 || clips[ci - 1].src.id !== s.id;
                          const len = clip.end - clip.start;
                          const short = len / (c.end - c.start) < MIN_SLOW_RATE;
                          const current = key === `${c.sourceId}:${c.clipId}`;
                          const usedIn = shop.cuts.flatMap((x, k) =>
                            k !== i && `${x.sourceId}:${x.clipId}` === key
                              ? [k + 1]
                              : [],
                          );
                          const usedAt = usedIn.length ? usedIn[0] - 1 : -1;
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={current || busy === `c${i}`}
                              onClick={() => {
                                setPicking(null);
                                void setCut(i, key);
                              }}
                              className={cx(
                                "overflow-hidden rounded-lg border text-left",
                                current
                                  ? "border-accent ring-2 ring-accent"
                                  : "border-line hover:border-accent",
                                short && "opacity-80",
                              )}
                              title={clip.desc}
                            >
                              {/* 메이 12/28 「흐림 처리한 곳에 크게 적어 줘, 몇 번에 썼는지」 */}
                              <span className="relative block">
                                <ClipThumb
                                  src={projectFileUrl(project.id, s.file!)}
                                  from={clip.start}
                                  to={clip.end}
                                  className="w-full"
                                />
                                {firstOfSource ? (
                                  <span className="pointer-events-none absolute top-1 left-1 rounded bg-black/70 px-1 text-[10px] font-bold text-white">
                                    영상{" "}
                                    {shop.sources
                                      .filter(
                                        (x) =>
                                          x.picked &&
                                          x.file &&
                                          !x.korean &&
                                          x.status === "split",
                                      )
                                      .findIndex((x) => x.id === s.id) + 1}
                                  </span>
                                ) : null}
                                {!current && !usedIn.length && note ? (
                                  <span className="pointer-events-none absolute right-0 bottom-0 left-0 bg-black/60 px-1 py-0.5 text-center text-[10px] font-semibold text-white">
                                    {note}
                                  </span>
                                ) : null}
                                {current || usedIn.length || short ? (
                                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 p-1 text-center text-sm leading-tight font-extrabold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                                    {current
                                      ? `지금 ${i + 1}번`
                                      : usedIn.length
                                        ? `${usedIn.join("·")}번에 씀`
                                        : "짧음 · 앞뒤 늘려 씀"}
                                  </span>
                                ) : null}
                              </span>
                              <span className="block p-1 text-[10px] leading-tight">
                                <span className="tabular text-muted">
                                  {clip.start.toFixed(1)}~{clip.end.toFixed(1)}
                                  초{" "}
                                </span>
                                {s.problem ? (
                                  <span className="text-danger">
                                    문제 장면 ·{" "}
                                  </span>
                                ) : null}
                                {usedAt >= 0 ? (
                                  <span className="text-warning">
                                    {usedAt + 1}번에 씀 ·{" "}
                                  </span>
                                ) : null}
                                {clip.desc.slice(0, 28)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Card>
      ) : null}
      {shop.cuts.length ? (
        <Card>
          <SectionTitle
            title="확정 · 원본 글자"
            description="확정하면 6단계에서 자막·썸네일 스타일을 골라요."
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="원본 영상 속 글자">
              <select
                className={inputClass}
                value={shop.textMode === "vmake" ? "vmake" : "keep"}
                onChange={(e) =>
                  setShop({ textMode: e.target.value as Shop["textMode"] })
                }
              >
                <option value="vmake">Vmake로 지우기 (유료)</option>
                <option value="keep">그대로 두기</option>
              </select>
            </Field>
            {shop.textMode === "vmake" && shop.confirmed ? (
              <div>
                {eraseLeft.length && !vmakeReady(settings) ? (
                  // 버튼이 꺼진 이유를 버튼 위 말풍선으로 (메이 12/31 수강생 「진행되는 건지 모르겠어요」)
                  <div
                    className="relative mb-3 rounded-lg bg-accent px-3 py-2 text-xs font-medium leading-snug text-white shadow-lg"
                    style={{ width: "max-content", maxWidth: 280 }}
                  >
                    설정에 Vmake 키(Key와 Secret 두 개)를 넣으셔야 버튼이
                    켜져요.
                    <span
                      className="absolute bg-accent"
                      style={{
                        top: "100%",
                        left: 24,
                        width: 10,
                        height: 10,
                        transform: "translateY(-5px) rotate(45deg)",
                      }}
                    />
                  </div>
                ) : null}
              <Button
                loading={busy === "erase"}
                disabled={
                  !eraseLeft.length || !vmakeReady(settings) || Boolean(busy)
                }
                onClick={() => void erase()}
              >
                {eraseLeft.length
                  ? `글자 있는 컷 ${eraseLeft.length}개 지우기 (약 ${eraseSec.toFixed(1)}초)`
                  : eraseList.length
                    ? "다 지웠어요"
                    : "지울 글자 없음"}
              </Button>
              </div>
            ) : null}
            <Button
              variant={shop.confirmed ? "secondary" : "primary"}
              // Vmake로 지울 글자가 남았으면 확정 뒤 이 자리에 머물러 지우기 버튼을 누르게 한다
              onClick={() =>
                setShop({
                  confirmed: !shop.confirmed,
                  ...(shop.confirmed ||
                  (shop.textMode === "vmake" && eraseLeft.length)
                    ? {}
                    : { step: "style" }),
                })
              }
            >
              {shop.confirmed ? "확정 풀기" : "이 초안으로 확정"}
            </Button>
          </div>
          {shop.textMode === "vmake" && !shop.confirmed && eraseLeft.length ? (
            <p className="mt-2 text-xs text-muted">
              글자 지우기(유료)는 컷을 다 고르고 확정한 뒤에 한 번만 해요.
              확정하면 지우기 버튼이 나와요.
            </p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

/* ---------------- 7. 완성 ---------------- */
function FinishStep({
  project,
  openEditor,
}: ShopStepProps & { openEditor: () => void }) {
  const shop = project.shop!;
  return (
    <div className="space-y-4">
      <Card>
        <SectionTitle
          title="완성"
          description="캡션·완성 영상 만들기·저장·휴대폰으로 받기는 편집기에서 해요."
        />
        {!shop.confirmed ? (
          <p className="mb-3 text-sm text-muted">
            5단계에서 초안을 확정하면 더 정확해요.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {/* 완성 영상 만들기(렌더링)는 편집기 안에 있어서 여기선 뺌 (메이 12/28) — 편집기를 닫았을 때 다시 여는 버튼만 */}
          <Button
            variant="primary"
            onClick={openEditor}
            disabled={!shop.cuts.length}
          >
            편집기 다시 열기
          </Button>
        </div>
        {/* 완성 영상은 오른쪽 미리보기에 이미 나와서 여기선 뺌 (메이 12/28 「영상이 두 개일 필요가 있나」) */}
      </Card>
    </div>
  );
}

/* ---------------- 7. 스타일 ---------------- */
/** 메이 12/28 스타일 단계(편집 다음): 설정 저장 → 자막·워터마크 → 썸네일 모양 (썸네일 문구는 뺌, 메이 12/28) */
function StyleStepShop({
  project,
  editor,
  videoProps,
}: ShopStepProps & { videoProps: VideoProps }) {
  const [phone] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches,
  );
  return (
    <div className="space-y-4">
      {/* 메이 12/28 「설정 저장을 제일 위로」 */}
      <ShopLookSaveCard project={project} editor={editor} />
      <SubtitleStyleCard
        project={project}
        editor={editor}
        sample={
          project.shop?.cuts[0]?.text.split(" ").slice(0, 2).join(" ") ||
          "바로 녹는 커피"
        }
        watermarkLabel="워터마크 (쇼핑 계정 인스타 아이디)"
        watermarkPlaceholder="@my_shop"
      />
      <Card>
        <SectionTitle
          title="썸네일 모양"
          description="디자인·글꼴·색·글자 조절을 골라요. 썸네일에 쓸 화면은 편집기에서 골라요."
        />
        <CoverStyleControls
          project={project}
          editor={editor}
          videoProps={videoProps}
          phone={phone}
        />
      </Card>
    </div>
  );
}

/**
 * 찾은 영상 썸네일. 메이 12/28·12/29 「썸네일 표시 안 돼」: 중국 썸네일 서버(p26-sign.douyinpic.com 등)가
 * 에러 없이 응답을 안 주고 멈출 때가 있어 onError 만으론 못 잡는다 → 4초 안에 안 뜨면 이미지 중계 서버로 바꾸고,
 * 그것도 안 되면 빈칸에 글자.
 */
type CoverStage = "direct" | "relay" | "site" | "fail";
const nextCoverStage = (s: CoverStage): CoverStage =>
  s === "direct" ? "relay" : s === "relay" ? "site" : "fail";

function CoverImg({ url, platform }: { url?: string; platform?: string }) {
  // 메이 12/29 「소스 고르기에 썸네일은 왜 못 불러온거야?」: 바로 받기가 느리고 이미지 중계(wsrv)도 일부 주소는 404 →
  // 마지막으로 사이트 서버가 그 영상 사이트 머리글(Referer)을 붙여 대신 받는다.
  const [stage, setStage] = useState<CoverStage>("direct");
  const [loaded, setLoaded] = useState(false);
  // 사이트 서버 길은 <img> 로 부르면 화면 안 서버로 가서 실패한다 → 화면 fetch 로 받아 그림 주소(blob)로 바꾼다.
  const [siteSrc, setSiteSrc] = useState("");
  useEffect(() => {
    if (stage !== "site" || !url) return;
    let alive = true;
    let made = "";
    fetch(
      `/api/shop-media?url=${encodeURIComponent(url)}${platform ? `&platform=${platform}` : ""}`,
    )
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        made = URL.createObjectURL(await r.blob());
        if (alive) setSiteSrc(made);
      })
      .catch(() => alive && setStage("fail"));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [stage, url, platform]);
  const src = !url
    ? ""
    : stage === "direct"
      ? url
      : stage === "relay"
        ? `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=360&output=jpg`
        : siteSrc;
  useEffect(() => {
    if (!url || loaded || stage === "fail") return;
    const t = setTimeout(
      () => setStage(nextCoverStage),
      stage === "direct" ? 4000 : 10000,
    );
    return () => clearTimeout(t);
  }, [url, loaded, stage]);
  if (stage === "site" && !siteSrc)
    return <div className="aspect-[9/16] w-full animate-pulse bg-surface-2" />;
  if (!url || stage === "fail")
    return (
      <div className="flex aspect-[9/16] w-full items-center justify-center bg-surface-2 p-2 text-center text-xs text-faint">
        {url ? '썸네일을 못 불러왔어요 · 아래 "원본"을 눌러 확인해 주세요' : ""}
      </div>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={stage}
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      className="aspect-[9/16] w-full bg-surface-2 object-cover"
      onLoad={() => setLoaded(true)}
      onError={() => setStage(nextCoverStage)}
    />
  );
}

/** 장면 미리보기: 마우스를 올리면 그 구간만 반복 재생(컷 속도대로), 떼면 처음 장면으로. */
/** 장면 나누기 (메이 12/28 「브루처럼 엔터 치면 나눠지게」): 장면만 반복 재생, Enter = 지금 위치에서 나누기 */
function SceneSplitter({
  src,
  start,
  end,
  busy,
  onSplit,
  onClose,
}: {
  src: string;
  start: number;
  end: number;
  busy: boolean;
  onSplit: (at: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(start);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const seek = (v: number) => {
    const x = Math.min(end, Math.max(start, v));
    if (ref.current) ref.current.currentTime = x;
    setT(x);
  };
  const ok = t > start + 0.1 && t < end - 0.1;
  return (
    <div
      ref={box}
      tabIndex={0}
      onKeyDown={(e) => {
        const v = ref.current;
        if (e.key === "Enter") {
          e.preventDefault();
          if (ok && !busy) onSplit(v?.currentTime ?? t);
        } else if (e.key === " ") {
          e.preventDefault();
          if (v?.paused) void v.play();
          else v?.pause();
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          v?.pause();
          seek((v?.currentTime ?? t) + (e.key === "ArrowLeft" ? -0.1 : 0.1));
        } else if (e.key === "Escape") onClose();
      }}
      className="mt-3 flex flex-wrap gap-3 rounded-xl border-2 border-accent bg-accent/5 p-3 outline-none"
    >
      <video
        ref={ref}
        src={`${src}#t=${start.toFixed(2)}`}
        muted
        playsInline
        autoPlay
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (v.currentTime >= end) {
            v.currentTime = start;
          }
          setT(v.currentTime);
        }}
        onClick={(e) => {
          const v = e.currentTarget;
          if (v.paused) void v.play();
          else v.pause();
        }}
        className="aspect-[9/16] w-40 rounded-lg bg-black object-cover"
      />
      <div className="flex min-w-[14rem] flex-1 flex-col gap-2">
        <p className="text-sm font-semibold">장면 나누기</p>
        <p className="text-xs text-muted">
          재생하다가 나눌 곳에서 <b className="text-ink">Enter</b>를 누르세요.
          Space = 멈춤/재생 · ←→ = 0.1초씩 · Esc = 닫기
        </p>
        <input
          type="range"
          min={start}
          max={end}
          step={0.01}
          value={t}
          onChange={(e) => {
            ref.current?.pause();
            seek(Number(e.target.value));
          }}
          className="w-full"
        />
        <p className="tabular text-sm">
          {(t - start).toFixed(1)}초 / {(end - start).toFixed(1)}초{" "}
          <span className="text-muted">(영상 {t.toFixed(2)}초)</span>
        </p>
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={!ok}
            loading={busy}
            onClick={() => onSplit(ref.current?.currentTime ?? t)}
          >
            여기서 나누기 (Enter)
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            닫기
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * 컷 화면 확대·위치 (메이 12/28 「비율 안 맞는 영상 — 확대 버튼이랑 왼쪽 이미지에서 드래그로 위치」).
 * 작은 화면을 끌면 위치가 옮겨지고(확대했을 때만), 그냥 누르면 크게 보기. 놓을 때 저장.
 */
function CutFrameThumb({
  src,
  from,
  to,
  rate,
  flip,
  zoom,
  panX,
  panY,
  onCommit,
  onOpen,
  onFill,
  filling,
}: {
  src: string;
  from: number;
  to: number;
  rate?: number;
  flip?: boolean;
  zoom: number;
  panX: number;
  panY: number;
  onCommit: (zoom: number, x: number, y: number) => void;
  onOpen: () => void;
  /** 메이 12/29 「버튼 하나 누르면 꽉 차게」 */
  onFill?: () => void;
  filling?: boolean;
}) {
  const [f, setF] = useState({ z: zoom, x: panX, y: panY });
  const [base, setBase] = useState({ zoom, panX, panY });
  if (base.zoom !== zoom || base.panX !== panX || base.panY !== panY) {
    setBase({ zoom, panX, panY });
    setF({ z: zoom, x: panX, y: panY });
  }
  const drag = useRef<{
    sx: number;
    sy: number;
    x: number;
    y: number;
    w: number;
    h: number;
    moved: boolean;
  } | null>(null);
  const lim = (z: number) => (z - 1) / 2;
  const clamp = (v: number, z: number) =>
    Math.min(lim(z), Math.max(-lim(z), v));
  const setZoom = (z: number) => {
    const nz = Math.round(Math.min(3.6, Math.max(1, z)) * 100) / 100;
    const next = { z: nz, x: clamp(f.x, nz), y: clamp(f.y, nz) };
    setF(next);
    onCommit(next.z, next.x, next.y);
  };
  const ref = useRef<HTMLVideoElement>(null);
  const transform =
    [
      f.z > 1.001
        ? `translate(${(f.x * 100).toFixed(2)}%, ${(f.y * 100).toFixed(2)}%) scale(${f.z})`
        : "",
      flip ? "scaleX(-1)" : "",
    ]
      .join(" ")
      .trim() || undefined;
  return (
    <div className="flex w-24 shrink-0 flex-col gap-1">
      <div
        className={cx(
          "relative aspect-[9/16] w-full touch-none overflow-hidden rounded-lg bg-black select-none",
          f.z > 1.001 ? "cursor-move" : "cursor-zoom-in",
        )}
        title={
          f.z > 1.001
            ? "끌어서 위치 옮기기 · 누르면 크게 보기"
            : "누르면 크게 보기"
        }
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = {
            sx: e.clientX,
            sy: e.clientY,
            x: f.x,
            y: f.y,
            w: r.width,
            h: r.height,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.sx;
          const dy = e.clientY - d.sy;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          if (!d.moved || f.z <= 1.001) return;
          setF((cur) => ({
            ...cur,
            x: clamp(d.x + dx / d.w, cur.z),
            y: clamp(d.y + dy / d.h, cur.z),
          }));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (!d) return;
          if (!d.moved) onOpen();
          else if (f.z > 1.001) onCommit(f.z, f.x, f.y);
        }}
        onMouseEnter={() => {
          const v = ref.current;
          if (!v) return;
          v.currentTime = from;
          v.playbackRate = rate ?? 1;
          void v.play().catch(() => undefined);
        }}
        onMouseLeave={() => {
          const v = ref.current;
          if (!v) return;
          v.pause();
          v.currentTime = from + 0.05;
        }}
      >
        <video
          ref={ref}
          src={`${src}#t=${Math.max(0, from + 0.05).toFixed(2)}`}
          preload="metadata"
          muted
          playsInline
          onTimeUpdate={(e) => {
            if (e.currentTarget.currentTime >= to)
              e.currentTarget.currentTime = from;
          }}
          style={{ transform }}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      </div>
      <div className="flex items-center justify-between gap-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => setZoom(f.z - 0.1)}
          disabled={f.z <= 1.001}
          className="h-6 w-6 rounded border border-line font-bold disabled:opacity-30"
          title="작게"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="tabular text-muted hover:text-accent"
          title="원래대로"
        >
          {Math.round(f.z * 100)}%
        </button>
        <button
          type="button"
          onClick={() => setZoom(f.z + 0.1)}
          disabled={f.z >= 3.6}
          className="h-6 w-6 rounded border border-line font-bold disabled:opacity-30"
          title="크게"
        >
          +
        </button>
      </div>
      {onFill ? (
        <button
          type="button"
          onClick={onFill}
          disabled={filling}
          className="rounded border border-accent/40 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/10 disabled:opacity-50"
          title="위아래 빈 띠가 화면 밖으로 나가게 꽉 채워요 (무료)"
        >
          {filling ? "찾는 중…" : "↕ 꽉 채우기"}
        </button>
      ) : null}
    </div>
  );
}

type ZoomClip = {
  src: string;
  from: number;
  to: number;
  rate?: number;
  flip?: boolean;
  label: string;
  frame?: { zoom: number; x: number; y: number };
  /** 편집 단계 컷 번호 — 있으면 크게 보기에서 확대·위치를 바꿀 수 있다 (메이 12/29 「화면 위치도 옮기게」) */
  index?: number;
};
/** 컷 영상 크게 보기 (메이 12/28 「왼쪽 영상을 누르면 크게 보이게」) — 그 컷 구간만 반복 재생, 바깥·Esc 로 닫기 */
function ClipZoom({
  clip,
  onClose,
  onCommit,
  onFill,
}: {
  clip: ZoomClip;
  onClose: () => void;
  onCommit?: (zoom: number, x: number, y: number) => void;
  onFill?: () => Promise<{ zoom: number; panX: number; panY: number } | null>;
}) {
  const [filling, setFilling] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const edit = Boolean(onCommit) && clip.index !== undefined;
  const [f, setF] = useState({
    z: clip.frame?.zoom ?? 1,
    x: clip.frame?.x ?? 0,
    y: clip.frame?.y ?? 0,
  });
  const lim = (z: number) => Math.min(1, (z - 1) / 2);
  const clamp = (v: number, z: number) =>
    Math.min(lim(z), Math.max(-lim(z), v));
  // 빨리 여러 번 눌러도 앞서 옮긴 자리에서 이어 옮기게 지금 값을 ref로 본다
  const cur = useRef(f);
  const step = (dz: number, dx: number, dy: number) =>
    put(cur.current.z + dz, cur.current.x + dx, cur.current.y + dy);
  const put = (z: number, x: number, y: number) => {
    const nz = Math.round(Math.min(3.6, Math.max(1, z)) * 100) / 100;
    const next = { z: nz, x: clamp(x, nz), y: clamp(y, nz) };
    cur.current = next;
    setF(next);
    onCommit?.(next.z, next.x, next.y);
  };
  const drag = useRef<{
    sx: number;
    sy: number;
    x: number;
    y: number;
    w: number;
    h: number;
    moved: boolean;
  } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // 메이 12/29: 카드 안에 그리면 위 메뉴에 가려져서 화면 맨 위(body)에 띄운다
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-full flex-col items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={cx(
            "relative aspect-[9/16] h-[80vh] max-w-full touch-none overflow-hidden rounded-xl bg-black select-none",
            edit && f.z > 1.001 && "cursor-move",
          )}
          onPointerDown={(e) => {
            if (!edit) return;
            const r = e.currentTarget.getBoundingClientRect();
            drag.current = {
              sx: e.clientX,
              sy: e.clientY,
              x: f.x,
              y: f.y,
              w: r.width,
              h: r.height,
              moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || f.z <= 1.001) return;
            const dx = e.clientX - d.sx;
            const dy = e.clientY - d.sy;
            if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
            const next = {
              ...cur.current,
              x: clamp(d.x + dx / d.w, cur.current.z),
              y: clamp(d.y + dy / d.h, cur.current.z),
            };
            cur.current = next;
            setF(next);
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (d?.moved && cur.current.z > 1.001)
              onCommit?.(cur.current.z, cur.current.x, cur.current.y);
          }}
        >
          <video
            ref={ref}
            src={`${clip.src}#t=${clip.from.toFixed(2)}`}
            muted
            playsInline
            autoPlay
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = clip.from;
              e.currentTarget.playbackRate = clip.rate ?? 1;
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.currentTime >= clip.to) v.currentTime = clip.from;
            }}
            style={{
              transform:
                [
                  f.z > 1.001
                    ? `translate(${f.x * 100}%, ${f.y * 100}%) scale(${f.z})`
                    : "",
                  clip.flip ? "scaleX(-1)" : "",
                ]
                  .join(" ")
                  .trim() || undefined,
            }}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        </div>
        {edit ? (
          <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-white">
            <button
              type="button"
              onClick={() => step(-0.1, 0, 0)}
              disabled={f.z <= 1.001}
              className="h-8 w-8 rounded-full bg-white/15 font-bold disabled:opacity-30"
              title="작게"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => put(1, 0, 0)}
              className="tabular min-w-14 rounded-full bg-white/15 px-2 py-1"
              title="원래대로"
            >
              {Math.round(f.z * 100)}%
            </button>
            <button
              type="button"
              onClick={() => step(0.1, 0, 0)}
              disabled={f.z >= 3.6}
              className="h-8 w-8 rounded-full bg-white/15 font-bold disabled:opacity-30"
              title="크게"
            >
              +
            </button>
            {(
              [
                ["←", 0.05, 0],
                ["→", -0.05, 0],
                ["↑", 0, 0.05],
                ["↓", 0, -0.05],
              ] as const
            ).map(([t, dx, dy]) => (
              <button
                key={t}
                type="button"
                onClick={() => step(0, dx, dy)}
                disabled={f.z <= 1.001}
                className="h-8 w-8 rounded-full bg-white/15 font-bold disabled:opacity-30"
                title={`화면을 ${t === "←" ? "왼쪽" : t === "→" ? "오른쪽" : t === "↑" ? "위" : "아래"} 부분이 보이게`}
              >
                {t}
              </button>
            ))}
            {onFill ? (
              <button
                type="button"
                disabled={filling}
                onClick={() => {
                  setFilling(true);
                  void onFill()
                    .then((fit) => {
                      if (!fit) return;
                      const next = { z: fit.zoom, x: fit.panX, y: fit.panY };
                      cur.current = next;
                      setF(next);
                    })
                    .finally(() => setFilling(false));
                }}
                className="rounded-full bg-accent px-3 py-1 font-semibold text-white disabled:opacity-50"
              >
                {filling ? "찾는 중…" : "↕ 꽉 채우기"}
              </button>
            ) : null}
            <span className="w-full text-center text-xs text-white/70">
              {f.z > 1.001
                ? "화면을 끌거나 화살표로 보이는 곳을 옮겨요."
                : "↕ 꽉 채우기나 + 로 키우면 위치를 옮길 수 있어요."}
            </span>
          </div>
        ) : null}
        <p className="max-w-md text-center text-sm font-semibold text-white">
          {clip.label}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-white/90 px-4 py-1 text-sm font-semibold text-ink"
        >
          닫기
        </button>
      </div>
    </div>,
    document.body,
  );
}

function ClipThumb({
  src,
  from,
  to,
  rate = 1,
  flip,
  className,
  onOpen,
}: {
  src: string;
  from: number;
  to: number;
  rate?: number;
  flip?: boolean;
  className?: string;
  onOpen?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <video
      onClick={onOpen}
      title={onOpen ? "누르면 크게 보여요" : undefined}
      ref={ref}
      src={`${src}#t=${Math.max(0, from + 0.05).toFixed(2)}`}
      preload="metadata"
      muted
      playsInline
      onMouseEnter={() => {
        const v = ref.current;
        if (!v) return;
        v.currentTime = from;
        v.playbackRate = rate;
        void v.play().catch(() => undefined);
      }}
      onMouseLeave={() => {
        const v = ref.current;
        if (!v) return;
        v.pause();
        v.currentTime = from + 0.05;
      }}
      onTimeUpdate={() => {
        const v = ref.current;
        if (v && v.currentTime >= to) v.currentTime = from;
      }}
      className={cx(
        "aspect-[9/16] shrink-0 rounded-lg bg-black object-cover",
        flip && "-scale-x-100",
        onOpen && "cursor-zoom-in",
        className,
      )}
    />
  );
}

/** 대본 틀 이름을 쉬운 말로 (메이 12/28 「T15 해설자 가격 선언(가격 없는 꼴) 문구가 이상하다」) — 번호·괄호는 안 보여 줌 */
const FORMULA_LABELS: Record<number, string> = {
  1: "결과부터 보여 주기",
  2: "남의 반응 뒤집기",
  3: "보고 놀란 이야기",
  4: "대화 한마디로 시작",
  5: "고민 해결",
  6: "이런 분께 추천",
  7: "가격 대비 만족",
  8: "한 줄로 딱 정의",
  9: "결정적 기능 하나",
  10: "진작 살걸",
  11: "의심했다가 반전",
  12: "선물·가족 반응",
  13: "손해 피한 이야기",
  14: "해외 사용법",
  15: "설명하듯 소개",
  16: "비법 레시피",
  17: "가족 이야기",
  18: "전문가 추천",
};
function formulaLabel(formula: string): string {
  const n = Number(/T(\d+)/.exec(formula)?.[1]);
  return (
    FORMULA_LABELS[n] ??
    formula
      .replace(/T\d+(~T\d+)?\s*/, "")
      .replace(/\s*\([^)]*\)/g, "")
      .trim()
  );
}

/** 말하는 사람 = 성별만 (메이 12/28 「말투 빼고 성별만」 — 말투는 채널 대본을 따른다) */
const SPEAKER_GENDERS = ["여성", "남성"] as const;

function SpeakerPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const gender = /남성/.test(value) ? "남성" : "여성";
  return (
    <Field label="말하는 사람">
      <div className="flex flex-wrap gap-1.5">
        {SPEAKER_GENDERS.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => onChange(g)}
            className={cx(
              "rounded-full border px-4 py-1.5 text-sm",
              gender === g
                ? "border-accent bg-accent text-white"
                : "border-line bg-surface hover:border-accent",
            )}
          >
            {g}
          </button>
        ))}
      </div>
    </Field>
  );
}

/** 나레이션 카드에 보이는 지금 목소리 (목록에 없으면 회사 이름 + 직접 넣은 ID) */
function voiceInfo(voice: Project["voice"]): {
  name: string;
  tone: string;
  gender: "female" | "male";
} {
  const lists: Record<
    string,
    ReadonlyArray<{
      id: string;
      name: string;
      tone: string;
      gender: "female" | "male";
    }>
  > = {
    elevenlabs: ELEVENLABS_VOICES,
    fishaudio: FISHAUDIO_VOICES,
    gemini: GEMINI_VOICES,
    typecast: TYPECAST_VOICES,
  };
  const company = {
    none: "나레이션 없음",
    elevenlabs: "ElevenLabs",
    fishaudio: "Fish Audio",
    gemini: "Gemini",
    typecast: "Typecast",
    openai: "OpenAI",
  }[voice.provider];
  const hit = lists[voice.provider]?.find((v) => v.id === voice.voiceId);
  if (hit)
    return {
      name: hit.name,
      tone: `${company} · ${hit.tone}`,
      gender: hit.gender,
    };
  return {
    name: voice.voiceId || company,
    tone: `${company} · 직접 입력한 목소리`,
    gender: "female",
  };
}
