import { writeCoverText } from "@/lib/server/cover-text";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「AI로 커버 문구 쓰기」: a fresh 2-line thumbnail text into the first scene's caption (the cover). */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  if (!project.scenes.length) throw new BadRequestError("대본이 없어요. 먼저 대본을 만들어 주세요.");
  const cover = await writeCoverText(project, project.scenes, settings);
  if (!cover) throw new BadRequestError("커버 문구를 만들지 못했어요. 설정에서 AI 키를 확인하고 다시 눌러 주세요.");
  const updated = await updateProject(id, (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, caption: cover } : s)) }));
  return Response.json({ project: updated });
});
