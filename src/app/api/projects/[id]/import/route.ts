import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { blurNewFaces } from "@/lib/server/face-blur";
import { downloadImages, fetchProductPage, parseHelperPage } from "@/lib/server/importer";
import { getProject, getSettings, updateProject } from "@/lib/server/store";
import { visionReady } from "@/lib/server/photo-classify";
import { pickBestPhotos } from "@/lib/server/photo-pick";
import { pickRoomByReference } from "@/lib/server/room-pick";
import { applyRoomChoice } from "@/lib/import-parser";
import { MAX_ASSETS, MAX_SPARE_ASSETS } from "@/lib/types";
import { z } from "zod";
import { getMapStays } from "@/lib/server/stay-map-live";

type Ctx = { params: Promise<{ id: string }> };
const bodySchema = z.object({
  url: z.string().min(1),
  withImages: z.boolean().default(true),
  /** Also the best review's guest photos (Coupang). */
  withReviewPhotos: z.boolean().default(true),
  /** The listing as the 메이 Flow 도우미 saw it in the user's browser (Coupang rooms/prices only show there). */
  html: z.string().max(3_000_000).optional(),
  htmlUrl: z.string().optional(),
});

/** Listings name the same stay differently ("니지모리 스튜디오" vs "동두천 니지모리스튜디오 료칸"). */
function sameStayName(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[\s()[\]·&.,-]/g, "");
  const [x, y] = [norm(a), norm(b)];
  return x.includes(y) || y.includes(x);
}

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
  const slots = Math.max(0, MAX_ASSETS - project.assets.length);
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
  const downloaded = withImages ? await downloadImages(id, listingImages, smartPick ? listingImages.length : listingSlots) : [];
  const picked = smartPick ? await pickBestPhotos(id, downloaded, listingSlots, settings) : { kept: downloaded, spare: [] };
  const listing = picked.kept;
  const reviews = reviewWanted
    ? (await downloadImages(id, result.reviewImages!, slots - listing.length)).map((a) => ({ ...a, fromReview: true }))
    : [];
  const assets = [...listing, ...reviews];

  // Only fill fields the user hasn't typed yet.
  const filled = Object.fromEntries(
    Object.entries(result.product).filter(([key, value]) => {
      const current = project.product[key as keyof typeof project.product];
      return value && (!current || (Array.isArray(current) && current.length === 0) || key === "sourceUrl" || key === "platform");
    }),
  );
  // Pasting only the Coupang link left the reference script empty, so the hook ignored what made the stay go viral
  // (메이 2026-12-11 인스케이프 양양). When the stay is in 메이의 숙소여행지도, its best reel's script comes in too.
  if (!project.product.refScript.trim()) {
    const name = String(result.product.name ?? project.product.name ?? "");
    const stay = name ? (await getMapStays()).find((s) => sameStayName(s.name, name)) : undefined;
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
      blurred,
      foundImages: result.images.length,
      // Set when the page is a different stay than the one already typed (e.g. a prefilled kit idea).
      otherName: pageName && typedName && !sameStayName(pageName, typedName) ? pageName : null,
    },
  });
});
