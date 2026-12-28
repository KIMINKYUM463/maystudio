import { writeCaption } from "@/lib/server/caption-text";
import { writeShopCaption } from "@/lib/server/shop/caption";
import { buildDmTemplate, platformCaptions } from "@/lib/script/copy";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「AI로 캡션 쓰기」: the reel caption in our format from the current script. */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  if (!project.scenes.length) throw new BadRequestError("대본이 없어요. 먼저 대본을 만들어 주세요.");
  // 쇼핑숏폼은 쇼핑 캡션 형식으로 (메이 12/28)
  if (project.shop) {
    const shopCap = await writeShopCaption(project, settings);
    const updated = await updateProject(id, (p) => ({
      ...p,
      copy: { ...p.copy, caption: shopCap.caption, hashtags: shopCap.hashtags, pinnedComment: shopCap.pinned, dmTemplate: p.copy.dmTemplate || buildDmTemplate({ ...p.product, platform: "coupang" }), ...platformCaptions(shopCap.caption, shopCap.hashtags, p.scenes[0]?.caption ?? "", { linkNumber: p.copy.linkNumber, what: "제품", channel: p.style.watermark }), ...(shopCap.ytTitle ? { youtubeTitle: shopCap.ytTitle } : {}), ...(shopCap.keyword && !p.copy.commentKeyword ? { commentKeyword: shopCap.keyword } : {}) },
    }));
    return Response.json({ project: updated });
  }
  const result = await writeCaption(project, project.scenes, settings);
  if (!result) throw new BadRequestError("캡션을 만들지 못했어요. 설정에서 AI 키를 확인하고 다시 눌러 주세요.");
  const updated = await updateProject(id, (p) => ({ ...p, copy: { ...p.copy, caption: result.caption, hashtags: result.hashtags, ...platformCaptions(result.caption, result.hashtags, p.scenes[0]?.caption ?? "", { linkNumber: p.copy.linkNumber, channel: p.style.watermark }), ...(result.ytTitle ? { youtubeTitle: result.ytTitle.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").trim().slice(0, 100) } : {}) } }));
  return Response.json({ project: updated });
});
