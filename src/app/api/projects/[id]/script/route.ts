import { buildCopy, hookLineFor, withoutPlaceTags, platformCaptions, randomBullet, swapCaptionBullet } from "@/lib/script/copy";
import { applyTextOverrides } from "@/lib/script/generator";
import { AUTO_KEYWORDS, pickKeyword } from "@/lib/script/keyword";
import { refitReviewShots, scriptFor, shotSecFor } from "@/lib/script/review";
import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { blurNewFaces } from "@/lib/server/face-blur";
import { aiScriptFailMessage, hasLlm, rewriteWithLlm } from "@/lib/server/llm";
import { addScenery, removeOldScenery } from "@/lib/server/scenery";
import { matchShotsByVision } from "@/lib/server/shot-match";
import { writePhotoPrompts } from "@/lib/server/photo-prompts";
import { writeCoverText } from "@/lib/server/cover-text";
import { writeCaption } from "@/lib/server/caption-text";
import { getProject, getSettings, nextLinkNumber, updateProject } from "@/lib/server/store";
import { findStayForListing } from "@/lib/server/stay-map-live";
import { clearNarration } from "@/lib/server/tts";
import { hookAngleSchema } from "@/lib/types";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };
const bodySchema = z.object({
  useAi: z.boolean().default(true),
  hookAngle: hookAngleSchema.optional(),
  seed: z.number().int().optional(),
});

export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  const body = bodySchema.parse(await readJsonBody(request));
  const [loaded, settings] = await Promise.all([getProject(id), getSettings()]);
  // The reference must match by itself (메이 2026-12-11): a stay that came in by link or was typed by name still gets the map's
  // best reel script before writing, and keeps it for the next run.
  let current = loaded;
  if (!loaded.product.refScript.trim() && (loaded.product.sourceUrl || loaded.product.name.trim().length >= 4)) {
    const stay = await findStayForListing(loaded.product.sourceUrl, loaded.product.name).catch(() => undefined);
    if (stay?.topReel.tx) {
      current = await updateProject(id, (p) => ({ ...p, product: { ...p.product, refScript: stay.topReel.tx!.slice(0, 1500) } }));
    }
  }
  // No selling points at all → the AI would invent a generic stay (메이 2026-12-11, 인스케이프 양양 빈 프로젝트에 자쿠지·바비큐).
  const p0 = current.product;
  if (!p0.features.some((f) => f.trim()) && !p0.notes.trim() && !p0.refScript.trim()) {
    throw new BadRequestError("숙소 소구점을 넣어주세요");
  }
  // A keyword the user typed stays; otherwise each reel gets its own from the script (picked below).
  const ownKeyword = AUTO_KEYWORDS.has(current.copy.commentKeyword.trim()) ? "" : current.copy.commentKeyword.trim();
  let keyword = ownKeyword;
  const linkNumber = current.copy.linkNumber ?? (current.style.template === "review" ? await nextLinkNumber() : undefined);
  // 「↓ 최종에 넣기」는 화면에서 뺐다 (메이 12/15 「지금 단계서 의미가 있어?」): 예전에 넣어 둔 표시가 남아도 모든 사진을 쓴다.
  const project = {
    ...current,
    hookAngle: body.hookAngle ?? current.hookAngle,
    copy: { ...current.copy, commentKeyword: keyword, linkNumber },
  };

  // 대본은 AI로만 (메이 12/12: 키 없는 새 폴더에서 템플릿 대본 「이번 주말 제대로 쉬고 싶다면 여기 가보세요. 경주시에 이런 호텔이
  // 숨어 있었어요, 최대 6인 객실 · 싱글침대 2개…」 — 지명·객실 이름이 그대로 들어간 대본이 저장됐다). 키가 없으면 만들지 않고 알려 준다.
  if (!hasLlm(settings)) {
    throw new BadRequestError("대본은 AI가 써요. 오른쪽 위 톱니(설정)에서 Gemini API 키를 넣고 다시 눌러 주세요. 지금 대본은 그대로 뒀어요.");
  }
  let { scenes } = scriptFor(project, body.seed);
  let source: "ai" | "template" = "template";
  let warning: string | undefined;
  let aiHashtags: string[] = [];

  // 「AI로 다듬기」 끄기는 없앴다: 대본은 늘 AI로 (템플릿 대본은 지명·객실 이름이 그대로 들어감).
  {
    try {
      const result = await rewriteWithLlm(project, scenes, settings);
      scenes = applyTextOverrides(scenes, result.overrides);
      if (result.drop?.length) scenes = scenes.filter((s) => !result.drop!.includes(s.id));
      if (project.style.template === "review") {
        scenes = refitReviewShots(scenes, project.assets, shotSecFor(project.style));
      }
      aiHashtags = project.style.showPlace ? result.hashtags : withoutPlaceTags(result.hashtags, project.product);
      source = "ai";
    } catch (error) {
      // 메이 12/11: a failed AI call used to replace the script with the template ("최대 4인 객실이 방안에 있어요"). Now nothing
      // is saved — the old script stays — and the reason is said plainly.
      const message = error instanceof Error ? error.message : "알 수 없는 오류";
      // 메이 12/20 수강생 「크레딧이 다 있는데도 크레딧이 다 떨어졌대」: 429(RESOURCE_EXHAUSTED·quota)는 크레딧 소진만이 아니다.
      // 무료 등급 키(결제 안 붙은 프로젝트의 키)·1분 한도·하루 한도도 같은 429라서 나눠서 알린다.
      if (/\(402\)|prepayment credits|credits are depleted/i.test(message)) {
        throw new BadRequestError(
          "AI 크레딧이 다 떨어졌어요. Google AI Studio(aistudio.google.com)의 결제 화면에서 선불 크레딧을 충전하거나, 설정에서 다른 AI 키를 넣어 주세요. 지금 대본은 그대로 뒀어요.",
        );
      }
      if (/free_tier|limit: 0\b/i.test(message)) {
        throw new BadRequestError(
          "지금 넣은 AI 키가 무료 등급 키라서 대본용 AI를 쓸 수 없어요. 크레딧이 있는데도 이렇게 나오면, 키가 크레딧을 넣은 프로젝트가 아닌 다른 프로젝트에서 만들어진 거예요. Google AI Studio의 API 키 화면에서 결제(크레딧)가 연결된 프로젝트를 골라 키를 새로 만들어 설정에 넣어 주세요. 지금 대본은 그대로 뒀어요.",
        );
      }
      if (/spending cap|spend cap|spending limit/i.test(message)) {
        throw new BadRequestError(
          "AI 키 프로젝트의 지출 한도에 닿았어요(크레딧이 남아 있어도 막혀요). Google AI Studio의 결제·지출 화면에서 그 프로젝트의 지출 한도를 올리거나 없애 주세요. 지금 대본은 그대로 뒀어요.",
        );
      }
      if (/\(429\)|RESOURCE_EXHAUSTED|quota/i.test(message)) {
        throw new BadRequestError(
          `구글이 AI 사용을 잠깐 막았어요(사용 한도). 1분쯤 기다렸다가 다시 눌러 주세요. 계속 나오면 AI Studio에서 그 프로젝트의 지출 한도·하루 사용량(ai.dev/rate-limit)을 확인하거나 다른 AI 키를 넣어 주세요. 지금 대본은 그대로 뒀어요.${googleSays(message)}`,
        );
      }
      if (/billing/i.test(message)) {
        throw new BadRequestError(
          "AI 키의 구글 프로젝트에 결제가 연결돼 있지 않아요. Google AI Studio에서 결제(크레딧)를 연결하거나, 설정에서 다른 AI 키를 넣어 주세요. 지금 대본은 그대로 뒀어요.",
        );
      }
      throw new BadRequestError(aiScriptFailMessage(message));
    }
  }

  // Which photo shows on which line: by what the photos show (vision AI), not by their names.
  try {
    scenes = await matchShotsByVision(project, scenes, settings);
  } catch (error) {
    console.error("[shots]", error);
  }

  // One video prompt per photo, written from the photo and its line (never blocks the script).
  let pool = project.assets;
  try {
    pool = await writePhotoPrompts(project, scenes, settings);
  } catch (error) {
    console.error("[photo-prompts]", error);
  }
  // Back to the full photo list (photos left out of the final lane stay as candidates).
  const written = new Map(pool.map((a) => [a.id, a]));
  let assets = current.assets.map((a) => written.get(a.id) ?? a);
  // Free scenery that fits the lines, swapped fresh on every regeneration (never blocks the script).
  ({ assets, scenes } = await removeOldScenery(id, assets, scenes));
  if (project.style.autoScenery) {
    try {
      ({ assets, scenes } = await addScenery(id, { ...project, assets }, scenes, settings));
    } catch (error) {
      console.error("[scenery]", error);
    }
  }

  // 썸네일 문구 2줄 → the hook scene's caption (the cover), instead of the spoken first sentence.
  if (source === "ai") {
    try {
      const cover = await writeCoverText(project, scenes, settings);
      if (cover) scenes = scenes.map((s, i) => (i === 0 ? { ...s, caption: cover } : s));
    } catch (error) {
      console.error("[cover]", error);
    }
  }
  if (!ownKeyword) keyword = pickKeyword(scenes.map((s) => s.narration || s.caption).join(" "));
  const copy = buildCopy({ ...project, assets, scenes }, hookLineFor(scenes, project.style.template), keyword);
  // 릴스 캡션: our format (💙 훅 / 요약 / ✔ 3줄 / 📌⚠️❤️ / 마무리 / 대가성 / 태그), written by AI from the script.
  let aiCaption: { caption: string; hashtags: string[] } | null = null;
  if (source === "ai") {
    try {
      aiCaption = await writeCaption({ ...project, copy: { ...project.copy, linkNumber } }, scenes, settings);
    } catch (error) {
      console.error("[caption]", error);
    }
  }
  if (aiCaption) {
    copy.caption = aiCaption.caption;
    copy.hashtags = aiCaption.hashtags;
  } else if (aiHashtags.length) {
    copy.caption = copy.caption.replace(copy.hashtags.map((t) => `#${t}`).join(" "), aiHashtags.map((t) => `#${t}`).join(" "));
    copy.hashtags = aiHashtags;
  }
  copy.caption = swapCaptionBullet(copy.caption, randomBullet());
  Object.assign(copy, platformCaptions(copy.caption, copy.hashtags, scenes[0]?.caption ?? "", { linkNumber: copy.linkNumber, what: project.shop ? "제품" : "숙소", channel: project.style.watermark }));

  const cleared = await clearNarration(project);
  // 메이 12/17: 「가져오기」가 끝나기 전에 대본을 누르면, 대본이 끝날 때 처음 읽은 옛 프로젝트로 덮어써서
  // 그사이 들어온 사진·숙소 정보가 통째로 사라졌다 → 저장할 때 최신 숙소 정보와 그사이 새로 들어온 사진은 살린다.
  const loadedIds = new Set(current.assets.map((a) => a.id))
  let saved = await updateProject(id, (latest) => ({
    ...cleared,
    product: { ...latest.product, refScript: latest.product.refScript || cleared.product.refScript },
    assets: [...assets, ...latest.assets.filter((a) => !loadedIds.has(a.id) && !assets.some((b) => b.id === a.id))],
    spareAssets: latest.spareAssets ?? cleared.spareAssets,
    scenes,
    copy: { ...copy, commentKeyword: keyword },
    status: cleared.status === "draft" ? "scripted" : cleared.status,
  }));
  // Scenery can show people too: same mosaic as the stay's own photos.
  if (saved.assets.some((a) => a.scenery && !a.faceChecked)) {
    try {
      ({ project: saved } = await blurNewFaces(id));
    } catch (error) {
      console.error("[faces]", error);
    }
  }
  return Response.json({ project: saved, source, warning });
});

/** 구글 오류의 첫 문장 (원인 확인용, 메이 12/20 「그동안 되다가 저렇게 됐어」). */
function googleSays(message: string): string {
  const m = message.match(/"message":\s*"([^"]{1,160})/);
  return m ? ` (구글 안내: ${m[1].split(/\\n|\. /)[0]})` : "";
}
