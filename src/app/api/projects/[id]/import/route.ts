import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { blurNewFaces } from "@/lib/server/face-blur";
import { downloadImages, fetchProductPage, parseHelperPage, type DownloadFailures } from "@/lib/server/importer";
import { getProject, getSettings, projectFilePath, updateProject } from "@/lib/server/store";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { visionReady } from "@/lib/server/photo-classify";
import { pickBestPhotos } from "@/lib/server/photo-pick";
import { pickRoomByReference } from "@/lib/server/room-pick";
import { applyRoomChoice } from "@/lib/import-parser";
import { MAX_ASSETS, MAX_SPARE_ASSETS } from "@/lib/types";
import { z } from "zod";
import { findStayForListing, sameStayName } from "@/lib/server/stay-map-live";
import { extraPhotosFor, saveExtraPhotos } from "@/lib/server/stay-extra";
import { cropDetailPhotos } from "@/lib/server/detail-photos";
import type { ImportedImage } from "@/lib/import-parser";
import type { Settings } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };
/** Fewer listing photos than this → also crop the real photos out of Coupang's 상세 설명 images. */
const MIN_LISTING_PHOTOS = 6;

async function cropDetailsFrom(id: string, images: ImportedImage[], room: number, settings: Settings, fails: DownloadFailures) {
  const sources = await downloadImages(id, images, images.length, fails);
  try {
    return await cropDetailPhotos(id, sources, settings, room);
  } finally {
    // 긴 상세 그림 자체는 프로젝트에 넣지 않는다 (잘라 낸 사진만)
    await Promise.all(sources.map((a) => fs.rm(projectFilePath(id, a.file), { force: true }).catch(() => {})));
  }
}
const bodySchema = z.object({
  url: z.string().min(1),
  withImages: z.boolean().default(true),
  /** Also the best review's guest photos (Coupang). */
  withReviewPhotos: z.boolean().default(true),
  /** The listing as the 메이 Flow 도우미 saw it in the user's browser (Coupang rooms/prices only show there). */
  // 메이 12/27 수강생 「html Too big」: 요즘 쿠팡 페이지가 3MB를 넘는다 — 받아서 군더더기를 덜어 낸 뒤 읽는다(parseHelperPage)
  html: z.string().max(40_000_000).optional(),
  htmlUrl: z.string().optional(),
});


export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const { url, withImages, withReviewPhotos, html, htmlUrl } = bodySchema.parse(await readJsonBody(request));
  const project = await getProject(id);
  let result;
  try {
    result = html ? parseHelperPage(htmlUrl || url, html) : await fetchProductPage(url);
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : "페이지를 가져오지 못했습니다.");
  }
  const link0 = String(result.product.sourceUrl || htmlUrl || url || "");
  // 쿠팡에 없는 레퍼런스 핵심 장면(족욕 등)을 미리 넣어 둔 숙소: 그 자리는 먼저 비워 둔다 (메이 12/22)
  const extraWanted = withImages ? Math.min(extraPhotosFor(link0)?.photos.length ?? 0, Math.max(0, MAX_ASSETS - project.assets.length)) : 0;
  const slots = Math.max(0, MAX_ASSETS - project.assets.length - extraWanted);
  // Review photos are few (≤6) and the point of asking for them, so their slots are kept first.
  const reviewWanted = withImages && withReviewPhotos ? Math.min(result.reviewImages?.length ?? 0, slots) : 0;
  const listingSlots = slots - reviewWanted;
  const settings = await getSettings();
  // Several rooms came back from the helper: the one the reference reel shows, else the priciest.
  if (result.roomOptions?.length) {
    const pick = await pickRoomByReference(result.roomOptions, project.product.refScript ?? "", settings).catch(() => undefined);
    result = applyRoomChoice(result, pick);
  }
  // With an AI key: take every listing photo, let the AI rank them, keep the best (not just the first 20 on the page).
  const listingImages = [...(result.roomImages ?? []), ...result.images];
  const smartPick = withImages && visionReady(settings) && listingSlots > 0 && (listingImages.length > listingSlots || Boolean(result.roomImages?.length));
  // AI 키가 없으면 고르지 못하니 쿠팡 순서대로 채우고, 나머지(최대 20장)는 「안 고른 사진」으로 받아 둔다
  // (메이 12/12: 키 없이 만든 프로젝트에 안 고른 사진이 하나도 없었다).
  const spareWithoutAi = smartPick ? 0 : Math.min(20, Math.max(0, listingImages.length - listingSlots));
  const fails: DownloadFailures = { count: 0, reason: "" };
  const downloaded = withImages ? await downloadImages(id, listingImages, smartPick ? listingImages.length : listingSlots + spareWithoutAi, fails) : [];
  const picked = smartPick
    ? await pickBestPhotos(id, downloaded, listingSlots, settings)
    : { kept: downloaded.slice(0, listingSlots), spare: downloaded.slice(listingSlots) };
  // 메이 12/25 한성 호텔: 「가져오기」를 두 번 누르면 같은 사진 7장이 또 들어와 장면에 같은 사진이 두 번 쓰였다 — 이미 있는 사진은 다시 넣지 않는다
  const listing = await withoutRepeats(id, project.assets.map((a) => a.file), picked.kept);
  const reviews = reviewWanted
    ? (await downloadImages(id, result.reviewImages!, slots - listing.length, fails)).map((a) => ({ ...a, fromReview: true }))
    : [];
  const extras = extraWanted ? await saveExtraPhotos(id, link0, extraWanted).catch(() => []) : [];
  // 메이 12/26 주렁주렁: 쿠팡 대표 사진이 홍보 그림 1장뿐 → 상세 설명 그림 속 실제 사진을 잘라 채운다 (블로그 사진은 저작권 때문에 안 씀)
  // 후기 사진(손님이 찍은 몇 장)은 세지 않는다 — 판매자 사진이 모자란지가 기준
  const official = project.assets.filter((a) => !a.fromReview).length + extras.length + listing.length;
  const detailRoom = Math.min(12, MAX_ASSETS - project.assets.length - extras.length - listing.length - reviews.length);
  const details =
    withImages && official < MIN_LISTING_PHOTOS && detailRoom > 0 && result.detailImages?.length && visionReady(settings)
      ? await cropDetailsFrom(id, result.detailImages, detailRoom, settings, fails).catch((error) => {
          console.error("[detail-photos]", error);
          return [];
        })
      : [];
  const assets = [...extras, ...listing.map((a) => ({ ...a, fromSeller: true })), ...details.map((a) => ({ ...a, fromSeller: true })), ...reviews];

  // Only fill fields the user hasn't typed yet.
  const filled = Object.fromEntries(
    Object.entries(result.product).filter(([key, value]) => {
      const current = project.product[key as keyof typeof project.product];
      // 메이 12/26: 분류는 처음부터 「숙소」로 채워져 있어서 쿠팡 입장권이 「숙소」로 남았다 → 쿠팡이 알려 준 분류로 바꾼다
      return value && (!current || (Array.isArray(current) && current.length === 0) || key === "sourceUrl" || key === "platform" || (key === "category" && current === "stay"));
    }),
  );
  // Pasting only the Coupang link left the reference script empty, so the hook ignored what made the stay go viral
  // (메이 2026-12-11 인스케이프 양양). When the stay is in 메이의 숙소여행지도, its best reel's script comes in too.
  if (!project.product.refScript.trim()) {
    const name = String(result.product.name ?? project.product.name ?? "");
    const link = String(result.product.sourceUrl || htmlUrl || url || "");
    const stay = await findStayForListing(link, name).catch(() => undefined);
    if (stay?.topReel.tx) filled.refScript = stay.topReel.tx.slice(0, 1500);
  }
  let updated = await updateProject(id, (p) => ({
    ...p,
    title: p.title === "새 여행 숏폼" && result.product.name ? result.product.name : p.title,
    product: { ...p.product, ...filled },
    assets: [...p.assets, ...assets],
    spareAssets: [...picked.spare, ...(p.spareAssets ?? [])].slice(0, MAX_SPARE_ASSETS),
  }));
  // Listing photos often show models: mosaic their faces right away (needs a Gemini/OpenAI key; never blocks the import).
  let blurred = 0;
  if (assets.length) {
    try {
      ({ project: updated, blurred } = await blurNewFaces(id));
    } catch (error) {
      console.error("[faces]", error);
    }
  }
  const pageName = result.product.name ?? "";
  const typedName = project.product.name;
  return Response.json({
    project: updated,
    imported: {
      fields: Object.keys(filled),
      images: assets.length,
      reviewImages: reviews.length,
      detailImages: details.length,
      blurred,
      foundImages: result.images.length,
      slotsLeft: slots,
      failedImages: fails.count,
      failReason: fails.reason.slice(0, 200),
      // 메이 12/15: AI가 사진을 골랐는지. "noKey"·"failed"면 쿠팡 순서대로 들어간 것 → 화면에 알리고 「AI로 사진 다시 고르기」 안내
      photoPick: !withImages || listingImages.length <= listingSlots ? "all" : smartPick ? ("aiError" in picked && picked.aiError ? "failed" : "ai") : "noKey",
      pickError: "aiError" in picked ? (picked.aiError ?? "") : "",
      // Set when the page is a different stay than the one already typed (e.g. a prefilled kit idea).
      otherName: pageName && typedName && !sameStayName(pageName, typedName) ? pageName : null,
    },
  });
});

async function fileHash(projectId: string, file: string): Promise<string | null> {
  const bytes = await fs.readFile(projectFilePath(projectId, file)).catch(() => null);
  return bytes ? createHash("sha1").update(bytes).digest("hex") : null;
}

/** New photos minus the ones the project already has (same bytes) and minus repeats inside the batch. */
async function withoutRepeats<T extends { file: string }>(projectId: string, existing: string[], fresh: T[]): Promise<T[]> {
  if (!fresh.length) return fresh;
  const seen = new Set((await Promise.all(existing.map((f) => fileHash(projectId, f)))).filter(Boolean));
  const kept: T[] = [];
  for (const asset of fresh) {
    const hash = await fileHash(projectId, asset.file);
    if (hash && seen.has(hash)) continue;
    if (hash) seen.add(hash);
    kept.push(asset);
  }
  return kept;
}
