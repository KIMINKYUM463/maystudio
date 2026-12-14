"use client";

import { MediaZoom, type ZoomItem } from "./MediaZoom";
import { fixText, REVIEW_FIXES } from "@/lib/script/review-fixes";
import { openSettings } from "@/components/settings/SettingsDialog";
import { fetchPageWithHelper, helperFetchFailMessage, helperPresent, lastHelperFetchError, staleHelperConnection, onFlowResults, photoDataUrl, sendFlowBatch, verticalPhotoDataUrl, type FlowJob } from "@/lib/client/flow-helper";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { buildVideoPrompt, detectPromptType, finalVideoPrompt, labelHasPeople } from "@/lib/script/video-prompts";
import { toast } from "@/components/toast";
import { Button, Card, Field, inputClass, SectionTitle, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { saveFromUrl } from "@/lib/client/save-file";
import { videoPoster } from "@/lib/client/video-poster";
import { planMediaUpload } from "@/lib/media-pair";
import { animateTargets, type PhotoGroup } from "@/lib/photo-groups";
import { quoteFromNotes } from "@/lib/review-quote";
import { CLIP_COST_USD, DEFAULT_REPLICATE_MODEL, KRW_PER_USD, RETIRED_REPLICATE_MODELS, SEASON_IMAGE_COST_USD } from "@/lib/replicate-models";
import { buildSeasonPrompt, defaultPeople, effectivePeople, isSharedBath, resolveSeason, SEASON_LABELS, type PeopleMode } from "@/lib/script/season-prompts";
import { replicateReady, visionReady } from "@/lib/settings-view";
import { CATEGORIES, MAX_ASSETS, SEASONS, type Category, type Product, type Project, type Season } from "@/lib/types";
import { animatePath, AssetVideoClip, keepPolling, REPLICATE_KEEP_NOTICE, stopAnimate, VIDEO_ACCEPT, waitForAnimate, type AnimateResult } from "./AssetVideoClip";
import type { StepProps } from "./useProjectEditor";
import { PhoneCoupangImport, type CopiedPage } from "./PhoneCoupangImport";
import { webFolder } from "@/lib/client/web-folder";

type SeasonResult = { project: Project; status: "starting" | "processing" | "succeeded" | "failed"; error?: string };

const seasonPath = (projectId: string, assetId: string) => `/api/projects/${projectId}/assets/${assetId}/season`;

async function waitForSeason(editor: StepProps["editor"], projectId: string, assetId: string): Promise<SeasonResult> {
  return keepPolling(() => editor.run(() => api<SeasonResult>(seasonPath(projectId, assetId))), "계절 이미지 만들기가 실패했어요.");
}

const CATEGORY_LABELS: Record<Category, string> = {
  stay: "숙소",
  tour: "투어·액티비티",
  ticket: "입장권",
  package: "여행 패키지",
};

type TextKey =
  | "name"
  | "region"
  | "priceText"
  | "originalPriceText"
  | "rating"
  | "target"
  | "stayType"
  | "access"
  | "occasion"
  | "affiliateUrl";

const TEXT_FIELDS: Array<{ key: TextKey; label: string; placeholder: string; hint?: string; maxLength: number; wide?: boolean }> = [
  {
    key: "name",
    label: "상품명",
    placeholder: "오션뷰 감성 스테이",
    maxLength: 80,
    wide: true,
    hint: "영상·캡션에는 안 나오고 DM으로만 알려줘요 (스타일·음성 단계에서 바꿀 수 있어요)",
  },
  { key: "region", label: "지역", placeholder: "강원 강릉", maxLength: 40, hint: "마지막 단어가 훅에 쓰여요 (강원 강릉 → 강릉)" },
  { key: "target", label: "추천 대상", placeholder: "아이, 부모님, 커플", maxLength: 40, hint: "로망 문장이 이 대상에 맞춰져요" },
  { key: "stayType", label: "숙소 유형", placeholder: "한옥, 펜션, 리조트", maxLength: 20, hint: "대조형 훅: '한옥인데 노천탕에 진심'" },
  { key: "access", label: "거리·이동", placeholder: "서울에서 1시간", maxLength: 40, hint: "숫자형 훅에 쓰여요" },
  { key: "occasion", label: "여행 상황", placeholder: "겨울 온천 여행, 엄마 칠순", maxLength: 30, hint: "조건형·이야기형 훅에 쓰여요" },
  { key: "priceText", label: "판매가", placeholder: "1박 89,000원~", maxLength: 40, hint: "훅에서 '1박 8만원대'처럼 축약돼요" },
  { key: "originalPriceText", label: "정가 (선택)", placeholder: "129,000원", maxLength: 40, hint: "있으면 할인율 배지가 표시돼요" },
  { key: "rating", label: "평점 (선택)", placeholder: "4.8", maxLength: 10 },
  {
    key: "affiliateUrl",
    label: "제휴(파트너스) 링크",
    placeholder: "https://...",
    maxLength: 2000,
    wide: true,
    hint: "DM·링크 페이지에서는 클릭 수를 세는 단축 링크(/go/…)로 연결돼요.",
  },
];

const MEDIA_ACCEPT = `image/jpeg,image/png,image/webp,${VIDEO_ACCEPT}`;

/** "info" = 숙소 정보 step (link import + facts), "photos" = 장면 사진 step (after the script: photos per line). */
/** Crop centre for a wide photo's vertical video: saved value, or ask the server (AI reads the label once). */
async function photoFocusX(projectId: string, asset: { id: string; focusX?: number; width?: number; height?: number }): Promise<number> {
  if (typeof asset.focusX === "number") return asset.focusX;
  if (asset.width && asset.height && asset.width / asset.height <= 9 / 16 + 0.02) return 0.5;
  try {
    const res = await fetch(`/api/projects/${projectId}/assets/${asset.id}/focus`, { method: "POST" });
    const data = (await res.json()) as { focusX?: number };
    return typeof data.focusX === "number" ? data.focusX : 0.5;
  } catch {
    return 0.5;
  }
}

export function ProductStep({ project, editor, settings, part = "info" }: StepProps & { part?: "info" | "photos" }) {
  const [url, setUrl] = useState(project.product.sourceUrl);
  const [withImages, setWithImages] = useState(true);
  // 후기 손님 사진은 안 가져온다 (메이 2026-12-10)
  const withReviewPhotos = false;
  const [importing, setImporting] = useState(false);
  // 웹사이트판에서 도우미가 없으면(휴대폰 등) 쿠팡 페이지를 직접 복사해 오는 칸 (메이 12/13)
  const [phoneLink, setPhoneLink] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [batching, setBatching] = useState(false);
  /** Asset id whose season image is being made or undone, or "batch". */
  const [seasoning, setSeasoning] = useState<string | null>(null);
  /** "all" while mosaicking, or the asset id being restored. */
  const [facing, setFacing] = useState<string | null>(null);
  /** Photos ticked for one batch of AI clips. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 대본에 매칭된 사진 (메이 2026-12-11 「일일이 확인해서 골라야 해?」): every photo a scene uses, in script order.
  const scriptPhotoIds = [
    ...new Set(
      project.scenes
        .flatMap((sc) => [sc.assetId, ...(sc.extraAssetIds ?? [])])
        .filter((aid): aid is string => Boolean(aid && project.assets.some((a) => a.id === aid && !a.scenery))),
    ),
  ];
  const [zoom, setZoom] = useState<ZoomItem | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { product, assets } = project;
  const canReplicate = replicateReady(settings);
  // Season images run on the Gemini key (Nano Banana 3) and fall back to Replicate.
  const canSeason = Boolean(settings?.configured.geminiKey) || canReplicate;

  const setProduct = (patch: Partial<Product>) => editor.change("product", (p) => ({ ...p, ...patch }));

  // 반응 랭킹·숙소 지도에서 고른 숙소: its 쿠팡 link was filled in, so the import starts by itself once.
  const autoImport = useRef(false);
  useEffect(() => {
    if (part !== "info" || autoImport.current) return;
    let link: string | null = null;
    try {
      link = sessionStorage.getItem(`may-auto-import:${project.id}`);
      if (link) sessionStorage.removeItem(`may-auto-import:${project.id}`);
    } catch {
      /* no storage */
    }
    if (!link) return;
    autoImport.current = true;
    setUrl(link);
    void importUrl(link);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, part]);

  async function importUrl(override?: string, copiedPage?: CopiedPage) {
    const target = (override ?? url).trim();
    if (!target) return;
    setImporting(true);
    try {
      // 쿠팡 숙소는 도우미가 내 브라우저에서 열어 객실·가격까지 읽어 온다(없으면 서버가 직접 가져옴 → 가격 빈칸)
      // 쿠팡(객실·가격)·여기어때(서버 접속이 막힘)는 도우미가 내 브라우저에서 열어 읽어 온다
      const viaHelper = !copiedPage && /coupang\.com\/(m\/)?tp\/products\/|yeogi\.com\/domestic-accommodations\//.test(target);
      // 웹사이트판은 쿠팡이 사이트 서버를 막아서(403) 도우미가 없으면 폰 복사 칸을 연다
      if (viaHelper && webFolder() && /coupang\.com/.test(target) && !(await helperPresent(2000))) {
        setPhoneLink(target);
        return;
      }
      if (viaHelper && !copiedPage)
        toast.info("쿠팡에서 객실·가격·사진을 읽는 중이에요. 보통 30초쯤, 방이 다 찬 숙소는 빈 날짜를 찾느라 3분까지 걸려요.");
      let helperPage = copiedPage ?? (viaHelper ? await fetchPageWithHelper(target) : null);
      // 메이 12/13 「이유만 알려 주지 말고 안 나오게」: 도우미를 새로 켜거나 업데이트하면 이 화면에 남은 예전 연결이 끊겨 있다.
      // 화면을 한 번 새로고침하면 새 연결이 붙으므로, 알아서 새로고침하고 같은 링크로 다시 가져온다(한 번만).
      if (viaHelper && !helperPage && staleHelperConnection(lastHelperFetchError)) {
        const onceKey = `may-helper-reloaded:${project.id}`;
        let reloadedBefore = false;
        try {
          reloadedBefore = sessionStorage.getItem(onceKey) === "1";
          if (!reloadedBefore) {
            sessionStorage.setItem(onceKey, "1");
            sessionStorage.setItem(`may-auto-import:${project.id}`, target);
          }
        } catch {
          reloadedBefore = true; // no storage → can't resume after a reload
        }
        if (!reloadedBefore) {
          toast.info("메이 Flow 도우미와 다시 연결하려고 화면을 새로고침해요. 가져오기는 알아서 다시 시작돼요.");
          await new Promise((r) => setTimeout(r, 1200));
          window.location.reload();
          return;
        }
      }
      // A one-off failure (a slow tab, a hiccup) usually works the second time: try once more before saying anything.
      if (viaHelper && !helperPage && lastHelperFetchError && lastHelperFetchError !== "no-helper" && lastHelperFetchError !== "timeout") {
        helperPage = await fetchPageWithHelper(target);
      }
      // 메이 12/14 「객실 칸을 못 찾았으면 없이라도 사진을 가져와야지」: the page still has the main photos.
      if (helperPage && /coupang\.com\/(m\/)?tp\/products\//.test(target) && !/lodging-room["\s]|may-room-photos/.test(helperPage.html)) {
        toast.info("객실 칸을 찾지 못해서 메인 사진만 받아왔어요. 객실 사진이 필요하면 다른 날짜로 다시 가져오거나 사진을 직접 올려 주세요.");
      }
      if (helperPage) {
        try {
          sessionStorage.removeItem(`may-helper-reloaded:${project.id}`);
        } catch {
          /* no storage */
        }
      }
      if (viaHelper && !helperPage) {
        if (/yeogi\.com/.test(target))
          toast.info("여기어때는 메이 Flow 도우미가 있어야 가져올 수 있어요. 도우미를 설치·새로고침해 주세요.");
        else if (lastHelperFetchError === "no-helper" && !webFolder()) toast.info("메이 Flow 도우미가 없어서 객실·가격 없이 가져와요.");
        // 메이 12/13 수강생: 도우미가 있는데도 「도우미가 없어서」라고 나왔다 — 도우미가 페이지를 못 읽은 진짜 이유를 말한다.
        else toast.error(helperFetchFailMessage(lastHelperFetchError));
        // 웹사이트판은 사이트가 쿠팡을 직접 못 읽는다. 메이 12/14 「객실 칸을 못 찾았으면 없이라도 사진을 가져와야지」:
        // 그냥 멈추지 말고 쿠팡 페이지에서 「메이」로 복사해 붙여 넣는 칸을 바로 연다(도우미 없이 사진·객실이 들어온다).
        if (webFolder()) {
          if (/coupang\.com/.test(target)) setPhoneLink(target);
          return;
        }
      }
      const { imported } = await editor.run(() =>
        api<{
          project: Project;
          imported: {
            fields: string[];
            images: number;
            foundImages: number;
            otherName: string | null;
            blurred?: number;
            reviewImages?: number;
            slotsLeft?: number;
            failedImages?: number;
            failReason?: string;
          };
        }>(`/api/projects/${project.id}/import`, { method: "POST", json: { url: target, withImages, withReviewPhotos, ...(helperPage ? { html: helperPage.html, htmlUrl: helperPage.url } : {}) } }),
      );
      if (copiedPage) setPhoneLink(null);
      const filled = imported.fields.filter((f) => f !== "sourceUrl" && f !== "platform").length;
      toast.success(
        `정보 ${filled}개, 사진 ${imported.images}장을 가져왔어요.${imported.reviewImages ? ` (후기 사진 ${imported.reviewImages}장 포함)` : ""}${imported.blurred ? ` 사람이 나온 사진 ${imported.blurred}장은 얼굴을 모자이크했어요.` : ""}`,
      );
      if (imported.otherName) {
        toast.error(
          `링크의 숙소(${imported.otherName})가 입력된 숙소(${product.name})와 달라요. 이미 입력된 칸은 그대로 두었으니 이름·지역·특징을 확인해 주세요.`,
        );
      }
      if (withImages && imported.foundImages === 0) {
        toast.info("페이지에서 사진을 찾지 못했어요. 사진은 직접 올려주세요.");
      } else if (withImages && imported.images === 0 && imported.slotsLeft === 0) {
        toast.error(`사진 칸(${MAX_ASSETS}장)이 이미 꽉 차서 새 사진을 넣지 못했어요. 안 쓰는 사진을 지운 뒤 다시 가져와 주세요.`);
      } else if (withImages && imported.failedImages) {
        toast.error(
          `사진 ${imported.failedImages}장을 받지 못했어요${imported.failReason ? ` (${imported.failReason})` : ""}. 메이 Flow 도우미를 새로고침(확장 프로그램 관리 → ↻)하고 화면도 새로고침한 뒤 다시 가져와 주세요. 계속되면 사진을 직접 올려 주세요.`,
        );
      }
    } catch (error) {
      toast.error(`${errorMessage(error)}\n사이트가 자동 수집을 막는 경우가 있어요. 정보를 직접 입력해 주세요.`);
    } finally {
      setImporting(false);
    }
  }

  const lineOf = (assetId: string) => {
    const scene = project.scenes.find((sc) => sc.assetId === assetId || sc.extraAssetIds.includes(assetId));
    return (scene?.narration || scene?.caption || "").replace(/\s+/g, " ").trim();
  };

  // ---- Google Flow (메이 Flow 도우미): 고품질 이미지 → 영상, 크레딧은 Flow 구독에서 ----
  const [flowSending, setFlowSending] = useState<"image" | "video" | null>(null);
  useEffect(
    () =>
      onFlowResults((result) => {
        const [, assetId] = result.jobId.split(":");
        if (!assetId) return;
        const form = new FormData();
        form.append("file", new Blob([result.bytes], { type: result.mime }), result.kind === "image" ? "flow.png" : "flow.mp4");
        const path = `/api/projects/${project.id}/assets/${encodeURIComponent(assetId)}/${result.kind === "image" ? "flow-image" : "clip"}`;
        void editor
          .run(() => api<{ project: Project }>(path, { method: "POST", body: form }))
          .then(() => toast.success(result.kind === "image" ? "Flow 이미지를 사진 자리에 넣었어요." : "Flow 영상을 사진 자리에 붙였어요."))
          .catch((error) => toast.error(errorMessage(error)));
      }),
    [project.id, editor],
  );

  async function sendToFlow(targets: typeof assets, kind: "image" | "video", fixes: Record<string, string> = {}) {
    if (targets.length === 0) return;
    setFlowSending(kind);
    try {
      const season = resolveSeason(project.style.season);
      const jobs: FlowJob[] = [];
      const familyRef =
        kind === "image" && settings?.familyPhotoFile && targets.some((a) => effectivePeople(a.people ?? defaultPeople(a.label), a.label) === "family")
          ? await photoDataUrl(`/api/settings/family?v=${encodeURIComponent(settings.familyPhotoFile)}`)
          : undefined;
      for (const asset of targets) {
        const people = labelHasPeople(asset.label);
        const peopleMode = effectivePeople(asset.people ?? defaultPeople(asset.label), asset.label);
        const prompt =
          kind === "image"
            ? buildSeasonPrompt(season, lineOf(asset.id), {
                label: asset.label,
                place: asset.place,
                people: peopleMode,
                familyMembers: settings?.familyMembers,
                momSleeves: settings?.momSleeves,
                hasFamilyPhoto: peopleMode === "family" && Boolean(familyRef),
              })
            : asset.videoPrompt
              ? finalVideoPrompt(asset.videoPrompt, people)
              : buildVideoPrompt(detectPromptType(asset.label, asset.group), people);
        // 검수 고칠 점이 있으면 어느 버튼으로 보내든 같이 넣는다. Flow 에이전트는 한국어 메모도 알아듣는다.
        const marked = asset.review === kind || (asset.review === "image" && kind === "image") || (asset.review === "video" && kind === "video");
        const fix =
          fixes[asset.id]?.trim() ||
          (marked ? [fixText(asset.reviewFixes, kind), asset.reviewNote?.trim() ? `Reviewer note (Korean): ${asset.reviewNote.trim()}` : ""].filter(Boolean).join(" ") : "");
        jobs.push({
          jobId: `${kind}:${asset.id}:${Date.now().toString(36)}`,
          label: asset.label || "사진",
          // Image jobs start from the untouched photo, not an earlier AI image of it: each AI pass softens the picture
          // (메이 12/10 「가족 사진은 화질이 왜이래?」). Video jobs animate the current picture.
          imageDataUrl:
            kind === "image"
              ? await photoDataUrl(projectFileUrl(project.id, asset.preSeasonFile ?? asset.file))
              : await verticalPhotoDataUrl(projectFileUrl(project.id, asset.file), await photoFocusX(project.id, asset)),
          prompt: fix ? `${prompt} Fix from review: ${fix}` : prompt,
          kind,
          // 메이 12/13: 「Nano Banana Pro」를 이름으로 부탁하면 Pro가 없는 계정에서 Flow가 「어떤 모델로 할까요?」 하고 멈췄다 →
          // 모델 이름 없이 보내 그 계정의 기본 이미지 모델로 만든다.
          ...(kind === "image" && peopleMode === "family" && familyRef ? { refImageDataUrl: familyRef } : {}),
        });
      }
      await sendFlowBatch(jobs);
      toast.success(`${jobs.length}장을 Flow 도우미에 넘겼어요. Flow에서 새 프로젝트를 만들고 도우미 패널의 시작 버튼을 눌러 주세요.`);
      setPicked(new Set());
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setFlowSending(null);
    }
  }

  /** 검수: 「표시한 것만 다시 만들기」 — 이미지 다시는 Flow 이미지로, 영상만 다시는 Flow 또는 Replicate 영상으로. */
  const [redoing, setRedoing] = useState<"flow" | "replicate" | null>(null);
  async function redoReviewed(engine: "flow" | "replicate") {
    setRedoing(engine);
    try {
      const { jobs } = await editor.run(() =>
        api<{ project: Project; jobs: Array<{ assetId: string; target: "image" | "video"; fix: string }> }>(`/api/projects/${project.id}/review`, { method: "POST" }),
      );
      const byId = new Map(assets.map((a) => [a.id, a]));
      const fixes = Object.fromEntries(jobs.map((j) => [j.assetId, j.fix]));
      const images = jobs.filter((j) => j.target === "image").map((j) => byId.get(j.assetId)).filter(Boolean) as typeof assets;
      const videos = jobs.filter((j) => j.target === "video").map((j) => byId.get(j.assetId)).filter(Boolean) as typeof assets;
      if (images.length === 0 && videos.length === 0) {
        // 메이 12/11 「빼기로 한 적도 없는데」: say 「뺐어요」 only when something was really marked 빼기, and say plainly
        // when the screen had redo marks the server did not get.
        const dropped = reviewMarked.filter((a) => a.review === "drop").length;
        const redoOnScreen = reviewMarked.some((a) => a.review === "image" || a.review === "video");
        if (redoOnScreen) toast.error("검수 표시가 저장되지 않았어요. 화면을 새로고침한 뒤 다시 표시하고 눌러 주세요.");
        else if (dropped) toast.success(`빼기로 표시한 ${dropped}장을 장면에서 뺐어요.`);
        else toast.success("다시 만들 사진이 없어요.");
        return;
      }
      if (images.length) await sendToFlow(images, "image", fixes);
      if (videos.length && engine === "flow") await sendToFlow(videos, "video", fixes);
      if (videos.length && engine === "replicate") {
        for (const a of videos) {
          await editor.run(() => api<AnimateResult>(animatePath(project.id, a.id), { method: "POST", json: { fix: fixes[a.id] } }));
          await waitForAnimate(editor, project.id, a.id);
        }
        toast.success(`영상 ${videos.length}개를 다시 만들었어요.`);
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRedoing(null);
    }
  }
  const reviewMarked = assets.filter((a) => a.review === "image" || a.review === "video" || a.review === "drop");
  const setReview = (assetId: string, patch: Partial<Pick<(typeof assets)[number], "review" | "reviewFixes" | "reviewNote">>) =>
    editor.change("assets", (list) => list.map((a) => (a.id === assetId ? { ...a, ...patch } : a)));

  const postAssets = (form: FormData) =>
    editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/assets`, { method: "POST", body: form }));

  async function upload(files: FileList | File[]) {
    const plan = planMediaUpload(Array.from(files), assets);
    if (plan.pairs.length + plan.attach.length + plan.images.length + plan.videos.length === 0) return;
    setUploading(true);
    const added = { images: 0, clips: 0, videos: 0 };
    try {
      for (const { image, video } of plan.pairs) {
        try {
          const form = new FormData();
          form.append("video", video);
          form.append("poster", image);
          await postAssets(form);
          added.clips += 1;
        } catch (error) {
          toast.error(`${video.name}: ${errorMessage(error)}`);
        }
      }
      if (plan.images.length > 0) {
        const form = new FormData();
        for (const file of plan.images) form.append("files", file);
        await postAssets(form);
        added.images = plan.images.length;
      }
      for (const { assetId, video } of plan.attach) {
        try {
          const form = new FormData();
          form.append("file", video);
          await editor.run(() =>
            api<{ project: Project }>(`/api/projects/${project.id}/assets/${encodeURIComponent(assetId)}/clip`, {
              method: "POST",
              body: form,
            }),
          );
          added.clips += 1;
        } catch (error) {
          toast.error(`${video.name}: ${errorMessage(error)}`);
        }
      }
      for (const video of plan.videos) {
        try {
          const form = new FormData();
          form.append("video", video);
          form.append("poster", await videoPoster(video), "poster.jpg");
          await postAssets(form);
          added.videos += 1;
        } catch (error) {
          toast.error(`${video.name}: ${errorMessage(error)}`);
        }
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
    const parts = [
      added.images && `사진 ${added.images}장`,
      added.clips && `영상 ${added.clips}개를 사진에 붙임`,
      added.videos && `영상 ${added.videos}개`,
    ].filter(Boolean);
    if (parts.length > 0) toast.success(`추가 완료: ${parts.join(", ")}`);
    // 직접 올린 사진은 이름이 파일 이름이라 스파·조식·객실을 모른다 → AI가 보고 이름을 붙인다 (메이 12/10).
    if ((added.images || added.videos) && visionReady(settings)) void classify();
  }

  async function removeAsset(assetId: string) {
    try {
      await editor.run(() =>
        api<{ project: Project }>(`/api/projects/${project.id}/assets?assetId=${encodeURIComponent(assetId)}`, {
          method: "DELETE",
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  function moveAsset(index: number, delta: -1 | 1) {
    editor.change("assets", (list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragOver(false);
    void upload(event.dataTransfer.files);
  }

  /** photo recipe: water 3 + signature 2 + room 2, with the best water shot opening the reel. */
  async function classify() {
    setClassifying(true);
    try {
      const { counts } = await editor.run(() =>
        api<{ project: Project; counts: Record<PhotoGroup, number> }>(`/api/projects/${project.id}/assets/classify`, {
          method: "POST",
        }),
      );
      const summary = `물놀이 ${counts.water} · 시그니처 ${counts.signature} · 객실 ${counts.room} · 기타 ${counts.other}`;
      const short = counts.water < 3 || counts.signature < 2 || counts.room < 2;
      toast.success(
        short
          ? `사진을 분류하고 순서를 바꿨어요. (${summary})
물놀이 3·시그니처 2·객실 2장이 되도록 사진을 더 넣으면 좋아요.`
          : `사진을 분류하고 좋은 물놀이 사진이 맨 앞에 오게 바꿨어요. (${summary})`,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setClassifying(false);
    }
  }

  async function blurFaces(restore?: string) {
    setFacing(restore ?? "all");
    try {
      const { blurred } = await editor.run(() =>
        api<{ project: Project; blurred: number }>(`/api/projects/${project.id}/assets/faces`, {
          method: "POST",
          json: restore ? { restore } : {},
        }),
      );
      if (restore) toast.success("원본 사진으로 되돌렸어요.");
      else toast.success(blurred ? `사람이 나온 사진 ${blurred}장의 얼굴을 모자이크했어요.` : "새로 모자이크할 얼굴이 없어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setFacing(null);
    }
  }

  async function animateAll(chosen?: typeof assets) {
    const targets = chosen ?? animateTargets(assets);
    if (targets.length === 0) return;
    setBatching(true);
    let ok = 0;
    try {
      for (const asset of targets) {
        try {
          await editor.run(() => api<AnimateResult>(animatePath(project.id, asset.id), { method: "POST", json: {} }));
          await waitForAnimate(editor, project.id, asset.id);
          ok += 1;
        } catch (error) {
          toast.error(`${asset.label || "사진"}: ${errorMessage(error)}`);
        }
      }
      if (ok > 0) toast.success(`AI 영상 ${ok}개를 붙였어요.`);
      if (chosen) setPicked(new Set());
    } finally {
      setBatching(false);
    }
  }

  /** Photo → seasonal 9:16 image (the instructor's step before the AI clip). Clips already made are skipped. */
  async function seasonImages(targets: typeof assets, key: string) {
    const todo = targets.filter((a) => !a.videoFile && !a.animateJobId);
    if (todo.length === 0) {
      toast.error("AI 영상이 이미 붙은 사진은 계절 이미지로 바꿀 수 없어요.");
      return;
    }
    setSeasoning(key);
    let ok = 0;
    try {
      for (const asset of todo) {
        try {
          await editor.run(() => api<SeasonResult>(seasonPath(project.id, asset.id), { method: "POST" }));
          await waitForSeason(editor, project.id, asset.id);
          ok += 1;
        } catch (error) {
          toast.error(`${asset.label || "사진"}: ${errorMessage(error)}`);
        }
      }
      if (ok > 0) toast.success(`${SEASON_LABELS[season]} 이미지 ${ok}장으로 바꿨어요. 마음에 들면 AI 영상으로 만들어 보세요.`);
    } finally {
      setSeasoning(null);
    }
  }

  async function undoSeason(assetId: string) {
    setSeasoning(assetId);
    try {
      await editor.run(() => api<{ project: Project }>(seasonPath(project.id, assetId), { method: "DELETE" }));
      toast.success("원래 사진으로 되돌렸어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSeasoning(null);
    }
  }

  const season = resolveSeason(project.style.season);
  const busy = batching || seasoning !== null;
  const pickedAssets = assets.filter((a) => picked.has(a.id));
  const savedModel = settings?.replicateModel ?? "";
  const clipCost = (RETIRED_REPLICATE_MODELS.includes(savedModel) ? undefined : CLIP_COST_USD[savedModel]) ?? CLIP_COST_USD[DEFAULT_REPLICATE_MODEL];

  return (
    <div className="flex flex-col gap-5">
      {part === "info" ? (
      <>
      <Card>
        <SectionTitle
          title="상품 링크로 자동 채우기"
          description="쿠팡 트래블·여기어때 숙소 주소를 넣으면 사진·객실·가격·편의시설·평점까지 가져와요. 메이 Flow 도우미가 켜져 있어야 객실·가격까지 들어와요."
        />
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            className={inputClass}
            placeholder="https://trip.coupang.com/tp/products/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void importUrl()}
          />
          <Button variant="primary" onClick={() => void importUrl()} loading={importing} disabled={!url.trim()}>
            가져오기
          </Button>
        </div>
        {phoneLink ? (
          <div className="mt-4">
            <PhoneCoupangImport
              link={phoneLink}
              busy={importing}
              onPage={(page) => void importUrl(phoneLink, page)}
              onClose={() => setPhoneLink(null)}
            />
          </div>
        ) : null}
        <label className="mt-3 flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={withImages} onChange={(e) => setWithImages(e.target.checked)} />
          사진도 함께 가져오기 (남은 칸만큼, 최대 {MAX_ASSETS}장)
        </label>
        <p className="mt-2 text-xs text-faint">
          가져온 사진의 저작권은 판매처에 있어요. 제휴 홍보 목적 사용이 허용되는지 각 플랫폼 정책을 확인하세요. 사진을 사실과
          다르게 바꾸지 마세요.
        </p>
      </Card>

      <Card>
        <SectionTitle title="상품 정보" description="비어 있는 칸만 자동으로 채워지고, 직접 고친 내용은 덮어쓰지 않아요." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="분류" htmlFor="category">
            <select
              id="category"
              className={inputClass}
              value={product.category}
              onChange={(e) => setProduct({ category: e.target.value as Category })}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </Field>
          {TEXT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} htmlFor={f.key} className={f.wide ? "sm:col-span-2" : undefined}>
              <input
                id={f.key}
                className={inputClass}
                placeholder={f.placeholder}
                maxLength={f.maxLength}
                value={product[f.key]}
                onChange={(e) => setProduct({ [f.key]: e.target.value })}
              />
            </Field>
          ))}
          <Field
            label="특징·셀링포인트 (한 줄에 하나)"
            hint="사진 라벨과 겹치는 특징은 해당 사진 장면의 자막이 돼요. 예: 통창 오션뷰 → '오션뷰' 사진"
            htmlFor="features"
            className="sm:col-span-2"
          >
            <textarea
              id="features"
              rows={4}
              className={inputClass}
              placeholder={"통창 오션뷰\n개별 바베큐\n스파 욕조"}
              value={product.features.join("\n")}
              onChange={(e) =>
                setProduct({ features: e.target.value.split("\n").slice(0, 12).map((line) => line.slice(0, 60)) })
              }
            />
          </Field>
          <Field
            label="리뷰·소개 메모 (선택)"
            hint="실제 후기에서 좋았던 점을 적어두면 AI가 대본 소재로 써요. 영상에 그대로 나오지는 않아요."
            htmlFor="notes"
            className="sm:col-span-2"
          >
            <textarea
              id="notes"
              rows={3}
              maxLength={2000}
              className={inputClass}
              placeholder="아이들이 온수풀에서 안 나오려고 했다는 후기가 많아요"
              value={product.notes}
              onChange={(e) => setProduct({ notes: e.target.value })}
            />
          </Field>
          <Field
            label="영상에 넣을 실제 후기 한 줄"
            hint={
              <>
                두 번째 장면에 &lsquo;⭐ 실제 이용 후기&rsquo; 말풍선으로 나와요. 실제 후기 문장을 바꾸지 말고 그대로 넣어 주세요.
                비워두면 가져온 베스트 리뷰의 첫 문장을 써요.
              </>
            }
            htmlFor="reviewQuote"
            className="sm:col-span-2"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                id="reviewQuote"
                maxLength={80}
                className={inputClass}
                placeholder={quoteFromNotes(product.notes) || "예: 아이들이 온수풀에서 안 나오려고 했어요"}
                value={product.reviewQuote}
                onChange={(e) => setProduct({ reviewQuote: e.target.value })}
              />
              <label className="flex shrink-0 items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--color-accent)]"
                  checked={project.style.reviewCard}
                  onChange={(e) => editor.change("style", (s) => ({ ...s, reviewCard: e.target.checked }))}
                />
                영상에 후기 말풍선 넣기
              </label>
            </div>
          </Field>
          <label className="flex cursor-pointer items-start gap-3 sm:col-span-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={product.visited}
              onChange={(e) => setProduct({ visited: e.target.checked })}
            />
            <span>
              <span className="text-sm font-semibold">직접 다녀온 숙소예요 (1인칭 후기 말투)</span>
              <span className="block text-xs text-faint">
                켜면 &apos;너무 좋더라구요 · 힐링 제대로 하고왔어요&apos;처럼 경험담으로 써요. 안 가본 곳을 다녀온 것처럼 쓰면
                표시광고법상 기만 광고가 될 수 있어 꺼두면 추천 말투(&apos;딱 좋아요&apos;)로 바뀌어요.
              </span>
            </span>
          </label>
        </div>
      </Card>
      </>
      ) : null}

      {part === "photos" ? (
      <Card>
        <SectionTitle
          title={`사진·영상 ${assets.length}/${MAX_ASSETS}`}
          description="쓸 사진은 '↓ 최종에 넣기'로 아래 최종 장면 칸에 보내세요. 대본은 그것만으로 만들어요. 아무것도 안 넣으면 전부 후보로 써요."
          action={
            <div className="flex flex-wrap justify-end gap-1">
              {/* Like the live site: no 분류·모자이크·자동 영상 buttons here (classification runs on import). */}
              <label
                className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-fg"
                title="대본을 만들 때, 대사에 어울리는 무료 풍경 사진(CC0·CC BY·CC BY-SA) 1~2장을 장면 중간에 넣고 캡션에 출처를 붙여요."
              >
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--color-accent)]"
                  checked={project.style.autoScenery}
                  onChange={(e) => editor.change("style", (s) => ({ ...s, autoScenery: e.target.checked }))}
                />
                대본에 맞는 무료 풍경 컷 넣기
              </label>
              {reviewMarked.length > 0 ? (
                <>
                  <Button size="sm" variant="primary" loading={redoing === "flow"} disabled={busy || Boolean(redoing)} onClick={() => void redoReviewed("flow")}>
                    검수 표시 {reviewMarked.length}장 다시 만들기 (Flow)
                  </Button>
                  {canReplicate && reviewMarked.some((a) => a.review === "video") ? (
                    <Button size="sm" loading={redoing === "replicate"} disabled={busy || Boolean(redoing)} onClick={() => void redoReviewed("replicate")}>
                      영상만 Replicate로 다시
                    </Button>
                  ) : null}
                </>
              ) : null}
              {scriptPhotoIds.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  title="대본 장면에 들어간 사진만 골라요. 이대로 Flow·AI 영상 만들기를 누르면 돼요."
                  onClick={() => setPicked(new Set(scriptPhotoIds))}
                  className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-bold text-accent transition hover:bg-accent/15 disabled:opacity-50"
                >
                  대본에 쓰인 사진 선택 ({scriptPhotoIds.length}장)
                </button>
              ) : null}
              {assets.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPicked(picked.size === assets.length ? new Set() : new Set(assets.map((a) => a.id)))}
                  className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg transition hover:border-faint disabled:opacity-50"
                >
                  {picked.size === assets.length ? "선택 해제" : `전체 선택 (${assets.length}장)`}
                </button>
              ) : null}
              {canSeason ? (
                <label
                  className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg"
                  title="사진을 AI 영상으로 만들기 전에, 이 계절 느낌을 입힌 9:16 이미지로 먼저 바꿔요."
                >
                  계절
                  <select
                    aria-label="계절 이미지 계절"
                    className="rounded-md bg-transparent py-0.5 text-xs font-semibold outline-none"
                    value={project.style.season}
                    disabled={busy}
                    onChange={(e) => editor.change("style", (s) => ({ ...s, season: e.target.value as Season }))}
                  >
                    {SEASONS.map((value) => (
                      <option key={value} value={value}>
                        {value === "auto" ? `자동 (지금은 ${SEASON_LABELS[resolveSeason("auto")]})` : SEASON_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {canSeason && pickedAssets.length > 0 ? (
                <Button
                  size="sm"
                  onClick={() => void seasonImages(pickedAssets, "batch")}
                  loading={seasoning === "batch"}
                  disabled={uploading || busy}
                  title={`사진을 ${SEASON_LABELS[season]} 느낌의 9:16 이미지로 먼저 바꿔요. 한 장에 약 ${Math.round(SEASON_IMAGE_COST_USD * KRW_PER_USD)}원 · 제미나이 나노바나나 2.1 요금`}
                >
                  선택한 {pickedAssets.length}장 {SEASON_LABELS[season]} 이미지로 · 약{" "}
                  {Math.round(pickedAssets.length * SEASON_IMAGE_COST_USD * KRW_PER_USD).toLocaleString("ko-KR")}원
                </Button>
              ) : null}
              {pickedAssets.length > 0 ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void sendToFlow(pickedAssets, "video")}
                  loading={flowSending === "video"}
                  disabled={uploading || busy || flowSending !== null}
                  title="사진마다 쓴 영상 프롬프트로 Google Flow에서 영상을 만들어 붙여요. Flow 크레딧 사용 · 메이 Flow 도우미 필요"
                >
                  선택한 사진 {pickedAssets.length}장 Google Flow로 영상 만들기
                </Button>
              ) : null}
              {pickedAssets.length > 0 ? (
                <Button
                  size="sm"
                  onClick={() => void sendToFlow(pickedAssets, "image")}
                  loading={flowSending === "image"}
                  disabled={uploading || busy || flowSending !== null}
                  title="계절감·대본 문장에 맞춘 9:16 이미지를 Google Flow(나노바나나 Pro)로 만들어 사진 자리에 넣어요. Flow 크레딧 사용 · 메이 Flow 도우미 필요"
                >
                  선택한 사진 {pickedAssets.length}장 Flow로 고품질 이미지 만들기
                </Button>
              ) : null}
              {canReplicate && pickedAssets.length > 0 ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void animateAll(pickedAssets)}
                  loading={batching}
                  disabled={uploading}
                  title={`한 장에 약 $${clipCost} (약 ${Math.round(clipCost * KRW_PER_USD)}원) · Replicate 요금`}
                >
                  선택한 사진 {pickedAssets.length}장 싼 AI 영상으로(Replicate) · 약 {Math.round(pickedAssets.length * clipCost * KRW_PER_USD).toLocaleString("ko-KR")}원
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="primary"
                onClick={() => fileInput.current?.click()}
                loading={uploading}
                disabled={assets.length >= MAX_ASSETS || batching}
              >
                사진·영상 추가
              </Button>
            </div>
          }
        />
        <input
          ref={fileInput}
          type="file"
          accept={MEDIA_ACCEPT}
          multiple
          hidden
          onChange={(e) => e.target.files && void upload(e.target.files)}
        />
        {canReplicate || canSeason ? (
          <p className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs font-semibold text-warning">
            ⚠️ {REPLICATE_KEEP_NOTICE}
          </p>
        ) : null}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={cx(
            "rounded-xl border-2 border-dashed p-3 transition",
            dragOver ? "border-accent bg-accent/5" : "border-line",
          )}
        >
          {assets.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex w-full flex-col items-center gap-2 py-10 text-sm text-muted"
            >
              <span className="text-3xl">📷</span>
              사진·영상을 끌어다 놓거나 눌러서 선택하세요 (JPG·PNG·WEBP 15MB, MP4·MOV·WEBM 100MB)
            </button>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4">
              {assets.map((asset, i) => (
                <li key={asset.id} className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface-2">
                  {/* 메이 12/13: 휴대폰도 한 줄에 2개. 카드 안 버튼·선택 칸은 카드 폭을 넘지 않게(min-w-0) 줄였다. */}
                  <div className="relative aspect-[4/5]">
                    {asset.videoFile ? (
                      <GridClip
                        src={projectFileUrl(project.id, asset.videoFile)}
                        poster={projectFileUrl(project.id, asset.file)}
                        label={`${asset.label} AI 영상`}
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- user media served by our own API
                      <img src={projectFileUrl(project.id, asset.file)} alt={asset.label} className="size-full object-cover" />
                    )}
                    {asset.videoFile ? null : asset.animateJobId || asset.seasonJobId ? (
                      <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40 text-xs font-bold text-white">
                        {asset.seasonJobId ? "계절 이미지 만드는 중…" : "만드는 중…"}
                        {asset.animateJobId ? (
                          // 메이 12/13: 「만드는 중」에서 안 넘어가면 버튼이 막혀 다시 만들 수 없었다.
                          <button
                            type="button"
                            onClick={() => void stopAnimate(editor, project.id, asset.id).catch((error) => toast.error(errorMessage(error)))}
                            className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-bold text-fg"
                          >
                            멈추기
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                    <span className="absolute top-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-bold text-white">
                      {i === 0 ? "1 · 훅" : i + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`${asset.label} 크게 보기`}
                      title="크게 보기"
                      onClick={() =>
                        setZoom({
                          label: asset.label || "사진",
                          image: projectFileUrl(project.id, asset.file),
                          video: asset.videoFile ? projectFileUrl(project.id, asset.videoFile) : undefined,
                          original: asset.preSeasonFile ? projectFileUrl(project.id, asset.preSeasonFile) : undefined,
                        })
                      }
                      className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-bold text-white hover:bg-black/85"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.5-3.5M11 8v6M8 11h6" />
                      </svg>
                      {/* 휴대폰은 사진이 좁아 「선택」과 겹쳐서 돋보기만 */}
                      <span className="hidden sm:inline">확대</span>
                    </button>
                    {(
                      <label
                        className="absolute bottom-2 left-2 flex cursor-pointer items-center gap-1.5 rounded-md bg-black/70 px-2 py-1 text-[11px] font-bold text-white"
                        title="체크한 사진을 한 번에 Flow 이미지·영상, 계절 이미지, AI 영상으로 만들어요"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--color-accent)]"
                          checked={picked.has(asset.id)}
                          disabled={busy || Boolean(asset.animateJobId || asset.seasonJobId)}
                          onChange={(e) =>
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(asset.id);
                              else next.delete(asset.id);
                              return next;
                            })
                          }
                        />
                        선택
                      </label>
                    )}
                    {asset.videoFile ? (
                      <span className="absolute top-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {asset.season ? `${SEASON_LABELS[asset.season]} · 영상` : "영상"}
                      </span>
                    ) : asset.season ? (
                      <span className="absolute top-2 right-2 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {SEASON_LABELS[asset.season]} 이미지
                      </span>
                    ) : asset.fromReview ? (
                      <span className="absolute top-2 right-2 rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        후기{asset.originalFile ? " · 모자이크" : ""}
                      </span>
                    ) : asset.originalFile ? (
                      <span className="absolute top-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        모자이크
                      </span>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 flex-col gap-2 p-2">
                    {lineOf(asset.id) ? (
                      <p className="line-clamp-2 rounded-md bg-accent/[0.06] px-2 py-1 text-[11px] leading-snug text-fg" title={lineOf(asset.id)}>
                        🎬 {lineOf(asset.id)}
                      </p>
                    ) : (
                      <p className="px-2 py-1 text-[11px] text-faint">아직 장면에 안 쓰였어요</p>
                    )}
                    <Button
                      size="sm"
                      variant={asset.final ? "ghost" : "primary"}
                      onClick={() =>
                        editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, final: !a.final } : a)))
                      }
                      disabled={busy}
                    >
                      {asset.final ? "↑ 최종에서 빼기" : "↓ 최종에 넣기"}
                    </Button>
                    <input
                      aria-label={`${i + 1}번 사진 라벨`}
                      className={cx(inputClass, "py-1.5 text-xs")}
                      placeholder="라벨 (오션뷰, 객실…)"
                      maxLength={30}
                      value={asset.label}
                      onChange={(e) =>
                        editor.change("assets", (list) =>
                          list.map((a) => (a.id === asset.id ? { ...a, label: e.target.value } : a)),
                        )
                      }
                    />
                    {/* 메이 12/13: 크롬 「동영상을 다른 이름으로 저장」이 안 되는 사람이 있어서 직접 저장 버튼 */}
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          void saveFromUrl(projectFileUrl(project.id, asset.file), `${i + 1}번_${asset.label || "사진"}.jpg`).catch((error) =>
                            toast.error(errorMessage(error)),
                          )
                        }
                        className="flex-1 rounded-md border border-line bg-surface px-2 py-1.5 font-semibold text-fg hover:border-accent"
                      >
                        ⬇ 이미지
                      </button>
                      {asset.videoFile ? (
                        <button
                          type="button"
                          onClick={() =>
                            void saveFromUrl(
                              projectFileUrl(project.id, asset.videoFile!),
                              `${i + 1}번_${asset.label || "영상"}.${asset.videoFile!.split(".").pop() || "mp4"}`,
                            ).catch((error) => toast.error(errorMessage(error)))
                          }
                          className="flex-1 rounded-md border border-line bg-surface px-2 py-1.5 font-semibold text-fg hover:border-accent"
                        >
                          ⬇ 영상
                        </button>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAsset(asset.id)}
                      className="self-center text-sm text-muted underline-offset-2 hover:text-danger hover:underline"
                    >
                      삭제
                    </button>
                    <details className="text-xs">
                      <summary className="cursor-pointer text-muted hover:text-fg">더보기</summary>
                      <div className="mt-2 flex flex-col gap-2">
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => moveAsset(i, -1)} disabled={i === 0} aria-label="앞으로">
                        ←
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => moveAsset(i, 1)}
                        disabled={i === assets.length - 1}
                        aria-label="뒤로"
                      >
                        →
                      </Button>
                    </div>
                    {asset.credit ? (
                      <a
                        href={asset.credit.url}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate text-[11px] text-muted underline-offset-2 hover:text-fg hover:underline"
                        title={`${asset.credit.title} — ${asset.credit.author} (${asset.credit.license}). 캡션에 출처가 자동으로 들어가요.`}
                      >
                        무료 풍경 · {asset.credit.license} · {asset.credit.author}
                      </a>
                    ) : null}
                    {asset.originalFile ? (
                      <button
                        type="button"
                        onClick={() => void blurFaces(asset.id)}
                        disabled={facing !== null}
                        className="self-end text-xs text-muted underline-offset-2 hover:text-fg hover:underline disabled:opacity-50"
                      >
                        {facing === asset.id ? "되돌리는 중…" : "모자이크 취소"}
                      </button>
                    ) : null}
                    {/* 검수 (우리 검수 페이지 방식): 좋음 / 이미지 다시 / 영상만 다시 / 빼기 + 고칠 점 버튼 + 한국어 메모 */}
                    <div className={cx("rounded-lg border p-2", asset.review && asset.review !== "ok" ? "border-warning/60 bg-warning/5" : "border-line")}>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-muted">검수</span>
                        {asset.revision ? <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">다시 만듦 v{asset.revision}</span> : null}
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-1" role="radiogroup" aria-label={`${asset.label} 검수`}>
                        {([
                          ["ok", "좋음"],
                          ["image", "이미지 다시"],
                          ["video", "영상만 다시"],
                          ["drop", "빼기"],
                        ] as const).map(([value, text]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={(asset.review ?? "ok") === value}
                            onClick={() => setReview(asset.id, { review: value })}
                            className={cx(
                              "rounded-md border px-1 py-1 text-[11px] font-semibold",
                              (asset.review ?? "ok") === value ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-faint",
                            )}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                      {asset.review === "image" || asset.review === "video" ? (
                        <>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {REVIEW_FIXES.filter((f) => f.for === "both" || f.for === asset.review).map((f) => {
                              const on = asset.reviewFixes?.includes(f.id) ?? false;
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() =>
                                    setReview(asset.id, {
                                      reviewFixes: on ? (asset.reviewFixes ?? []).filter((x) => x !== f.id) : [...(asset.reviewFixes ?? []), f.id],
                                    })
                                  }
                                  className={cx("rounded-full border px-2 py-0.5 text-[11px]", on ? "border-accent bg-accent/10 font-semibold text-accent" : "border-line text-muted")}
                                >
                                  {f.label}
                                </button>
                              );
                            })}
                          </div>
                          <input
                            className={cx(inputClass, "mt-1.5 py-1 text-xs")}
                            maxLength={300}
                            placeholder="고칠 점을 한국어로 (예: 오른쪽 파라솔이 사라졌어, 원래대로)"
                            value={asset.reviewNote ?? ""}
                            onChange={(e) => setReview(asset.id, { reviewNote: e.target.value })}
                          />
                        </>
                      ) : null}
                    </div>
                    <label className="flex flex-col items-stretch gap-1 text-xs font-semibold text-muted sm:flex-row sm:items-center sm:gap-2" title="AI 이미지에 누가 나오는지: 장소만 · 엄마가 폰으로 찍은 1인칭 · 우리 가족(설정의 가족 사진)">
                      사람
                      <select
                        aria-label={`${asset.label} 사람`}
                        className="w-full min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 text-xs text-fg"
                        value={effectivePeople(asset.people ?? defaultPeople(asset.label), asset.label)}
                        onChange={(e) =>
                          editor.change("assets", (list) =>
                            list.map((a) => (a.id === asset.id ? { ...a, people: e.target.value as PeopleMode } : a)),
                          )
                        }
                      >
                        <option value="none">없음 (장소만)</option>
                        <option value="pov">1인칭 (엄마 폰 촬영)</option>
                        {isSharedBath(asset.label) ? (
                          <option value="family" disabled>
                            우리 가족 (남녀 따로 쓰는 탕이라 안 돼요)
                          </option>
                        ) : (
                          <option value="family">우리 가족{settings?.familyPhotoFile ? "" : " (설정에 사진 없음)"}</option>
                        )}
                      </select>
                    </label>
                    <label className="flex flex-col items-stretch gap-1 text-xs font-semibold text-muted sm:flex-row sm:items-center sm:gap-2" title="실내 사진은 계절 이미지에서 창밖만 바뀌고 방 안엔 눈·비가 들어가지 않아요. 사진 분류 때 AI가 미리 정해 두고, 틀리면 여기서 고쳐요.">
                      장소
                      <select
                        aria-label={`${asset.label} 장소`}
                        className="w-full min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 text-xs text-fg"
                        value={asset.place ?? ""}
                        onChange={(e) =>
                          editor.change("assets", (list) =>
                            list.map((a) => (a.id === asset.id ? { ...a, place: (e.target.value || undefined) as "indoor" | "outdoor" | undefined } : a)),
                          )
                        }
                      >
                        {asset.place ? null : <option value="">자동 (AI가 사진 보고 판단)</option>}
                        <option value="indoor">실내 (창밖만 계절)</option>
                        <option value="outdoor">실외 (눈·단풍 등 계절)</option>
                      </select>
                    </label>
                    {canSeason && !asset.videoFile && !asset.animateJobId ? (
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          className="flex-1"
                          onClick={() => void seasonImages([asset], asset.id)}
                          loading={seasoning === asset.id || Boolean(asset.seasonJobId)}
                          disabled={busy || Boolean(asset.seasonJobId)}
                          title={`사진을 ${SEASON_LABELS[season]} 느낌의 9:16 이미지로 바꿔요 (약 ${Math.round(SEASON_IMAGE_COST_USD * KRW_PER_USD)}원). 원본은 보관돼요.`}
                        >
                          {asset.season ? `${SEASON_LABELS[season]} 이미지 다시` : `${SEASON_LABELS[season]} 이미지로`}
                        </Button>
                        {asset.preSeasonFile ? (
                          <button
                            type="button"
                            onClick={() => void undoSeason(asset.id)}
                            disabled={busy}
                            className="shrink-0 text-xs text-muted underline-offset-2 hover:text-fg hover:underline disabled:opacity-50"
                          >
                            원래 사진
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    <AssetVideoClip
                      projectId={project.id}
                      asset={asset}
                      editor={editor}
                      canReplicate={canReplicate}
                      locked={busy}
                      hasFamilyPhoto={Boolean(settings?.familyPhotoFile)}
                    />
                      </div>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {(project.spareAssets ?? []).length > 0 ? (
          <SpareTray
            project={project}
            busy={busy}
            onZoom={setZoom}
            onSwap={async (spareId, replaceId) => {
              try {
                await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/spare`, { method: "POST", json: { spareId, replaceId } }));
                toast.success(replaceId ? "사진을 바꿨어요. 그 사진을 쓰던 장면에도 새 사진이 들어가요." : "사진을 넣었어요.");
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          />
        ) : null}
        {/* 최종 장면: photos sent down with "↓ 최종에 넣기" — the script uses only these. */}
        <div className="mt-6 rounded-2xl border-2 border-dashed border-accent/30 bg-accent/[0.03] p-4">
          <h3 className="text-sm font-bold">
            최종 장면 <span className="text-accent">{assets.filter((a) => a.final).length}</span>
          </h3>
          {assets.some((a) => a.final) ? (
            <>
              <p className="mt-1 text-xs text-muted">대본은 이 사진들만으로 만들어요. 순서는 위 사진 순서를 따라요. 넣고 뺀 뒤에는 대본을 다시 만들어 주세요.</p>
              <ol className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {assets
                  .filter((a) => a.final)
                  .map((a, n) => (
                    <li key={a.id} className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-line bg-surface">
                      {/* eslint-disable-next-line @next/next/no-img-element -- user media served by our own API */}
                      <img src={projectFileUrl(project.id, a.file)} alt={a.label} className="aspect-[4/5] w-full object-cover" />
                      <span className="absolute top-1 left-1 rounded bg-black/70 px-1 text-[10px] font-bold text-white">{n + 1}</span>
                      <button
                        type="button"
                        onClick={() => editor.change("assets", (list) => list.map((x) => (x.id === a.id ? { ...x, final: false } : x)))}
                        className="block w-full py-1 text-[11px] text-muted hover:text-danger"
                      >
                        빼기
                      </button>
                    </li>
                  ))}
              </ol>
            </>
          ) : (
            <p className="mt-1 text-xs text-muted">아직 비어 있어요. 위 사진에서 &lsquo;↓ 최종에 넣기&rsquo;를 누르면 여기로 와요. 비어 있으면 위 사진 전부를 후보로 써요.</p>
          )}
        </div>
        <p className="mt-3 text-xs text-faint">
          순서를 바꾼 뒤에는 대본을 다시 만들어야 장면에 반영돼요. 사진만 있으면 천천히 확대·이동하는 효과가 들어가고, 영상이
          있으면 그 영상이 재생돼요.{" "}
          {canReplicate ? (
            "사진을 선택하고 위 ‘Google Flow로 영상 만들기’나 ‘싼 AI 영상으로’를 누르면 돼요. 한 장 만들 때마다 AI 영상 요금이 조금씩 나가요."
          ) : (
            <>
              <button type="button" onClick={openSettings} className="text-accent underline-offset-2 hover:underline">
                설정에서 AI 영상 키
              </button>
              를 넣으면 사진을 움직이는 영상으로 바로 바꿀 수 있어요.
            </>
          )}
        </p>
      </Card>
      ) : null}
      <MediaZoom item={zoom} onClose={() => setZoom(null)} />
    </div>
  );
}

/**
 * 안 고른 사진 (메이 2026-12-11): listing photos the AI left out. Each can fill an empty slot or take the place of a chosen
 * photo (and of that photo in every scene); the photo it replaces comes down here, so nothing is lost.
 */
function SpareTray({
  project,
  busy,
  onZoom,
  onSwap,
}: {
  project: Project;
  busy: boolean;
  onZoom: (item: ZoomItem) => void;
  onSwap: (spareId: string, replaceId?: string) => Promise<void>;
}) {
  const spare = project.spareAssets ?? [];
  const full = project.assets.length >= MAX_ASSETS;
  const [target, setTarget] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  return (
    <details className="mt-4 rounded-2xl border border-line bg-surface-2 p-4">
      <summary className="cursor-pointer text-sm font-bold">
        안 고른 사진 <span className="text-accent">{spare.length}</span>장
        <span className="ml-2 text-xs font-normal text-muted">AI가 20장에서 뺀 쿠팡 사진이에요. 마음에 드는 사진으로 바꿔 넣을 수 있어요.</span>
      </summary>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
        {spare.map((asset) => {
          const src = projectFileUrl(project.id, asset.file);
          const choice = target[asset.id] ?? (full ? "" : "add");
          return (
            <li key={asset.id} className="overflow-hidden rounded-xl border border-line bg-surface">
              <button
                type="button"
                onClick={() => onZoom({ label: asset.label || "사진", image: src })}
                className="block aspect-[4/5] w-full bg-surface-3 bg-cover bg-center"
                style={{ backgroundImage: `url(${src})` }}
                aria-label={`${asset.label || "사진"} 크게 보기`}
              />
              <div className="space-y-1.5 p-2">
                <p className="truncate text-xs font-semibold">{asset.label || "사진"}</p>
                <select
                  aria-label={`${asset.label || "사진"} 넣을 자리`}
                  value={choice}
                  onChange={(e) => setTarget((t) => ({ ...t, [asset.id]: e.target.value }))}
                  className="w-full rounded-lg border border-line bg-surface px-1.5 py-1 text-xs"
                >
                  {full ? <option value="">바꿀 사진 고르기</option> : <option value="add">빈 자리에 넣기</option>}
                  {project.assets.map((a, i) => (
                    <option key={a.id} value={a.id}>
                      {i + 1}번 {a.label || "사진"}와 바꾸기
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !choice || working !== null}
                  onClick={async () => {
                    setWorking(asset.id);
                    await onSwap(asset.id, choice === "add" ? undefined : choice);
                    setWorking(null);
                  }}
                  className="w-full rounded-lg bg-accent px-2 py-1 text-xs font-bold text-white disabled:opacity-40"
                >
                  {working === asset.id ? "넣는 중…" : "넣기"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * An AI clip in the photo grid. It used to autoplay for every card at once — on an iPhone 10~20 videos decoding together
 * crashed the tab (메이 12/13 「이 페이지를 열 수 없음」). Now a clip plays only while on screen, and on a phone only after a
 * tap, one at a time.
 */
let playingClip: HTMLVideoElement | null = null;

function GridClip({ src, poster, label }: { src: string; poster: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [phone] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || phone) return;
    el.muted = true;
    const seen = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) void el.play().catch(() => {});
      else el.pause();
    });
    seen.observe(el);
    return () => {
      seen.disconnect();
      el.pause();
    };
  }, [phone]);

  function toggle() {
    const el = ref.current;
    if (!el || !phone) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    if (playingClip && playingClip !== el) playingClip.pause();
    playingClip = el;
    el.muted = true;
    void el.play().catch(() => {});
  }

  return (
    <>
      <video
        ref={ref}
        src={src}
        poster={poster}
        muted
        loop
        playsInline
        preload={phone ? "none" : "metadata"}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onClick={toggle}
        aria-label={label}
        className="size-full object-cover"
      />
      {phone && !playing ? (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/60 px-3 py-1.5 text-sm font-bold text-white">▶ AI 영상</span>
        </span>
      ) : null}
    </>
  );
}
