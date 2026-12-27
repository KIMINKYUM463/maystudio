"use client";

import { MediaZoom, type ZoomItem } from "./MediaZoom";
import { fixText, REVIEW_FIXES } from "@/lib/script/review-fixes";
import { openSettings } from "@/components/settings/SettingsDialog";
import { fetchPageWithHelper, helperFetchFailMessage, helperOlderThan, helperPresent, helperVersion, lastHelperFetchError, staleHelperConnection, photoDataUrl, sendFlowBatch, verticalPhotoDataUrl, type FlowJob } from "@/lib/client/flow-helper";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { labelHints, buildVideoPrompt, detectPromptType, finalVideoPrompt, pickedMoveLine } from "@/lib/script/video-prompts";
import { toast } from "@/components/toast";
import { Button, Card, Field, inputClass, SectionTitle, cx } from "@/components/ui";
import { api, errorMessage, projectFileUrl } from "@/lib/client/api";
import { saveFromUrl } from "@/lib/client/save-file";
import { videoPoster } from "@/lib/client/video-poster";
import { planMediaUpload } from "@/lib/media-pair";
import { animateTargets, type PhotoGroup } from "@/lib/photo-groups";
import { quoteFromNotes } from "@/lib/review-quote";
import { refLook, refReelFor } from "@/lib/stay-ref";
import { CLIP_COST_USD, OMNI_MODEL_ID, DEFAULT_REPLICATE_MODEL, KRW_PER_USD, RETIRED_REPLICATE_MODELS, SEASON_IMAGE_COST_USD, STEAM_COVER_COST_USD } from "@/lib/replicate-models";
import { isHotWaterLabel, isPoolLabel, buildSeasonPrompt, assetPeople, assetShowsPeople,
  isOtherPeoplePhoto, needsNewImageFirst, OTHER_PEOPLE_VIDEO_BLOCK, assetVideoPeople, isSharedBath, resolveSeason, SEASON_LABELS, type PeopleMode } from "@/lib/script/season-prompts";
import { replicateReady, visionReady } from "@/lib/settings-view";
import { CATEGORIES, MAX_ASSETS, SEASONS, type Category, type Product, type Project, type Season } from "@/lib/types";
import { animatePath, AnimateNote, AssetVideoClip, keepPolling, REPLICATE_KEEP_NOTICE, stopAnimate, VIDEO_ACCEPT, waitForAnimate, type AnimateResult } from "./AssetVideoClip";
import type { StepProps } from "./useProjectEditor";
import { PhoneCoupangImport, type CopiedPage } from "./PhoneCoupangImport";
import { webFolder } from "@/lib/client/web-folder";
import { fetchSavedCoupangPage } from "@/lib/client/coupang-saved";
import { RefVideoCard } from "./RefVideoCard";
import { OwnPromptBox } from "./OwnPromptBox";
import { CropStrip, queueFocus } from "./CropStrip";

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
  // 제휴 링크는 업로드 문구 탭으로 옮김 (메이 12/22: 업로드하면서 쓰게)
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

/** 사진 목록 안에서 끌어 옮길 때 쓰는 표시 (밖에서 끌어오는 파일과 구분). */
const ASSET_MIME = "application/x-may-asset";
/** 메이 12/21: 「안 고른 사진」을 위 사진 칸으로 끌어 넣기 (사진 위 = 그 사진과 바꾸기, 빈 곳 = 빈 자리에 넣기). */
const SPARE_MIME = "application/x-may-spare";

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
  /** The photo open in the 「이 컷 고치기」 window. */
  const [editingId, setEditingId] = useState<string | null>(null);
  /** 「사진·영상 추가」 with 20 photos already: say how to make room (메이 12/15). */
  const [fullNotice, setFullNotice] = useState(false);
  /** 「다른 사진 고르기」 grid open in the edit window. */
  const [pickingOther, setPickingOther] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [assetOver, setAssetOver] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { product, assets } = project;
  // 메이 12/28 「새로고침해도 계속 만드는 중」: 받기는 「이 컷 고치기」 창이 열려 있을 때만 다시 시작돼서, 새로고침한 뒤
  // 사진 목록에서는 아무도 다 만든 영상을 받으러 가지 않았다 → 목록에서도 만드는 중인 사진은 저절로 받으러 간다.
  const resuming = useRef(new Set<string>());
  const pendingJobs = assets.filter((a) => a.animateJobId).map((a) => `${a.id}:${a.animateJobId}`).join(",");
  useEffect(() => {
    if (batching) return;
    for (const key of pendingJobs ? pendingJobs.split(",") : []) {
      if (resuming.current.has(key)) continue;
      resuming.current.add(key);
      const assetId = key.slice(0, key.indexOf(":"));
      void waitForAnimate(editor, project.id, assetId)
        .then(() => toast.success("다 만든 AI 영상을 받아서 붙였어요."))
        .catch((error) => toast.error(errorMessage(error)));
    }
  }, [pendingJobs, batching, editor, project.id]);
  const canReplicate = replicateReady(settings);
  // 메이 12/25: 설정 모델이 Gemini Omni면 버튼·안내에 「제미나이」로 (Replicate 아님)
  const omniVideo = settings?.replicateModel === OMNI_MODEL_ID;
  const videoApiLabel = omniVideo ? "제미나이 API" : "리플리케이트 API";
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
      // 메이 12/27 「휴대폰에서 숙소정보 수집이 너무 복잡해」: 메이 맥이 숙소지도 숙소들의 쿠팡 자료를 받아 두었으면 그걸로 바로 가져온다.
      // 없을 때만 「메이」 즐겨찾기 복사 칸을 연다.
      let savedPage: Awaited<ReturnType<typeof fetchSavedCoupangPage>> = null;
      if (viaHelper && webFolder() && /coupang\.com/.test(target) && !(await helperPresent(2000))) {
        savedPage = await fetchSavedCoupangPage(target);
        if (!savedPage) {
          setPhoneLink(target);
          return;
        }
      }
      if (viaHelper && !copiedPage && !savedPage)
        toast.info("쿠팡에서 객실·가격·사진을 읽는 중이에요. 보통 30초쯤, 방이 다 찬 숙소는 빈 날짜를 찾느라 3분까지 걸려요.");
      let helperPage = copiedPage ?? savedPage ?? (viaHelper ? await fetchPageWithHelper(target) : null);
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
      if (savedPage) {
        const day = savedPage.roomsDate ? `${Number(savedPage.roomsDate.slice(5, 7))}월 ${Number(savedPage.roomsDate.slice(8, 10))}일` : "";
        toast.info(
          savedPage.rooms
            ? `저장해 둔 쿠팡 숙소 자료로 바로 가져와요 (객실 ${savedPage.rooms}개).${day ? ` 가격은 ${day} 1박 기준이라 오늘과 다를 수 있어요.` : ""}`
            : "저장해 둔 쿠팡 숙소 자료로 바로 가져와요. 객실(방마다) 사진은 빠지니, 필요하면 「장면 사진」에서 직접 올려 주세요.",
        );
      } else if (helperPage && /coupang\.com\/(m\/)?tp\/products\//.test(target) && !/lodging-room["\s]|may-room-photos/.test(helperPage.html)) {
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
        // 메이 12/14 「도우미를 새로 받아 주셔야 쿠팡 수집을 해온다고 해줘」: 0.6.5까지는 쿠팡 탭을 끝없이 기다리다 멈췄다.
        else if (lastHelperFetchError === "timeout" && helperOlderThan(await helperVersion().catch(() => null), "0.6.6"))
          toast.error("메이 Flow 도우미를 새로 받아 주셔야 쿠팡에서 사진·객실을 가져와요. 위쪽 「Flow 도우미 받기」에서 새로 받아 설치한 뒤 이 화면을 새로고침해 주세요.");
        else toast.error(helperFetchFailMessage(lastHelperFetchError));
        // 웹사이트판은 사이트가 쿠팡을 직접 못 읽는다. 메이 12/14 「객실 칸을 못 찾았으면 없이라도 사진을 가져와야지」:
        // 그냥 멈추지 말고 쿠팡 페이지에서 「메이」로 복사해 붙여 넣는 칸을 바로 연다(도우미 없이 사진·객실이 들어온다).
        // 메이 12/14 「이 방법이 너무 복잡해, 수강생들 못 할 거야」: 실패했다고 「메이」 복사 칸을 자동으로 열지 않는다.
        if (webFolder()) return;
      }
      const { imported, project: next } = await editor.run(() =>
        api<{
          project: Project;
          imported: {
            fields: string[];
            images: number;
            foundImages: number;
            otherName: string | null;
            blurred?: number;
            reviewImages?: number;
            detailImages?: number;
            slotsLeft?: number;
            failedImages?: number;
            failReason?: string;
            photoPick?: "all" | "ai" | "failed" | "noKey";
            pickError?: string;
          };
        }>(`/api/projects/${project.id}/import`, { method: "POST", json: { url: target, withImages, withReviewPhotos, ...(helperPage ? { html: helperPage.html, htmlUrl: helperPage.url } : {}) } }),
      );
      if (copiedPage) setPhoneLink(null);
      const filled = imported.fields.filter((f) => f !== "sourceUrl" && f !== "platform").length;
      toast.success(
        `정보 ${filled}개, 사진 ${imported.images}장을 가져왔어요.${imported.reviewImages ? ` (후기 사진 ${imported.reviewImages}장은 손님이 찍은 사진이라 구도 참고용으로만 써요)` : ""}${imported.detailImages ? ` 쿠팡 대표 사진이 적어서 상세 설명 속 사진 ${imported.detailImages}장을 잘라 넣었어요.` : ""}${imported.blurred ? ` 사람이 나온 사진 ${imported.blurred}장은 얼굴을 모자이크했어요.` : ""}`,
      );
      if (imported.otherName) {
        toast.error(
          `링크의 숙소(${imported.otherName})가 입력된 숙소(${product.name})와 달라요. 이미 입력된 칸은 그대로 두었으니 이름·지역·특징을 확인해 주세요.`,
        );
      }
      // 메이 12/26 주렁주렁: 사진이 1장뿐이면 장면이 다 같은 사진이 된다 → 더 넣어 달라고 알린다
      if (withImages && imported.foundImages > 0 && next.assets.length < 5) {
        toast.error(`쓸 수 있는 사진이 ${next.assets.length}장뿐이라 장면마다 같은 사진이 반복돼요. 「장면 사진」 단계의 「사진·영상 추가」로 직접 찍은 사진이나 쓸 수 있는 사진을 더 넣어 주세요.`);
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
      // 메이 12/15 「사진이 그냥 쿠팡 1번부터 들어가 있네」: AI가 못 골랐으면 조용히 넘어가지 않고 알린다
      if (imported.photoPick === "noKey") {
        toast.info("AI 키(Gemini)가 없어서 사진을 쿠팡 순서대로 넣었어요. 설정에 Gemini 키를 넣고 「사진」 단계의 「AI로 사진 다시 고르기」를 누르면 좋은 사진으로 바꿔요.");
      } else if (imported.photoPick === "failed") {
        toast.error(
          `AI가 사진을 고르지 못해 쿠팡 순서대로 넣었어요${imported.pickError ? ` (${imported.pickError})` : ""}. 잠시 뒤 「사진」 단계의 「AI로 사진 다시 고르기」를 눌러 주세요.`,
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
  // 메이 12/17: 처음 보내는 사진은 세로로 자를 위치를 AI가 한 장씩 정해서(장당 5~8초) 1분 넘게 아무 표시 없이 멈춘 것처럼 보였다 → 「사진 준비 중 3/11」
  const [flowPrep, setFlowPrep] = useState<{ done: number; total: number } | null>(null);
  // 「AI로 사진 다시 고르기」 (메이 12/15): 키 없이·AI 실패로 쿠팡 순서대로 들어온 사진을 안 고른 사진까지 합쳐 다시 고른다
  const [repicking, setRepicking] = useState(false);
  async function repickPhotos() {
    if (!visionReady(settings)) {
      toast.info("AI로 사진을 고르려면 설정에 Gemini 키를 먼저 넣어 주세요.");
      openSettings();
      return;
    }
    setRepicking(true);
    try {
      const res = await editor.run(() => api<{ project: Project; kept: number; locked: number; rematched?: boolean }>(`/api/projects/${project.id}/spare`, { method: "PUT" }));
      toast.success(`AI가 사진 ${res.kept}장을 다시 골랐어요.${res.rematched ? " 대본 장면 사진도 다시 맞췄어요." : ""}${res.locked ? ` 고쳤거나 영상이 붙은 사진 ${res.locked}장(과 그 장면)은 그대로 뒀어요.` : ""} 빠진 사진은 「안 고른 사진」에 있어요.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRepicking(false);
    }
  }

  // Flow 결과는 Editor 가 받는다 — 어느 단계 화면에 있든 들어오게 (메이 12/15).

  async function sendToFlow(targets: typeof assets, kind: "image" | "video", given?: Record<string, string>) {
    // 메이 12/15 「메모를 그대로 프롬프트에 넣으면 안 되잖아」: 메모(문제 설명)는 AI가 「무엇을 바꿀지」 영어로 바꿔 넣는다
    let fixes: Record<string, string> = given ?? {};
    if (!given && targets.some((a) => a.reviewNote?.trim() && (a.review === "video" || a.review === "image"))) {
      const res = await api<{ jobs: Array<{ assetId: string; fix: string }> }>(`/api/projects/${project.id}/review?only=translate`, { method: "POST" }).catch(() => null);
      fixes = Object.fromEntries((res?.jobs ?? []).map((j) => [j.assetId, j.fix]));
    }
    if (targets.length === 0) return;
    // 메이 12/26: 쿠팡 사진 속 남(광고 모델)은 새 이미지를 먼저 — 영상으로 바로 보내지 않는다
    if (kind === "video" && targets.some((a) => needsNewImageFirst(a))) {
      const n = targets.filter((a) => needsNewImageFirst(a)).length;
      toast.error(`${OTHER_PEOPLE_VIDEO_BLOCK} (해당 사진 ${n}장)`);
      return;
    }
    setFlowSending(kind);
    try {
      // 메이 12/16: 장면에 손으로 넣은 사진은 AI 영상 프롬프트가 없다 → 보내기 전에 AI가 사진을 보고 써 둔다
      if (kind === "video" && targets.some((a) => !a.videoPrompt?.trim() && !a.videoPromptKo?.trim())) {
        const res = await editor
          .run(() => api<{ project: Project }>(`/api/projects/${project.id}/video-prompts`, { method: "POST", json: { assetIds: targets.map((a) => a.id) } }))
          .catch(() => null);
        if (res) targets = targets.map((a) => res.project.assets.find((x) => x.id === a.id) ?? a);
      }
      // 메이 12/21 「대본에 따라 사람 모습이 들어가게 · 기본으로 다 적용」: 이미지 보내기 전에 AI가 대본 문장으로 사람·손·행동을 정한다
      if (kind === "image") {
        const res = await editor
          .run(() => api<{ project: Project }>(`/api/projects/${project.id}/scene-plan`, { method: "POST", json: { assetIds: targets.map((a) => a.id) } }))
          .catch(() => null);
        if (res) {
          targets = targets.map((a) => res.project.assets.find((x) => x.id === a.id) ?? a);
          // 메이 12/22: 「문 열고 나가면」 문장에 새로 만든 문 컷(실내 사진에서 잘라 낸 문)도 같이 보낸다
          const added = res.project.assets.filter((a) => a.sceneDoor && !assets.some((x) => x.id === a.id));
          targets = [...added, ...targets];
        }
      }
      const season = resolveSeason(project.style.season);
      const jobs: FlowJob[] = [];
      const familyRef =
        kind === "image" && settings?.familyPhotoFile && targets.some((a) => assetPeople(a) === "family")
          ? await photoDataUrl(`/api/settings/family?v=${encodeURIComponent(settings.familyPhotoFile)}`)
          : undefined;
      setFlowPrep({ done: 0, total: targets.length });
      for (const asset of targets) {
        setFlowPrep({ done: jobs.length, total: targets.length });
        const people = assetVideoPeople(asset);
        const peopleMode = assetPeople(asset);
        const prompt =
          kind === "image"
            ? buildSeasonPrompt(season, lineOf(asset.id), {
                label: asset.label,
                place: asset.place,
                people: peopleMode,
                hand: asset.sceneHand,
                door: asset.sceneDoor,
                action: asset.sceneAction,
                hasPeople: assetShowsPeople(asset),
                otherPeople: isOtherPeoplePhoto(asset),
                familyMembers: settings?.familyMembers,
                momSleeves: settings?.momSleeves,
                faceHidden: settings?.familyFaceHidden,
                hasFamilyPhoto: peopleMode === "family" && Boolean(familyRef),
                look: refLook(refReelFor(project.product)),
              })
            : asset.videoPromptKo?.trim()
              ? // Flow 에이전트는 한국어도 알아들어서 수강생이 쓴 한국어를 그대로 보낸다.
                finalVideoPrompt(asset.videoPromptKo.trim(), people, settings?.familyFaceHidden)
              : pickedMoveLine(asset.videoMove, detectPromptType(asset.label, asset.group))
                ? finalVideoPrompt(pickedMoveLine(asset.videoMove, detectPromptType(asset.label, asset.group))!, people, settings?.familyFaceHidden)
                : asset.videoPrompt
                  ? finalVideoPrompt(asset.videoPrompt, people, settings?.familyFaceHidden)
                  : buildVideoPrompt(detectPromptType(asset.label, asset.group), people, settings?.familyFaceHidden);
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
              ? // 메이 12/17: 가로 원본을 그대로 보내면 Flow가 세로로 바꾸면서 장소를 새로 지어냈다 → 영상처럼 9:16으로 먼저 자른다
                // (계절 지시문도 「이미 9:16으로 잘린 사진」이라고 말한다). 이미 세로인 사진은 그대로.
                await verticalPhotoDataUrl(projectFileUrl(project.id, asset.preSeasonFile ?? asset.file), await photoFocusX(project.id, asset))
              : await verticalPhotoDataUrl(projectFileUrl(project.id, asset.file), await photoFocusX(project.id, asset)),
          prompt: (() => {
            const own = kind === "image" && asset.imagePromptKo?.trim() ? ` The creator's own description of this picture (Korean, follow it first): ${asset.imagePromptKo.trim()}` : "";
            const hinted = kind === "video" ? [prompt, labelHints(asset.label)].filter(Boolean).join(" ") : `${prompt}${own}`;
            // 메이 12/15 「메모하고 다시 생성했는데도 똑같이」: 고칠 점을 맨 끝(보호 문장 뒤)에 붙이면 Flow가 지난번 무빙 그대로 만들었다
            // → 맨 앞에 두고, 아래 문장과 부딪히면 고칠 점이 이긴다고 적는다.
            return fix
              ? `MOST IMPORTANT — fix from the last try (this wins over anything below, including the camera move): ${fix}. Make it clearly different from the last try. ${hinted}`
              : hinted;
          })(),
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
      setFlowPrep(null);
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
        for (const a of videos) await editor.run(() => api<AnimateResult>(animatePath(project.id, a.id), { method: "POST", json: { fix: fixes[a.id] } }));
        await Promise.all(videos.map((a) => waitForAnimate(editor, project.id, a.id)));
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

  /** 사진 목록 끌어 놓기 (메이 12/18 수강생 「드래그로도 순서 변경」): from 자리 사진을 to 자리로. */
  function moveAssetTo(from: number, to: number) {
    if (from === to) return;
    editor.change("assets", (list) => {
      if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  /** 「대본 순서로 정렬」 (메이 12/20): 대본 장면에 쓴 사진을 장면 순서대로 앞에, 안 쓴 사진은 원래 순서대로 뒤에. 끌어서 옮기기와 같이 쓴다 */
  function sortByScript(quiet = false) {
    const order = new Map<string, number>();
    project.scenes.forEach((sc, si) =>
      [sc.assetId, ...(sc.extraAssetIds ?? [])].forEach((aid) => {
        if (aid && !order.has(aid)) order.set(aid, si * 100 + order.size);
      }),
    );
    const sorted = assets
      .map((a, k) => ({ a, k }))
      .sort((x, y) => (order.get(x.a.id) ?? Infinity) - (order.get(y.a.id) ?? Infinity) || x.k - y.k)
      .map(({ a }) => a);
    if (sorted.some((a, k) => a.id !== assets[k]?.id)) {
      const ids = sorted.map((a) => a.id);
      editor.change("assets", (list) => ids.map((id) => list.find((a) => a.id === id)).filter((a): a is (typeof list)[number] => Boolean(a)).concat(list.filter((a) => !ids.includes(a.id))));
    }
    if (!quiet) toast.success("대본 장면 순서대로 정렬했어요.");
  }

  // 메이 12/20 「처음엔 대본 장면 순서대로 정렬」: 이 프로젝트의 장면 사진 화면을 처음 열 때 한 번만 자동 정렬.
  // 그 뒤 끌어서 바꾼 순서는 장면 사진을 바꿔도 그대로 둔다(다시 맞추려면 「대본 순서로 정렬」 버튼).
  useEffect(() => {
    if (part !== "photos" || scriptPhotoIds.length < 2) return;
    const key = `may-photo-sorted-${project.id}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      return;
    }
    sortByScript(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part, project.id, scriptPhotoIds.length >= 2]);

  // 블로그 사진 찾기 (메이 12/21 시험 중): 주소에 ?blogtest=1 이 있을 때만 보인다 — 메이 확인 전이라 수강생에겐 숨김.
  const [blogTest, setBlogTest] = useState(false);
  useEffect(() => setBlogTest(new URLSearchParams(window.location.search).has("blogtest")), []);

  async function swapSpare(spareId: string, replaceId?: string) {
    try {
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/spare`, { method: "POST", json: { spareId, replaceId } }));
      toast.success(replaceId ? "사진을 바꿨어요. 그 사진을 쓰던 장면에도 새 사진이 들어가요." : "사진을 넣었어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  function onDrop(event: DragEvent) {
    const spareId = event.dataTransfer.getData(SPARE_MIME);
    if (spareId) {
      event.preventDefault();
      setDragOver(false);
      if (assets.length >= MAX_ASSETS) toast.error("빈 자리가 없어요. 바꿀 사진 위에 놓아 주세요.");
      else if (!busy) void swapSpare(spareId);
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) return;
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
      // 메이 12/27 폰 「6개 요청했는데 처음 1개만 들어옴」: 하나가 다 붙을 때까지 다음을 안 보내서, 한 개 받기가 늦으면 나머지가 시작도 못 했다
      // → 전부 먼저 보내고(리플리케이트가 동시에 만든다), 다 된 것부터 하나씩 받아 붙인다.
      const started: typeof targets = [];
      for (const asset of targets) {
        try {
          await editor.run(() => api<AnimateResult>(animatePath(project.id, asset.id), { method: "POST", json: {} }));
          started.push(asset);
        } catch (error) {
          toast.error(`${asset.label || "사진"}: ${errorMessage(error)}`);
        }
      }
      await Promise.all(
        started.map((asset) =>
          waitForAnimate(editor, project.id, asset.id).then(
            () => void (ok += 1),
            (error) => void toast.error(`${asset.label || "사진"}: ${errorMessage(error)}`),
          ),
        ),
      );
      if (ok > 0) toast.success(`AI 영상 ${ok}개를 붙였어요.`);
      if (chosen) setPicked(new Set());
    } finally {
      setBatching(false);
    }
  }

  /** Photo → seasonal 9:16 image (the instructor's step before the AI clip). Clips already made are skipped. */
  async function seasonImages(targets: typeof assets, key: string, allowClip = false) {
    const todo = targets.filter((a) => (allowClip || !a.videoFile) && !a.animateJobId);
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
      if (ok > 0 && todo.every((a) => a.videoFile)) toast.success("새 이미지를 만들었어요. 마음에 들면 「이 이미지로 영상 다시 만들기」를 눌러 주세요.");
      else if (ok > 0) toast.success(`${SEASON_LABELS[season]} 이미지 ${ok}장으로 바꿨어요. 마음에 들면 AI 영상으로 만들어 보세요.`);
    } finally {
      setSeasoning(null);
    }
  }

  /** Draft image on a photo with a clip: make the new clip from it (the old clip stays until it is done), or throw it away. */
  const [draftAnimating, setDraftAnimating] = useState<string | null>(null);
  async function animateDraft(asset: (typeof assets)[number]) {
    setDraftAnimating(asset.id);
    try {
      // 폰 촬영 images have nobody in them, so only 등장인물 or a photo that already shows people keeps people.
      // Nothing picked and the photo not looked at yet → the server checks it for people (메이 12/21).
      const peopleMode = asset.people || asset.hasPeople !== undefined ? assetVideoPeople(asset) : undefined;
      await editor.run(() => api<AnimateResult>(animatePath(project.id, asset.id), { method: "POST", json: { fromDraft: true, peopleMode } }));
      await waitForAnimate(editor, project.id, asset.id);
      toast.success("새 이미지로 영상을 다시 만들었어요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDraftAnimating(null);
    }
  }
  async function replaceImage(asset: (typeof assets)[number], file: File) {
    try {
      const form = new FormData();
      form.append("file", file);
      await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/assets/${encodeURIComponent(asset.id)}/flow-image`, { method: "POST", body: form }));
      toast.success(asset.videoFile ? "사진을 올렸어요. 마음에 들면 「이 이미지로 영상 다시 만들기」를 눌러 주세요." : "사진을 바꿨어요. 「원래 사진으로」를 누르면 되돌아가요.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  async function promoteDraft(assetId: string) {
    try {
      await editor.run(() => api<{ project: Project }>(seasonPath(project.id, assetId), { method: "PATCH" }));
      toast.success("사진을 새 이미지로 바꿨어요. 영상은 그대로예요.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function discardDraft(assetId: string) {
    try {
      await editor.run(() => api<{ project: Project }>(`${seasonPath(project.id, assetId)}?draft=1`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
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
  // 첫 컷이 겨울 온천이면 그 한 장은 Pro로 만들어진다 (season-asset seasonModelFor와 같은 규칙)
  const hookIds = new Set([project.scenes[0]?.assetId, ...(project.scenes[0]?.extraAssetIds ?? [])].filter(Boolean));
  // 메이 12/16: 훅 장면의 온천·수영장 사진은 Pro (season-asset hookUsesPro와 같은 규칙)
  const proCount = pickedAssets.filter((a) => hookIds.has(a.id) && (isHotWaterLabel(a.label) || isPoolLabel(a.label))).length;
  const steamCover = proCount > 0;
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

      {/* 메이 12/26 주렁주렁: 쿠팡 입장권이 「입장권」으로 들어오자 레퍼런스 칸이 사라졌다 → 분류와 상관없이 늘 보인다 */}
      <RefVideoCard project={project} editor={editor} settings={settings} />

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
        </div>
      </Card>
      </>
      ) : null}

      {part === "photos" ? (
      <Card>
        <SectionTitle
          title={`사진·영상 ${assets.length}/${MAX_ASSETS}`}
          description="이 숙소 사진이에요. 사진을 누르면 선택되고, 「✏️ 이 컷 고치기」로 한 장씩 고쳐요."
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
              <button
                type="button"
                disabled={busy || repicking}
                title="쿠팡 순서대로 들어온 사진을 AI가 안 고른 사진까지 합쳐 다시 골라요(물·대표 시설·객실 위주). 장면에 쓰였거나 AI로 고친 사진은 그대로 둬요."
                onClick={() => void repickPhotos()}
                className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-fg transition hover:border-accent disabled:opacity-50"
              >
                {repicking ? "AI가 고르는 중…" : "AI로 사진 다시 고르기"}
              </button>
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
              {assets.length > 0 && picked.size < assets.length ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPicked(new Set(assets.map((a) => a.id)))}
                  className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg transition hover:border-faint disabled:opacity-50"
                >
                  전체 선택 ({assets.length}장)
                </button>
              ) : null}
              {/* 메이 12/16 「선택 취소 버튼 넣기」: 한 장이라도 고르면 바로 전부 풀 수 있게 */}
              {picked.size > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPicked(new Set())}
                  className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg transition hover:border-faint disabled:opacity-50"
                >
                  선택 취소 ({picked.size}장)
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
              {/* 메이 12/25 「사람 넣기·장소만(사람 없이) 버튼을 밖으로 빼서 처음부터 그렇게 생성」 — 카드에서 직접 고른 사진은 그대로 */}
              <label
                className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg"
                title="이 영상 사진 전체에 사람을 넣을지 정해요. 자동은 레퍼런스 영상을 따라가요(레퍼런스에 사람이 없으면 사람 없이). 사진 카드에서 직접 고른 사진은 고른 그대로예요."
              >
                사람
                <select
                  aria-label="사진 전체 사람"
                  className="rounded-md bg-transparent py-0.5 text-xs font-semibold outline-none"
                  value={project.style.peopleMode ?? "auto"}
                  disabled={busy}
                  onChange={(e) => editor.change("style", (s) => ({ ...s, peopleMode: e.target.value as "auto" | "people" | "place" }))}
                >
                  <option value="auto">자동 (레퍼런스대로)</option>
                  <option value="people">사람 넣기 (어울리는 1~2장)</option>
                  <option value="place">장소만 (사람 없이)</option>
                </select>
              </label>
              <Button
                size="sm"
                variant="primary"
                onClick={() => (assets.length >= MAX_ASSETS ? setFullNotice(true) : fileInput.current?.click())}
                loading={uploading}
                disabled={batching}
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
        {fullNotice && assets.length >= MAX_ASSETS ? (
          <div id="full-notice" className="mb-3 flex scroll-mt-24 flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent/[0.06] px-3 py-2 text-sm">
            <p className="font-semibold">사진이 {MAX_ASSETS}장 꽉 찼어요. 쓰지 않을 사진을 지우면 더 넣을 수 있어요.</p>
            {(() => {
              const unused = assets.filter((a) => !lineOf(a.id));
              // 대본이 아직 없으면 전부 「안 쓴 사진」이라 한꺼번에 지우기는 내놓지 않는다.
              return unused.length > 0 && unused.length < assets.length ? (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    if (!window.confirm(`장면에 안 쓴 사진 ${unused.length}장을 삭제할까요? AI 영상도 같이 지워지고 되돌릴 수 없어요.`)) return;
                    for (const a of unused) await removeAsset(a.id);
                    setFullNotice(false);
                    toast.success(`사진 ${unused.length}장을 지웠어요. 이제 「사진·영상 추가」를 눌러 주세요.`);
                  }}
                >
                  장면에 안 쓴 사진 {unused.length}장 삭제
                </Button>
              ) : null;
            })()}
            <span className="text-xs text-muted">또는 카드마다 있는 「삭제」로 한 장씩 지워요.</span>
            <button type="button" onClick={() => setFullNotice(false)} className="ml-auto text-xs text-muted hover:text-fg">
              닫기
            </button>
          </div>
        ) : null}
        {/* 메이 12/15 「이미지는 이미지대로, Flow는 Flow대로 구분이 있어야 하는데 다 섞여 있어」: 행 = 이미지/영상, 열 = 바로 만들기/Flow */}
        <div className="mb-3 overflow-x-auto rounded-xl border border-line bg-surface p-3">
          <div className="grid min-w-[560px] grid-cols-[64px_1fr_1fr] items-center gap-2 text-sm">
            <p className="text-xs font-bold text-muted">
              {pickedAssets.length > 0 ? (
                <>
                  <span className="text-accent">{pickedAssets.length}장 선택</span>
                  <button type="button" onClick={() => setPicked(new Set())} className="mt-0.5 block text-[11px] font-semibold text-muted underline hover:text-fg">
                    선택 취소
                  </button>
                </>
              ) : (
                "선택 0장"
              )}
            </p>
            <p className="text-xs font-bold text-muted">바로 만들기 <span className="font-normal">(API 요금)</span></p>
            <p className="text-xs font-bold text-muted">Flow 도우미 <span className="font-normal">(Flow 크레딧)</span></p>

            <p className="font-bold">이미지</p>
            {canSeason ? (
              <Button
                size="sm"
                onClick={() => void seasonImages(pickedAssets, "batch")}
                loading={seasoning === "batch"}
                disabled={uploading || busy || pickedAssets.length === 0}
                title={`사진을 ${SEASON_LABELS[season]} 느낌의 9:16 이미지로 바꿔요. 한 장에 약 ${Math.round(SEASON_IMAGE_COST_USD * KRW_PER_USD)}원 · 제미나이 나노바나나 3${steamCover ? ` · 훅 장면 온천·수영장 사진은 나노바나나 Pro(장당 약 ${Math.round(STEAM_COVER_COST_USD * KRW_PER_USD)}원)` : ""}`}
              >
                {SEASON_LABELS[season]} 이미지 ({settings?.configured.geminiKey ? "제미나이 API" : "리플리케이트 API"})
                {pickedAssets.length > 0
                  ? ` · 약 ${Math.round((pickedAssets.length * SEASON_IMAGE_COST_USD + proCount * (STEAM_COVER_COST_USD - SEASON_IMAGE_COST_USD)) * KRW_PER_USD).toLocaleString("ko-KR")}원`
                  : ""}
              </Button>
            ) : (
              <p className="text-xs text-faint">설정에 Gemini 키를 넣으면 쓸 수 있어요</p>
            )}
            <Button
              size="sm"
              onClick={() => void sendToFlow(pickedAssets, "image")}
              loading={flowSending === "image"}
              disabled={uploading || busy || flowSending !== null || pickedAssets.length === 0}
              title="계절감·대본 문장에 맞춘 9:16 이미지를 Google Flow로 만들어 사진 자리에 넣어요. Flow 크레딧 사용 · 메이 Flow 도우미 필요"
            >
              {flowSending === "image" && flowPrep ? `사진 준비 중 ${flowPrep.done}/${flowPrep.total}` : "Flow로 고품질 이미지"}
            </Button>

            <p className="font-bold">영상</p>
            {canReplicate ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => void animateAll(pickedAssets)}
                loading={batching}
                disabled={uploading || pickedAssets.length === 0}
                title={`한 장에 약 $${clipCost} (약 ${Math.round(clipCost * KRW_PER_USD)}원) · ${omniVideo ? "제미나이" : "Replicate"} 요금`}
              >
                AI 영상 ({videoApiLabel})
                {pickedAssets.length > 0 ? ` · 약 ${Math.round(pickedAssets.length * clipCost * KRW_PER_USD).toLocaleString("ko-KR")}원` : ""}
              </Button>
            ) : (
              <p className="text-xs text-faint">{omniVideo ? "설정에 Gemini 키를 넣으면 쓸 수 있어요" : "설정에 Replicate 키를 넣으면 쓸 수 있어요"}</p>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => void sendToFlow(pickedAssets, "video")}
              loading={flowSending === "video"}
              disabled={uploading || busy || flowSending !== null || pickedAssets.length === 0}
              title="사진마다 쓴 영상 프롬프트로 Google Flow에서 영상을 만들어 붙여요. Flow 크레딧 사용 · 메이 Flow 도우미 필요"
            >
              {flowSending === "video" && flowPrep ? `사진 준비 중 ${flowPrep.done}/${flowPrep.total}` : "Google Flow로 영상"}
            </Button>

            {reviewMarked.length > 0 ? (
              <>
                <p className="font-bold text-warning">다시</p>
                {canReplicate && reviewMarked.some((a) => a.review === "video") ? (
                  <Button size="sm" loading={redoing === "replicate"} disabled={busy || Boolean(redoing)} onClick={() => void redoReviewed("replicate")}>
                    「영상만 다시」 표시한 컷 {omniVideo ? "제미나이로" : "Replicate로"}
                  </Button>
                ) : (
                  <span />
                )}
                <Button size="sm" loading={redoing === "flow"} disabled={busy || Boolean(redoing)} onClick={() => void redoReviewed("flow")}>
                  「다시」 표시 {reviewMarked.length}장 Flow로
                </Button>
              </>
            ) : null}
          </div>
          {pickedAssets.length === 0 ? <p className="mt-2 text-xs text-faint">사진을 눌러 고르면 버튼이 켜져요.</p> : null}
        </div>
        {(canReplicate || canSeason) && !omniVideo ? (
          <p className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs font-semibold text-warning">
            ⚠️ {REPLICATE_KEEP_NOTICE}
          </p>
        ) : null}
        {/* 메이 12/20: 「대본 순서로 정렬」은 리플리케이트 안내 아래, 사진 바로 위 줄에. 끌어서 바꾼 순서를 대본 순서로 되돌릴 때 */}
        {scriptPhotoIds.length > 1 ? (
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs text-faint">사진을 끌어서 순서를 바꿀 수 있어요.</p>
            <button
              type="button"
              disabled={busy}
              title="대본 장면에 쓴 사진을 장면 순서대로 앞에 두고, 안 쓴 사진은 뒤로 보내요."
              onClick={() => sortByScript()}
              className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg transition hover:border-faint disabled:opacity-50"
            >
              ↕ 대본 순서로 정렬
            </button>
          </div>
        ) : null}
        <div
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files") && !e.dataTransfer.types.includes(SPARE_MIME)) return;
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
                <li
                  key={asset.id}
                  draggable
                  title="끌어서 순서 바꾸기"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(ASSET_MIME, String(i));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(ASSET_MIME) && !e.dataTransfer.types.includes(SPARE_MIME)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setAssetOver(i);
                  }}
                  onDragLeave={() => setAssetOver((v) => (v === i ? null : v))}
                  onDrop={(e) => {
                    const spareId = e.dataTransfer.getData(SPARE_MIME);
                    if (spareId) {
                      e.preventDefault();
                      e.stopPropagation();
                      setAssetOver(null);
                      setDragOver(false);
                      if (!busy) void swapSpare(spareId, asset.id);
                      return;
                    }
                    const raw = e.dataTransfer.getData(ASSET_MIME);
                    setAssetOver(null);
                    if (!raw) return;
                    e.preventDefault();
                    e.stopPropagation();
                    moveAssetTo(Number(raw), i);
                  }}
                  onDragEnd={() => setAssetOver(null)}
                  className={cx(
                    "min-w-0 overflow-hidden rounded-xl border bg-surface-2",
                    picked.has(asset.id) ? "border-accent ring-2 ring-accent" : "border-line",
                    assetOver === i && "ring-4 ring-accent",
                  )}
                >
                  {/* 메이 12/13: 휴대폰도 한 줄에 2개. 카드 안 버튼·선택 칸은 카드 폭을 넘지 않게(min-w-0) 줄였다. */}
                  {/* 메이 12/14: 사진 아무 데나 눌러도 선택 (확대·선택·멈추기 버튼은 그대로) */}
                  <div
                    className="relative aspect-[4/5] cursor-pointer"
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("button, label, input, a, video[controls]")) return;
                      if (busy || asset.animateJobId || asset.seasonJobId) return;
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(asset.id)) next.delete(asset.id);
                        else next.add(asset.id);
                        return next;
                      });
                    }}
                  >
                    {asset.videoFile ? (
                      <GridClip
                        src={projectFileUrl(project.id, asset.videoFile)}
                        poster={projectFileUrl(project.id, asset.file)}
                        label={`${asset.label} AI 영상`}
                      />
                    ) : (
                      // 메이 12/27: 가로 사진은 실제로 쓰일 9:16 부분만 밝게, 좌우로 밀어 자를 위치를 정한다
                      <CropStrip
                        src={projectFileUrl(project.id, asset.file)}
                        alt={asset.label}
                        focusX={asset.focusX}
                        onFocus={(focusX) => editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, focusX } : a)))}
                        onNeedFocus={() =>
                          void queueFocus(() => photoFocusX(project.id, asset)).then((focusX) =>
                            editor.change("assets", (list) => list.map((a) => (a.id === asset.id && typeof a.focusX !== "number" ? { ...a, focusX } : a))),
                          )
                        }
                      />
                    )}
                    {asset.videoFile ? null : asset.animateJobId || asset.seasonJobId ? (
                      <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40 text-xs font-bold text-white">
                        {asset.seasonJobId ? "계절 이미지 만드는 중…" : "만드는 중…"}
                        {asset.animateJobId ? <AnimateNote assetId={asset.id} /> : null}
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
                      {/* 메이 12/16: 「1 · 훅」이 목록 첫 사진에 붙어 대본 훅 사진과 헷갈렸다 → 대본 첫 장면(훅)에 실제로 들어간 사진에만 */}
                      {hookIds.has(asset.id) ? `${i + 1} · 훅` : i + 1}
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
                        {asset.preSeasonFile ? "후기 → 새 이미지" : "후기 · 참고용"}
                      </span>
                    ) : asset.originalFile ? (
                      <span className="absolute top-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        모자이크
                      </span>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 flex-col gap-2 p-2">
                    {lineOf(asset.id) ? (
                      <p className="line-clamp-2 rounded-md bg-accent/[0.06] px-2 py-1 text-[13px] leading-snug text-fg" title={lineOf(asset.id)}>
                        🎬 {lineOf(asset.id)}
                      </p>
                    ) : (
                      <p className="px-2 py-1 text-[11px] text-faint">아직 장면에 안 쓰였어요</p>
                    )}
                    {/* 메이 12/14 「더보기·AI 영상 관리 두 번 눌러야 열리고, 펼치면 너무 길어」 → 한 번 누르면 가운데 창 */}
                    <div className="flex gap-1">
                      <Button size="sm" variant="primary" className="min-w-0 flex-1" onClick={() => setEditingId(asset.id)}>
                        ✏️ 이 컷 고치기
                        {asset.review === "image" || asset.review === "video" ? <span className="ml-1 rounded bg-warning px-1 text-[10px] text-white">다시</span> : null}
                      </Button>
                      <button
                        type="button"
                        title="이 사진 삭제"
                        aria-label={`${i + 1}번 사진 삭제`}
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`${i + 1}번 사진을 삭제할까요? 이 사진의 AI 영상도 같이 지워지고 되돌릴 수 없어요.`)) void removeAsset(asset.id);
                        }}
                        className="shrink-0 rounded-md border border-line px-2 text-xs text-muted hover:border-danger hover:text-danger disabled:opacity-50"
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                </li>
              ))}
              {/* 마지막 빈자리에 추가 칸 (덜 찼을 때만, 메이 12/15) */}
              {assets.length < MAX_ASSETS ? (
                <li>
                  <button
                    type="button"
                    disabled={batching}
                    onClick={() => fileInput.current?.click()}
                    className="flex size-full min-h-40 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/40 text-sm font-semibold text-accent transition hover:bg-accent/5"
                  >
                    <span className="text-2xl">＋</span>
                    사진·영상 추가
                    <span className="text-xs font-normal text-muted">{`${assets.length}/${MAX_ASSETS}장 · ${MAX_ASSETS - assets.length}장 더 넣을 수 있어요`}</span>
                  </button>
                </li>
              ) : null}
            </ul>
          )}
        </div>
        {blogTest && project.refMissing?.length ? (
          // 메이 12/22: 레퍼런스 핵심 장면 중 우리 사진에 없는 것 — 블로그에서 그 장면 사진을 찾아 넣게
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-semibold">레퍼런스 영상의 이 장면은 지금 사진에 없어요</p>
            <ul className="mt-1 list-disc pl-5">
              {project.refMissing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <RefBlogFinder
              projectId={project.id}
              busy={busy || uploading}
              onUse={async (pick) => {
                try {
                  await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/ref-blog`, { method: "POST", json: pick }));
                  toast.success("장면 맨 앞에 넣었어요. 사진을 선택하고 이미지를 만들어 주세요.");
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            />
          </div>
        ) : null}
        {blogTest ? (
          <BlogPhotoTray
            query={project.product.name}
            busy={busy || uploading}
            onPick={async (url) => {
              try {
                const res = await fetch(`/api/blog-photo?u=${encodeURIComponent(url)}`);
                if (!res.ok) throw new Error("블로그 사진을 받지 못했어요.");
                const blob = await res.blob();
                const form = new FormData();
                form.append("files", new File([blob], "블로그 사진.jpg", { type: blob.type || "image/jpeg" }));
                form.append("people", "family");
                form.append("imagePromptKo", BLOG_PROMPT_KO);
                const { project: next } = await editor.run(() => api<{ project: Project }>(`/api/projects/${project.id}/assets`, { method: "POST", body: form }));
                const added = next.assets[next.assets.length - 1];
                if (added) await seasonImages([added], `blog-${added.id}`);
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          />
        ) : null}
        {(project.spareAssets ?? []).length > 0 ? (
          <SpareTray
            project={project}
            busy={busy}
            onZoom={setZoom}
            onSwap={swapSpare}
          />
        ) : null}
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
      {(() => {
        const i = assets.findIndex((a) => a.id === editingId);
        const asset = assets[i];
        if (!asset) return null;
        return (
          <AssetEditWindow title={`${i + 1}번 · ${asset.label || "사진"}`} onClose={() => { setEditingId(null); setPickingOther(false); }}>
            <div className="grid gap-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              {/* 왼쪽: 크게 보기 + 이 사진 관리 */}
              <div className="flex flex-col gap-3">
                <div className="overflow-hidden rounded-xl bg-black">
                  {asset.videoFile ? (
                    <video key={asset.videoFile} src={projectFileUrl(project.id, asset.videoFile)} className="mx-auto max-h-[56vh] w-auto" controls autoPlay muted loop playsInline />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={projectFileUrl(project.id, asset.file)} alt={asset.label} className="mx-auto max-h-[56vh] w-auto" />
                  )}
                </div>
                {lineOf(asset.id) ? <p className="rounded-md bg-accent/[0.06] px-3 py-2 text-[15px] font-semibold leading-snug">🎬 {lineOf(asset.id)}</p> : null}
                <input
                  aria-label="라벨"
                  className={cx(inputClass, "py-1.5 text-sm")}
                  placeholder="라벨 (오션뷰, 객실…)"
                  maxLength={30}
                  value={asset.label}
                  onChange={(e) => editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, label: e.target.value } : a)))}
                />
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <Button size="sm" variant="ghost" onClick={() => moveAsset(i, -1)} disabled={i === 0}>
                    ← 앞으로
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => moveAsset(i, 1)} disabled={i === assets.length - 1}>
                    뒤로 →
                  </Button>
                  <button
                    type="button"
                    onClick={() => void saveFromUrl(projectFileUrl(project.id, asset.file), `${i + 1}번_${asset.label || "사진"}.jpg`).catch((error) => toast.error(errorMessage(error)))}
                    className="rounded-md border border-line px-2 py-1 font-semibold hover:border-accent"
                  >
                    ⬇ 이미지
                  </button>
                  {asset.videoFile ? (
                    <button
                      type="button"
                      onClick={() =>
                        void saveFromUrl(projectFileUrl(project.id, asset.videoFile!), `${i + 1}번_${asset.label || "영상"}.${asset.videoFile!.split(".").pop() || "mp4"}`).catch((error) =>
                          toast.error(errorMessage(error)),
                        )
                      }
                      className="rounded-md border border-line px-2 py-1 font-semibold hover:border-accent"
                    >
                      ⬇ 영상
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`${i + 1}번 사진을 삭제할까요? 이 사진의 AI 영상도 같이 지워지고 되돌릴 수 없어요.`)) return;
                      setEditingId(null);
                      void removeAsset(asset.id);
                    }}
                    className="ml-auto text-muted underline-offset-2 hover:text-danger hover:underline"
                  >
                    삭제
                  </button>
                </div>
                {asset.originalFile ? (
                  <button type="button" onClick={() => void blurFaces(asset.id)} disabled={facing !== null} className="self-start text-xs text-muted hover:text-fg hover:underline">
                    {facing === asset.id ? "되돌리는 중…" : "모자이크 취소"}
                  </button>
                ) : null}
                {asset.credit ? (
                  <a href={asset.credit.url} target="_blank" rel="noreferrer" className="truncate text-[11px] text-muted hover:underline">
                    무료 풍경 · {asset.credit.license} · {asset.credit.author}
                  </a>
                ) : null}
              </div>

              {/* 오른쪽: 위에서 아래로 ① 설정 ② 고칠 점 ③ 이미지 ④ 영상 */}
              <div className="flex flex-col gap-4">
                <section>
                  <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                    사람 (이미지·영상 같이 적용)
                    <select
                      className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-fg"
                      value={assetPeople(asset)}
                      onChange={(e) => {
                        const next = e.target.value as PeopleMode;
                        editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, people: next } : a)));
                      }}
                    >
                      <option value="none">장소만 (사람 없음)</option>
                      <option value="pov">
                        폰 촬영{assetShowsPeople(asset) ? (isOtherPeoplePhoto(asset) ? " (사진 속 사람은 다른 사람으로)" : " (사진 속 사람은 그대로)") : ""}
                      </option>
                      {assetPeople(asset) === "photo" ? (
                        <option value="photo">{isOtherPeoplePhoto(asset) ? "사진 속 사람을 다른 사람으로" : "사진 속 사람 그대로"}</option>
                      ) : null}
                      {isSharedBath(asset.label) ? (
                        <option value="family" disabled>
                          등장인물 (남녀 따로 쓰는 탕이라 안 돼요)
                        </option>
                      ) : (
                        <option value="family">등장인물{settings?.familyPhotoFile ? " (설정 사진)" : " (설정에 사진 없음)"}</option>
                      )}
                    </select>
                  </label>
                </section>

                <section className={cx("rounded-xl border p-3", asset.review === "image" || asset.review === "video" ? "border-warning/60 bg-warning/5" : "border-line")}>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold">고칠 점</p>
                    {asset.revision ? <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">다시 만듦 v{asset.revision}</span> : null}
                  </div>
                  <p className="mt-0.5 text-xs text-faint">무엇을 다시 만들지 고르고 고칠 점을 적으면, 아래 「다시 만들기」에 그대로 반영돼요.</p>
                  <div className="mt-2 grid grid-cols-3 gap-1" role="radiogroup" aria-label="다시 만들 것">
                    {([
                      ["ok", "그대로 좋음"],
                      ["image", "이미지 다시"],
                      ["video", "영상만 다시"],
                    ] as const).map(([value, text]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={(asset.review === "drop" ? "ok" : (asset.review ?? "ok")) === value}
                        onClick={() => setReview(asset.id, { review: value })}
                        className={cx(
                          "rounded-md border px-1 py-1.5 text-xs font-semibold",
                          (asset.review === "drop" ? "ok" : (asset.review ?? "ok")) === value ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-faint",
                        )}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  {asset.review === "image" || asset.review === "video" ? (
                    <>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {REVIEW_FIXES.filter((f) => f.for === "both" || f.for === asset.review).map((f) => {
                          const on = asset.reviewFixes?.includes(f.id) ?? false;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                setReview(asset.id, { reviewFixes: on ? (asset.reviewFixes ?? []).filter((x) => x !== f.id) : [...(asset.reviewFixes ?? []), f.id] })
                              }
                              className={cx("rounded-full border px-2 py-0.5 text-xs", on ? "border-accent bg-accent/10 font-semibold text-accent" : "border-line text-muted")}
                            >
                              {f.label}
                            </button>
                          );
                        })}
                      </div>
                      <textarea
                        className={cx(inputClass, "mt-2 min-h-[56px] py-1.5 text-sm")}
                        maxLength={300}
                        placeholder="고칠 점을 한국어로 (예: 오른쪽 파라솔이 사라졌어, 원래대로 / 카메라가 너무 빨라)"
                        value={asset.reviewNote ?? ""}
                        onChange={(e) => setReview(asset.id, { reviewNote: e.target.value })}
                      />
                    </>
                  ) : null}
                </section>

                {!asset.animateJobId ? (
                  <section className="rounded-xl border border-line p-3">
                    <p className="text-sm font-bold">이미지</p>
                    {asset.videoFile ? <p className="mt-0.5 text-xs text-faint">새 이미지를 먼저 만들어 보여 줘요. 지금 영상은 새 영상이 다 만들어질 때까지 그대로 있어요.</p> : null}
                    <div className="mt-2 flex items-center gap-2">
                      {canSeason ? (
                        <Button
                          size="sm"
                          variant={asset.review === "image" ? "primary" : "secondary"}
                          onClick={() => void seasonImages([asset], asset.id, true)}
                          loading={seasoning === asset.id || Boolean(asset.seasonJobId)}
                          disabled={busy || Boolean(asset.seasonJobId)}
                        >
                          {asset.videoFile ? "이미지 다시 만들기" : asset.season ? `${SEASON_LABELS[season]} 이미지 다시 만들기` : `${SEASON_LABELS[season]} 이미지로 바꾸기`} · 약 {Math.round(SEASON_IMAGE_COST_USD * KRW_PER_USD)}원
                        </Button>
                      ) : null}
                      <label className={cx("cursor-pointer rounded-md border border-line px-2.5 py-1 text-xs font-semibold hover:border-accent", busy && "pointer-events-none opacity-50")}>
                        내 사진 파일로 바꾸기
                        <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void replaceImage(asset, f); }} />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPickingOther((v) => !v)}
                        className={cx("rounded-md border px-2.5 py-1 text-xs font-semibold hover:border-accent", pickingOther ? "border-accent bg-accent/10 text-accent" : "border-line")}
                      >
                        다른 사진 고르기
                      </button>
                      {asset.preSeasonFile && !asset.videoFile ? (
                        <button type="button" onClick={() => void undoSeason(asset.id)} disabled={busy} className="text-xs text-muted hover:text-fg hover:underline disabled:opacity-50">
                          원래 사진으로
                        </button>
                      ) : null}
                    </div>
                    {pickingOther ? (
                      <div className="mt-2 grid max-h-48 grid-cols-6 gap-1.5 overflow-y-auto rounded-lg border border-line p-1.5">
                        {assets
                          .filter((o) => o.id !== asset.id)
                          .map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              title={o.label}
                              onClick={() => {
                                setPickingOther(false);
                                void fetch(projectFileUrl(project.id, o.preSeasonFile ?? o.file))
                                  .then((r) => r.blob())
                                  .then((b) => replaceImage(asset, new File([b], o.file.split("/").pop() || "photo.jpg", { type: b.type || "image/jpeg" })))
                                  .catch((error) => toast.error(errorMessage(error)));
                              }}
                              className="overflow-hidden rounded-md border border-line hover:border-accent"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={projectFileUrl(project.id, o.preSeasonFile ?? o.file)} alt={o.label} className="aspect-[3/4] w-full object-cover" />
                            </button>
                          ))}
                      </div>
                    ) : null}
                    {asset.draftFile ? (
                      <div className="mt-3 flex gap-3 rounded-lg bg-accent/[0.06] p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={projectFileUrl(project.id, asset.draftFile)}
                          alt="새 이미지"
                          className="h-36 w-auto cursor-zoom-in rounded-md"
                          onClick={() => setZoom({ label: "새 이미지", image: projectFileUrl(project.id, asset.draftFile!) })}
                        />
                        <div className="flex flex-col justify-center gap-2">
                          <p className="text-xs font-semibold">새 이미지가 나왔어요</p>
                          <Button size="sm" variant="primary" loading={draftAnimating === asset.id} disabled={busy || Boolean(draftAnimating)} onClick={() => void animateDraft(asset)}>
                            이 이미지로 영상 다시 만들기 · 약 {Math.round(clipCost * KRW_PER_USD)}원
                          </Button>
                          <Button size="sm" disabled={busy || Boolean(draftAnimating)} onClick={() => void promoteDraft(asset.id)}>
                            사진만 이 이미지로 (영상 그대로)
                          </Button>
                          <button type="button" disabled={Boolean(draftAnimating)} onClick={() => void discardDraft(asset.id)} className="self-start text-xs text-muted hover:text-danger hover:underline">
                            버리기 (지금 영상 그대로)
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <OwnPromptBox
                      value={asset.imagePromptKo ?? ""}
                      placeholder="비워 두면 자동으로 만들어요. 예: 수영장 위로 김이 모락모락 피어오르고, 창밖 소나무에 눈이 소복이 쌓여 있어요"
                      onChange={(imagePromptKo) => editor.change("assets", (list) => list.map((a) => (a.id === asset.id ? { ...a, imagePromptKo } : a)))}
                    />
                  </section>
                ) : null}

                <section className="rounded-xl border border-line p-3">
                  <p className="text-sm font-bold">영상</p>
                  <div className="mt-2">
                    <AssetVideoClip
                      projectId={project.id}
                      asset={asset}
                      editor={editor}
                      canReplicate={canReplicate}
                      apiLabel={videoApiLabel}
                      locked={busy}
                      hasFamilyPhoto={Boolean(settings?.familyPhotoFile)}
                      alwaysOpen
                    />
                  </div>
                </section>
              </div>
            </div>
          </AssetEditWindow>
        );
      })()}
      <MediaZoom item={zoom} onClose={() => setZoom(null)} />
    </div>
  );
}

/** 블로그 사진은 블로거 것이라 그대로 쓰지 않는다(메이 규칙) — 같은 곳을 다른 각도로, 가족이 무언가를 하는 새 장면으로. */
const BLOG_PROMPT_KO =
  "다른 사람 블로그 사진이라 그대로 쓰면 안 된다. 같은 숙소의 같은 장소를 조금 다른 각도와 거리에서 새로 찍은 사진처럼 다시 그린다(구도와 사람·물건 배치는 원본과 다르게). 가족이 카메라를 보지 않고 이 장소에서 자연스럽게 무언가를 하고 있다(예: 얼음낚시, 썰매, 산책, 음식 먹기). 포즈와 카메라 정면 응시 금지. 원본에 있던 다른 사람은 넣지 않는다.";

/** 블로그 사진 찾기 (메이 12/21 수강생 제안, 시험 중): 숙소 이름으로 네이버 블로그 후기 사진을 보여 주고, 고른 사진을 가족 콘셉트로 새로 그려 넣는다. */
function BlogPhotoTray({ query, busy, onPick }: { query: string; busy: boolean; onPick: (url: string) => Promise<void> }) {
  const [photos, setPhotos] = useState<{ url: string; post: string }[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  async function search() {
    setLoading(true);
    try {
      const res = await api<{ photos: { url: string; post: string }[] }>(`/api/blog-photos?q=${encodeURIComponent(query)}`);
      setPhotos(res.photos);
      if (res.photos.length === 0) toast.error("블로그 사진을 찾지 못했어요. 숙소 이름을 확인해 주세요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="mt-4 rounded-2xl border border-dashed border-accent/50 bg-accent/[0.03] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-bold">블로그 사진으로 가족 사진 만들기 <span className="text-xs font-normal text-muted">(시험 중)</span></p>
        <button type="button" disabled={loading || !query.trim()} onClick={search} className="ml-auto rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
          {loading ? "찾는 중…" : "블로그 사진 찾기"}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">블로그 사진은 블로거 것이라 그대로 넣지 않아요. 고른 사진을 참고해 가족이 등장하는 새 장면으로 그려서 넣어요(제미나이 이미지 1장 약 48원).</p>
      {photos && photos.length > 0 ? (
        <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
          {photos.map((p) => (
            <li key={p.url} className="overflow-hidden rounded-lg border border-line bg-surface">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/blog-photo?u=${encodeURIComponent(p.url)}`} alt="" loading="lazy" className="aspect-square w-full object-cover" />
              <button
                type="button"
                disabled={busy || working !== null}
                onClick={async () => {
                  setWorking(p.url);
                  await onPick(p.url);
                  setWorking(null);
                }}
                className="w-full bg-accent/10 px-1 py-1 text-[11px] font-bold text-accent disabled:opacity-40"
              >
                {working === p.url ? "만드는 중…" : "가족 사진으로"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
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
        <span className="ml-2 text-xs font-normal text-muted">AI가 20장에서 뺀 쿠팡 사진이에요. 위 사진 칸으로 끌어다 놓거나 ‘넣기’로 바꿔 넣을 수 있어요.</span>
      </summary>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
        {spare.map((asset) => {
          const src = projectFileUrl(project.id, asset.file);
          const choice = target[asset.id] ?? (full ? "" : "add");
          return (
            <li
              key={asset.id}
              draggable={!busy}
              title="위 사진 칸으로 끌어다 놓기 (사진 위에 놓으면 그 사진과 바꿔요)"
              onDragStart={(e) => {
                e.dataTransfer.setData(SPARE_MIME, asset.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              className="cursor-grab overflow-hidden rounded-xl border border-line bg-surface"
            >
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

/** Centered window for one photo (메이 12/14): one click to open, two columns so it never grows into a long column. */
function AssetEditWindow({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[92vh] w-[min(1080px,100%)] flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <p className="text-base font-bold">{title}</p>
          <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-fg">
            ✕ 닫기
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}


type RefBlogPick = { missing: string; url: string; door?: "sliding" | "hinged"; x?: number; y?: number };

/** 메이 12/22: 레퍼런스 핵심 장면이 우리 사진에 없을 때 — AI가 블로그 사진 중 그 장면에 맞는 사진을 골라 보여 준다. */
function RefBlogFinder({ projectId, busy, onUse }: { projectId: string; busy: boolean; onUse: (pick: RefBlogPick) => Promise<void> }) {
  const [loading, setLoading] = useState(false);
  const [matches, setMatches] = useState<RefBlogPick[] | null>(null);
  return (
    <div className="mt-2">
      <Button
        size="sm"
        loading={loading}
        disabled={busy}
        onClick={async () => {
          setLoading(true);
          try {
            const res = await api<{ matches: RefBlogPick[] }>(`/api/projects/${projectId}/ref-blog`);
            setMatches(res.matches);
            if (!res.matches.length) toast.error("블로그에서도 이 장면에 맞는 사진을 찾지 못했어요.");
          } catch (error) {
            toast.error(errorMessage(error));
          } finally {
            setLoading(false);
          }
        }}
      >
        블로그에서 이 장면 사진 찾기
      </Button>
      {matches?.length ? (
        <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {matches.map((m) => (
            <li key={m.url} className="rounded-lg border border-amber-200 bg-white p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/blog-photo?u=${encodeURIComponent(m.url)}`} alt="" className="aspect-[4/5] w-full rounded object-cover" />
              <p className="mt-1 text-xs">{m.missing}</p>
              <Button size="sm" className="mt-1 w-full" disabled={busy} onClick={() => void onUse(m)}>
                {m.door ? "문 여는 장면으로 넣기" : "이 장면으로 넣기"}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
