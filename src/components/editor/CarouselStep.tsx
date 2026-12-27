"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { toast } from "@/components/toast";
import { Button, Card, cx, inputClass, SectionTitle } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { saveBlob, saveMany } from "@/lib/client/save-file";
import { PhoneSendButton } from "./PhoneSendButton";
import { makeZip } from "@/lib/zip";
import { themeFor } from "@/remotion/theme";
import { blankSlide, videoSlideSec, carouselSig, CLIP_ASPECT, fitCharsFor, logoPlaceFor, coverBox, CAROUSEL_LINE_MAX, CAROUSEL_SIZES, slidesFromScript } from "@/lib/carousel";
import { clipSecFromFile } from "@/lib/video/props";
import { FONT_CHOICES } from "@/remotion/font-choices";
import { MAY_CAROUSEL_LOOK, type CarouselLook, type CarouselSlideData, type CarouselText, type Project } from "@/lib/types";
import type { MaskedSettings } from "@/lib/settings-view";
import { announceSettingsSaved } from "@/components/settings/SettingsDialog";
import type { CarouselCardProps } from "@/remotion/CarouselCard";
import { PanZoomPad } from "./PanZoomPad";
import type { StepProps } from "./useProjectEditor";

const CardPlayer = dynamic(() => import("./CarouselCardPlayer"), {
  ssr: false,
  loading: () => <div className="aspect-[3/4] w-full animate-pulse rounded-xl bg-surface-2" />,
});

const MEDIA_LABELS: Record<CarouselSlideData["media"], string> = { image: "사진", frame: "클립 한 순간", video: "영상 장" };
const POLL_MS = 2000;
const TEXT_DEFAULTS: CarouselText = { font: "paperlogy", textScale: 1, textWidth: 1, tracking: -0.03, leading: 1.28, glow: 1, stroke: 4 };

/**
 * 캐러셀 탭 (메이 12/22): 릴스 대본·사진·클립으로 여러 장 게시물을 따로 만든다.
 * 장마다 사진/클립 고르기 → 문구 A·B·C 고르기(직접 고쳐도 됨) → 글자 높이·자르는 높이 → 저장.
 */
export function CarouselStep({ project, editor }: StepProps) {
  const { carousel } = project;
  const size = CAROUSEL_SIZES[carousel.ratio];
  const [busy, setBusy] = useState<"" | "copy" | "render" | "zip" | "reset">("");
  const [picking, setPicking] = useState<string | null>(null);
  const [textTab, setTextTab] = useState<"coverText" | "bodyText">("coverText");
  const textOf = (cover: boolean): CarouselText => ({ ...TEXT_DEFAULTS, ...(cover ? carousel.coverText : carousel.bodyText) });
  const editText = (patch: Partial<CarouselText>) =>
    editor.change("carousel", (c) => ({ ...c, [textTab]: { ...TEXT_DEFAULTS, ...c[textTab], ...patch } }));
  const text = textOf(textTab === "coverText");
  const [lookBusy, setLookBusy] = useState<"save" | "load" | null>(null);
  // 메이 12/22 「지금 설정 저장하기해서 매번 다시 불러오게」: 모양(비율·강조색·로고·표지/본문 글자)만 저장, 새 프로젝트는 이걸로 시작.
  const lookOf = (c: typeof carousel): CarouselLook => ({
    ratio: c.ratio,
    accent: c.accent,
    showLogo: c.showLogo,
    logoX: c.logoX,
    logoY: c.logoY,
    logoScale: c.logoScale,
    // 1장(표지)에서 고른 글자 높이
    coverTextY: c.slides.find((s) => s.cover)?.textY ?? c.coverTextY ?? 0.2,
    // 2장(첫 본문 장)에서 고른 글자 높이
    bodyTextY: c.slides.find((s) => !s.cover)?.textY ?? c.bodyTextY ?? 0.2,
    coverText: { ...TEXT_DEFAULTS, ...c.coverText },
    bodyText: { ...TEXT_DEFAULTS, ...{ textScale: 0.8 }, ...c.bodyText },
  });
  async function saveLook() {
    setLookBusy("save");
    try {
      const { settings: next } = await api<{ settings: MaskedSettings }>("/api/settings", {
        method: "PUT",
        json: { carouselDefaults: lookOf(carousel) },
      });
      announceSettingsSaved(next);
      toast.success("캐러셀 설정을 저장했어요. 새 프로젝트는 이 설정으로 시작해요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLookBusy(null);
    }
  }
  async function loadLook() {
    setLookBusy("load");
    try {
      const { settings } = await api<{ settings: MaskedSettings }>("/api/settings");
      // 저장한 설정이 없으면(웹판 처음 등) 메이 기본 설정을 불러온다 (메이 12/22)
      const look: CarouselLook = settings.carouselDefaults ?? MAY_CAROUSEL_LOOK;
      editor.change("carousel", (c) => ({
        ...c,
        ...look,
        slides: c.slides.map((s) => {
          const y = s.cover ? look.coverTextY : look.bodyTextY;
          return y === undefined ? s : { ...s, textY: y };
        }),
      }));
      toast.success("저장한 캐러셀 설정을 불러왔어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLookBusy(null);
    }
  }
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const file = (f: string, v?: string) => projectFileUrl(project.id, f, v);

  const setSlides = (fn: (slides: CarouselSlideData[]) => CarouselSlideData[]) =>
    editor.change("carousel", (c) => ({ ...c, slides: fn(c.slides) }));
  const patchSlide = (id: string, patch: Partial<CarouselSlideData>) =>
    setSlides((slides) => slides.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (index: number, by: number) =>
    setSlides((slides) => {
      const next = [...slides];
      const [s] = next.splice(index, 1);
      next.splice(Math.max(0, Math.min(next.length, index + by)), 0, s);
      return next;
    });

  // 저장 렌더가 도는 동안 서버 상태를 받아온다
  const rendering = carousel.status === "rendering";
  // 메이 12/22 「캡션·고정 댓글은 기본으로 릴스 캡션 가져와」: 비어 있으면 릴스 것으로 채운다.
  const reelCaption = project.copy.caption;
  const reelPinned = project.copy.pinnedComment;
  useEffect(() => {
    if ((carousel.caption || !reelCaption) && (carousel.pinnedComment || !reelPinned)) return;
    editor.change("carousel", (c) => ({
      ...c,
      caption: c.caption || reelCaption,
      pinnedComment: c.pinnedComment || reelPinned,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the reel copy or an empty field changes
  }, [reelCaption, reelPinned, carousel.caption === "", carousel.pinnedComment === ""]);

  useEffect(() => {
    if (!rendering) return;
    const timer = setInterval(() => {
      void editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}`)).catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [rendering, editor, project.id]);

  function fillFromScript() {
    if (carousel.slides.length && !window.confirm("지금 장들을 지우고 대본에서 다시 채울까요?")) return;
    editor.change("carousel", (c) => ({ ...c, slides: slidesFromScript(project) }));
  }

  const [rewriting, setRewriting] = useState<string | null>(null);
  async function rewriteSlide(slideId: string) {
    setRewriting(slideId);
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/carousel/copy`, { method: "POST", json: { slideId } }));
      toast.success("이 장 문구 후보를 새로 썼어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRewriting(null);
    }
  }

  async function makeOptions() {
    setBusy("copy");
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/carousel/copy`, { method: "POST" }));
      toast.success("장마다 문구 후보 A·B·C를 만들었어요. 골라 주세요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  // 메이 12/22 「처음엔 아무것도 안 나오니 캐러셀 만들기 버튼 하나」: 대본으로 장 채우기 + AI 문구 후보까지 한 번에.
  async function start() {
    // 저장해 둔 캐러셀 설정(글자·로고·글자 높이)을 먼저 입힌 뒤 장을 채운다
    const look = await api<{ settings: MaskedSettings }>("/api/settings")
      .then((r) => r.settings.carouselDefaults ?? MAY_CAROUSEL_LOOK)
      .catch(() => MAY_CAROUSEL_LOOK);
    editor.change("carousel", (c) => {
      const next = { ...c, ...(look ?? {}) };
      return { ...next, slides: slidesFromScript({ ...project, carousel: next }) };
    });
    await makeOptions();
  }

  // 메이 12/22 「생성된 캐러셀 내역을 없앨 수 있어? 처음 생성하는 것처럼」
  async function resetAll() {
    if (!window.confirm("만든 캐러셀 장·문구·캡션·저장 결과를 모두 지우고 처음 상태로 돌릴까요? (글자·로고 설정은 그대로예요)")) return;
    setBusy("reset");
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/carousel`, { method: "DELETE" }));
      toast.success("캐러셀을 처음 상태로 돌렸어요. 「캐러셀 만들기 시작」을 누르면 새로 만들어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  async function render() {
    setBusy("render");
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/carousel`, { method: "POST" }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  // 장 파일 + 캡션.txt 읽어 오기
  async function collectFiles() {
    const base = (project.product.name || project.title).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40) || "carousel";
    const items: { name: string; blob: Blob }[] = [];
    for (const f of carousel.files) {
      const res = await fetch(file(f, carousel.renderedAt));
      if (!res.ok) throw new Error(`${f.split("/").pop()} 을(를) 읽지 못했어요 (${res.status}).`);
      items.push({ name: `${base}_${f.split("/").pop()}`, blob: await res.blob() });
    }
    const text = [carousel.caption.trim(), carousel.pinnedComment.trim() ? `\n\n[고정 댓글]\n${carousel.pinnedComment.trim()}` : ""].join("");
    return { base, items, text };
  }

  // 메이 12/22 「하나씩 눌러야 하는데 한번에」: 휴대폰은 공유 시트 한 번(사진첩 저장), 컴퓨터는 폴더 한 번 고르기.
  async function saveAll() {
    setBusy("zip");
    try {
      // 내 컴퓨터에서 연 메이스튜디오: 저장 창 없이 폴더 하나에 바로 (메이 12/22 「하나하나 받아지는 게 불편」)
      // 웹사이트판은 서버가 없어 폴더 바로 저장을 못 한다 → 아래 saveMany (폴더 한 번 고르기·휴대폰 공유)
      if (process.env.NEXT_PUBLIC_MAYSTUDIO_WEB !== "1" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
        const r = await api<{ dir: string; count: number }>(`/api/projects/${project.id}/carousel/export`, { method: "POST" });
        toast.success(`${r.count}장 + 캡션을 저장하고 폴더를 열었어요: ${r.dir.replace(/^.*\/Downloads\//, "다운로드/")}`);
        return;
      }
      const { items, text, base } = await collectFiles();
      const phone = window.matchMedia("(pointer: coarse)").matches;
      // 사진첩 공유엔 txt 를 섞지 않는다 (사진 저장 메뉴가 사라짐)
      const all = phone || !text.trim() ? items : [...items, { name: `${base}_캡션.txt`, blob: new Blob([text], { type: "text/plain" }) }];
      const how = await saveMany(all);
      if (how === "folder") toast.success(`${all.length}개 파일을 고른 폴더에 저장했어요.`);
      else if (how === "download") toast.success(`${all.length}개 파일을 내려받았어요.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function saveZip() {
    setBusy("zip");
    try {
      const { items, text, base } = await collectFiles();
      const entries = await Promise.all(items.map(async (it) => ({ name: it.name, data: new Uint8Array(await it.blob.arrayBuffer()) })));
      if (text.trim()) entries.push({ name: "캡션.txt", data: new TextEncoder().encode(text) });
      await saveBlob(new Blob([makeZip(entries)], { type: "application/zip" }), `${base}_캐러셀.zip`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy("");
    }
  }


  const cardProps = (slide: CarouselSlideData): CarouselCardProps => {
    const asset = slide.assetId ? assets.get(slide.assetId) : undefined;
    return {
      imageSrc: asset ? file(asset.file) : null,
      videoSrc: asset?.videoFile ? file(asset.videoFile) : null,
      media: asset?.videoFile ? slide.media : "image",
      clipAt: slide.clipAt,
      lines: slide.lines,
      textY: slide.textY,
      focusY: slide.focusY,
      zoom: slide.zoom ?? 1,
      focusX: slide.focusX ?? 0.5,
      imageAspect: asset?.width && asset.height ? asset.width / asset.height : undefined,
      cover: slide.cover,
      accent: carousel.accent,
      logoSrc: carousel.showLogo !== false && project.style.logoFile ? file(project.style.logoFile) : null,
      logoScale: project.style.logoScale,
      logoBox: { x: carousel.logoX ?? 80, y: carousel.logoY ?? 100, scale: carousel.logoScale ?? 1 },
      logoPlace: logoPlaceFor(project.style, themeFor(project.style).overlay === "corner"),
      showAdLabel: project.style.showAdLabel,
      ...textOf(slide.cover),
      fitChars: fitCharsFor(carousel.slides, slide.cover),
      glowColor: "#000000",
      strokeColor: "#000000",
    };
  };

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <SectionTitle
          title={
            // 메이 12/22: 문구·자막 초기화로 헷갈리지 않게 「캐러셀」 제목 옆에 둔다
            <span className="flex flex-wrap items-center gap-2">
              캐러셀
              {carousel.slides.length || carousel.files.length ? (
                <Button size="sm" variant="danger" onClick={() => void resetAll()} loading={busy === "reset"} disabled={busy !== ""}>
                  캐러셀 처음부터 다시
                </Button>
              ) : null}
            </span>
          }
          description="릴스 대본·사진·클립으로 여러 장 게시물을 따로 만들어요. 장마다 문구를 고르고 글자 높이를 맞춘 뒤 저장하세요."
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => void loadLook()} loading={lookBusy === "load"} disabled={lookBusy !== null}>
                설정 불러오기
              </Button>
              <Button variant="ghost" onClick={() => void saveLook()} loading={lookBusy === "save"} disabled={lookBusy !== null}>
                설정 저장
              </Button>
              <Button onClick={fillFromScript} disabled={!project.scenes.length}>
                대본에서 채우기
              </Button>
              <Button variant="primary" onClick={() => void makeOptions()} loading={busy === "copy"} disabled={!carousel.slides.length}>
                AI 문구 후보 A·B·C
              </Button>
            </div>
          }
        />
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            비율
            <select
              className={cx(inputClass, "w-auto")}
              value={carousel.ratio}
              onChange={(e) => editor.change("carousel", (c) => ({ ...c, ratio: e.target.value as typeof c.ratio }))}
            >
              <option value="3:4">3:4 (1080×1440, 기본)</option>
              <option value="4:5">4:5 (1080×1350)</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            강조색
            <input
              type="color"
              value={carousel.accent}
              onChange={(e) => editor.change("carousel", (c) => ({ ...c, accent: e.target.value }))}
            />
            <span className="text-xs text-faint">표지 마지막 줄</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={carousel.showLogo !== false}
              disabled={!project.style.logoFile}
              onChange={(e) => editor.change("carousel", (c) => ({ ...c, showLogo: e.target.checked }))}
            />
            채널 로고 넣기
            {!project.style.logoFile ? <span className="text-xs text-faint">(스타일에서 로고를 올리면 켜져요)</span> : null}
          </label>
          {carousel.showLogo && project.style.logoFile ? (
            <>
              {(
                [
                  ["logoScale", "로고 크기", 0.2, 1.5, 0.05, MAY_CAROUSEL_LOOK.logoScale, (v: number) => `${Math.round(v * 100)}%`],
                  ["logoX", "로고 좌우", 0, 1080, 5, 80, (v: number) => `${v}`],
                  ["logoY", "로고 상하", 0, size.height, 5, 100, (v: number) => `${v}`],
                ] as const
              ).map(([key, label, min, max, step, def, fmt]) => {
                const value = carousel[key] ?? def;
                return (
                  <label key={key} className="flex items-center gap-2">
                    {label}
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={value}
                      onChange={(e) => editor.change("carousel", (c) => ({ ...c, [key]: Number(e.target.value) }))}
                      onDoubleClick={() => editor.change("carousel", (c) => ({ ...c, [key]: def }))}
                      className="w-24"
                    />
                    <span className="w-10 text-xs text-muted">{fmt(value)}</span>
                  </label>
                );
              })}
            </>
          ) : null}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-4 text-sm">
          <div className="flex overflow-hidden rounded-lg border border-line text-xs font-semibold">
            {(
              [
                ["coverText", "표지 글자"],
                ["bodyText", "본문 글자"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTextTab(k)}
                className={cx("px-3 py-1.5", textTab === k ? "bg-accent text-white" : "bg-surface text-muted hover:text-fg")}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2">
            글자체
            <select
              className={cx(inputClass, "w-auto")}
              value={text.font}
              onChange={(e) => editText({ font: e.target.value })}
            >
              {FONT_CHOICES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} · {f.mood}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              ["textScale", "크기", 0.5, 1.8, 0.05, 1, (v: number) => `${Math.round(v * 100)}%`],
              ["textWidth", "장평", 0.6, 1.4, 0.02, 1, (v: number) => `${Math.round(v * 100)}%`],
              ["tracking", "자간", -0.15, 0.3, 0.01, -0.03, (v: number) => `${Math.round(v * 100)}`],
              ["leading", "줄간격", 0.9, 2, 0.02, 1.28, (v: number) => v.toFixed(2)],
              ["glow", "글로우", 0, 3, 0.05, 1, (v: number) => `${Math.round(v * 100)}%`],
              ["stroke", "테두리", 0, 16, 0.5, 4, (v: number) => `${v}px`],
            ] as const
          ).map(([key, label, min, max, step, base, fmt]) => {
            // ↺ 는 메이 기본 설정 값으로 (메이 12/22 「웹판에도 이 설정이 기본으로」)
            const def: number = MAY_CAROUSEL_LOOK[textTab][key] ?? base;
            const value = text[key] ?? def;
            return (
              <label key={key} className="flex items-center gap-2">
                {label}
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={value}
                  onChange={(e) => editText({ [key]: Number(e.target.value) })}
                  onDoubleClick={() => editText({ [key]: def })}
                />
                <span className="tabular w-10 text-xs text-muted">{fmt(value)}</span>
                {/* 메이 12/22 「글자 크기도 기본으로 다시 돌아갈 수 있게」 */}
                <button
                  type="button"
                  title="기본값으로"
                  disabled={value === def}
                  onClick={() => editText({ [key]: def })}
                  className="rounded px-1 text-xs text-muted hover:text-fg disabled:invisible"
                >
                  ↺
                </button>
              </label>
            );
          })}
          {!project.scenes.length ? <span className="text-xs text-danger">먼저 훅·대본을 만들어 주세요.</span> : null}
        </div>
      </Card>

      {!carousel.slides.length ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-lg font-bold">아직 캐러셀 장이 없어요</p>
            <p className="max-w-md text-sm text-muted">
              릴스 대본의 표지(훅)·장면 사진으로 장을 만들고, 장마다 문구 후보 A·B·C 까지 한 번에 채워요. 저장해 둔 글자·로고 설정이 그대로 들어가요.
            </p>
            <Button variant="primary" size="lg" onClick={() => void start()} loading={busy === "copy"} disabled={!project.scenes.length || busy !== ""}>
              캐러셀 만들기 시작
            </Button>
            {!project.scenes.length ? <p className="text-xs text-danger">먼저 훅·대본을 만들어 주세요.</p> : null}
          </div>
        </Card>
      ) : null}

      {carousel.slides.map((slide, index) => {
        const asset = slide.assetId ? assets.get(slide.assetId) : undefined;
        const hasClip = Boolean(asset?.videoFile);
        const clipLen = clipSecFromFile(asset?.videoFile) ?? 5;
        const max = slide.cover ? CAROUSEL_LINE_MAX.cover : CAROUSEL_LINE_MAX.body;
        const role = slide.cover ? "표지" : index === carousel.slides.length - 1 ? "마지막 장" : `${index + 1}장`;
        return (
          <Card key={slide.id}>
            <div className="grid gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
              <div className="flex flex-col gap-2">
                <PanZoomPad
                  view={{ focusX: slide.focusX ?? 0.5, focusY: slide.focusY, zoom: slide.zoom ?? 1 }}
                  over={(() => {
                    const clip = hasClip && slide.media !== "image";
                    const aspect = clip ? CLIP_ASPECT : asset?.width && asset.height ? asset.width / asset.height : 0;
                    if (!aspect) return { x: 0.3, y: 0.3 };
                    const box = coverBox(size.width, size.height, aspect, slide.zoom ?? 1);
                    return { x: box.overX / size.width, y: box.overY / size.height };
                  })()}
                  onChange={(v) => patchSlide(slide.id, v)}
                >
                  <CardPlayer props={cardProps(slide)} width={size.width} height={size.height} seconds={videoSlideSec(slide.clipSec, slide.clipAt, clipSecFromFile(asset?.videoFile))} />
                </PanZoomPad>
                <p className="text-[11px] text-faint">사진을 끌어서 옮기고, 휠·두 손가락으로 확대 · 두 번 누르면 처음대로</p>
                <div className="flex gap-1">
                  <Button size="sm" onClick={() => move(index, -1)} disabled={index === 0}>
                    ↑
                  </Button>
                  <Button size="sm" onClick={() => move(index, 1)} disabled={index === carousel.slides.length - 1}>
                    ↓
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSlides((s) => s.filter((x) => x.id !== slide.id))}>
                    장 빼기
                  </Button>
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-display text-lg font-extrabold">
                    {index + 1}. {role}
                  </span>
                  <label className="flex items-center gap-1 text-sm">
                    <input type="checkbox" checked={slide.cover} onChange={(e) => patchSlide(slide.id, { cover: e.target.checked })} />
                    표지
                  </label>
                  <Button size="sm" onClick={() => setPicking(picking === slide.id ? null : slide.id)}>
                    {asset ? `사진 바꾸기 (${asset.label || "사진"})` : "사진 고르기"}
                  </Button>
                </div>

                {picking === slide.id ? (
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                    {project.assets.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          patchSlide(slide.id, { assetId: a.id, media: a.videoFile ? slide.media : "image" });
                          setPicking(null);
                        }}
                        className={cx("relative overflow-hidden rounded-lg border-2", a.id === slide.assetId ? "border-accent" : "border-transparent")}
                        title={a.label}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- project file served by our own API */}
                        <img src={file(a.file)} alt={a.label} className="aspect-[4/5] w-full object-cover" />
                        {a.videoFile ? <span className="absolute top-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white">🎬 클립</span> : null}
                        <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 text-[10px] text-white">{a.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {(Object.keys(MEDIA_LABELS) as CarouselSlideData["media"][]).map((m) => (
                    <Button
                      key={m}
                      size="sm"
                      variant={(hasClip ? slide.media : "image") === m ? "primary" : "secondary"}
                      disabled={m !== "image" && !hasClip}
                      onClick={() => patchSlide(slide.id, { media: m })}
                    >
                      {MEDIA_LABELS[m]}
                    </Button>
                  ))}
                  {!hasClip ? <span className="text-xs text-faint">이 사진은 아직 클립이 없어요</span> : null}
                </div>
                {hasClip && slide.media !== "image" ? (
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      {slide.media === "frame" ? "장면 위치" : "시작"}
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.5, clipLen - (slide.media === "video" ? 1 : 0.1))}
                        step={0.1}
                        value={slide.clipAt}
                        onChange={(e) => patchSlide(slide.id, { clipAt: Number(e.target.value) })}
                      />
                      <span className="tabular w-10">{slide.clipAt.toFixed(1)}초</span>
                    </label>
                    {slide.media === "video" ? (
                      <label className="flex items-center gap-2">
                        길이
                        <input
                          type="range"
                          min={0.5}
                          max={Math.max(0.5, Math.floor((clipLen - slide.clipAt) * 10) / 10)}
                          step={0.1}
                          value={videoSlideSec(slide.clipSec, slide.clipAt, clipLen)}
                          onChange={(e) => patchSlide(slide.id, { clipSec: Number(e.target.value) })}
                        />
                        <span className="tabular w-10">{videoSlideSec(slide.clipSec, slide.clipAt, clipLen).toFixed(1)}초</span>
                      </label>
                    ) : null}
                  </div>
                ) : null}

                <p className="text-xs font-semibold text-muted">
                  문구 직접 고치기 <span className="font-normal">· 엔터로 줄을 나눠요(최대 3줄). 쓰면 바로 미리보기에 반영되고, 아래 A·B·C 를 누른 뒤 고쳐도 돼요.</span>
                </p>
                <div>
                  <textarea
                    className={cx(inputClass, "min-h-[84px] resize-y leading-relaxed", slide.lines.some((l) => l.length > max) && "border-danger")}
                    rows={3}
                    placeholder={"1줄\n2줄\n3줄 (선택)"}
                    value={slide.lines.join("\n")}
                    onChange={(e) => {
                      // 한 줄 = 카드의 한 줄. 최대 3줄, 끝의 빈 줄은 저장하지 않는다(쓰는 중 엔터는 그대로 보이게 원문 유지).
                      const lines = e.target.value.split("\n").slice(0, 3).map((l) => l.slice(0, 30));
                      patchSlide(slide.id, { lines: lines.length ? lines : [""] });
                    }}
                  />
                  {slide.lines.map((l, k) =>
                    l.length > max ? (
                      <p key={k} className="mt-1 text-xs text-danger">
                        {k + 1}줄이 {l.length - max}자 넘쳐요 (한 줄 {max}자)
                      </p>
                    ) : null,
                  )}
                </div>

                <div className="flex justify-end">
                  <Button size="sm" variant="ghost" onClick={() => void rewriteSlide(slide.id)} loading={rewriting === slide.id} disabled={rewriting !== null || busy === "copy"}>
                    ✨ AI 문구 다시 쓰기
                  </Button>
                </div>
                {slide.options.length ? (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {slide.options.map((opt, k) => {
                      const active = opt.join("\n") === slide.lines.join("\n");
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => patchSlide(slide.id, { lines: opt })}
                          className={cx(
                            "rounded-xl border-2 p-3 text-left text-sm",
                            active ? "border-accent bg-accent/10" : "border-line bg-surface-2 hover:border-accent/50",
                          )}
                        >
                          <span className="text-xs font-bold text-muted">{"ABC"[k]}</span>
                          {opt.map((l, j) => (
                            <p key={j} className="font-bold">
                              {l}
                            </p>
                          ))}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    글자 높이
                    <input
                      type="range"
                      min={0.15}
                      max={0.85}
                      step={0.01}
                      value={Math.min(0.85, Math.max(0.15, slide.textY))}
                      onChange={(e) => patchSlide(slide.id, { textY: Number(e.target.value) })}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    사진 확대
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.05}
                      value={slide.zoom ?? 1}
                      onChange={(e) => patchSlide(slide.id, { zoom: Number(e.target.value) })}
                    />
                    <span className="tabular w-10">{Math.round((slide.zoom ?? 1) * 100)}%</span>
                  </label>
                  <label className="flex items-center gap-2">
                    사진 좌우 위치
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={slide.focusX ?? 0.5}
                      onChange={(e) => patchSlide(slide.id, { focusX: Number(e.target.value) })}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    사진 상하 위치
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={slide.focusY}
                      onChange={(e) => patchSlide(slide.id, { focusY: Number(e.target.value) })}
                    />
                  </label>
                </div>
              </div>
            </div>
          </Card>
        );
      })}

      <Button onClick={() => setSlides((s) => [...s, blankSlide({ textY: carousel.bodyTextY ?? 0.2 })])} disabled={carousel.slides.length >= 10}>
        + 장 추가
      </Button>

      <Card>
        <SectionTitle title="캡션 · 고정 댓글" />
        <div className="flex flex-col gap-3">
          <textarea
            className={cx(inputClass, "min-h-48")}
            value={carousel.caption}
            placeholder="캡션"
            onChange={(e) => editor.change("carousel", (c) => ({ ...c, caption: e.target.value }))}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => editor.change("carousel", (c) => ({ ...c, caption: project.copy.caption, pinnedComment: project.copy.pinnedComment || c.pinnedComment }))}
              disabled={!project.copy.caption}
            >
              릴스 캡션 다시 가져오기
            </Button>
            <CopyButton text={carousel.caption} label="캡션 복사" />
          </div>
          <div className="flex items-center gap-2">
            <textarea
              className={cx(inputClass, "min-h-20")}
              value={carousel.pinnedComment}
              placeholder="고정 댓글"
              onChange={(e) => editor.change("carousel", (c) => ({ ...c, pinnedComment: e.target.value }))}
            />
            <CopyButton text={carousel.pinnedComment} />
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="저장"
          description={
            rendering
              ? "만드는 중이에요… (영상 장이 있으면 조금 더 걸려요)"
              : carousel.status === "error"
                ? `실패: ${carousel.error ?? ""}`
                : "사진 장은 jpg, 영상 장은 mp4로 만들어요. 릴스는 다시 만들지 않아요."
          }
          action={
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void render()} loading={busy === "render" || rendering} disabled={!carousel.slides.length}>
                {carousel.status === "done" ? "다시 만들기" : "캐러셀 만들기"}
              </Button>
              {carousel.status === "done" && carousel.files.length ? <>
                  <Button onClick={() => void saveAll()} loading={busy === "zip"}>
                    모두 받기
                  </Button>
                  <Button variant="ghost" onClick={() => void saveZip()} disabled={busy === "zip"}>
                    zip으로 받기
                  </Button>
                  <PhoneSendButton
                    kind="carousel"
                    caption={carousel.caption}
                    pinned={carousel.pinnedComment}
                    fileBase="carousel"
                    getFiles={async () => (await collectFiles()).items.map((it) => ({ name: it.name, type: it.blob.type || (it.name.endsWith(".mp4") ? "video/mp4" : "image/jpeg"), blob: it.blob }))}
                  />
                </> : null}
            </div>
          }
        />
        {carousel.status === "done" && carousel.renderedSig && carousel.renderedSig !== carouselSig(carousel) ? (
          <p className="mb-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-semibold text-warning">
            아래 결과는 예전 설정으로 만든 거예요. 문구·글자·사진을 바꿨으니 「다시 만들기」를 눌러 주세요.
          </p>
        ) : null}
        {carousel.status === "done" ? (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {carousel.files.map((f, i) => (
              <li key={f}>
                {f.endsWith(".mp4") ? (
                  <video src={file(f, carousel.renderedAt)} muted loop autoPlay playsInline style={{ aspectRatio: `${size.width} / ${size.height}` }} className="w-full rounded-lg bg-black object-cover" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- rendered output served by our own API
                  <img src={file(f, carousel.renderedAt)} alt={`캐러셀 ${i + 1}장`} style={{ aspectRatio: `${size.width} / ${size.height}` }} className="w-full rounded-lg bg-black object-cover" />
                )}
                <p className="mt-1 text-center text-xs text-muted">{i + 1}장</p>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </div>
  );
}
