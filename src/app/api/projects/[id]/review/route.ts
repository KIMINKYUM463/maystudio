import { callProvider, hasLlm } from "@/lib/server/llm";
import { route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";
import { fixText } from "@/lib/script/review-fixes";

type Ctx = { params: Promise<{ id: string }> };

const TRANSLATE = `You turn a Korean reviewer's note about an AI travel image or video into one short English instruction for the
image/video model. Say only what to change, concretely (objects, places, motion). No preamble, one or two sentences.`;

/**
 * 「표시한 것만 다시 만들기」 (메이 12/10 검수): for every photo marked 이미지 다시 / 영상만 다시, the English fix to add
 * (chip texts + the Korean note translated). Photos marked 빼기 are taken out of the scenes.
 */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  const jobs: Array<{ assetId: string; target: "image" | "video"; fix: string }> = [];
  for (const a of project.assets) {
    if (a.review !== "image" && a.review !== "video") continue;
    const target = a.review;
    let note = "";
    if (a.reviewNote?.trim() && hasLlm(settings)) {
      note = (await callProvider(settings, TRANSLATE, a.reviewNote.trim(), false).catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 400);
    }
    jobs.push({ assetId: a.id, target, fix: [fixText(a.reviewFixes, target), note].filter(Boolean).join(" ") });
  }
  const dropped = new Set(project.assets.filter((a) => a.review === "drop").map((a) => a.id));
  const updated = dropped.size
    ? await updateProject(id, (p) => ({
        ...p,
        scenes: p.scenes.map((s) => {
          const shots = [s.assetId, ...s.extraAssetIds].filter((x): x is string => Boolean(x) && !dropped.has(x as string));
          if (shots.length === 0) return s; // the only picture of a line stays; the user picks another
          return { ...s, assetId: shots[0], extraAssetIds: shots.slice(1) };
        }),
        assets: p.assets.map((a) => (dropped.has(a.id) ? { ...a, final: false } : a)),
      }))
    : project;
  return Response.json({ project: updated, jobs });
});
