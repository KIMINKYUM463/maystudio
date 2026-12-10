import { writeCaption } from "@/lib/server/caption-text";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/** 「AI로 캡션 쓰기」: the reel caption in our format from the current script. */
export const POST = route(async (_request: Request, { params }: Ctx) => {
  const { id } = await params;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  if (!project.scenes.length) throw new BadRequestError("대본이 없어요. 먼저 대본을 만들어 주세요.");
  const result = await writeCaption(project, project.scenes, settings);
  if (!result) throw new BadRequestError("캡션을 만들지 못했어요. 설정에서 AI 키를 확인하고 다시 눌러 주세요.");
  const updated = await updateProject(id, (p) => ({ ...p, copy: { ...p.copy, caption: result.caption, hashtags: result.hashtags } }));
  return Response.json({ project: updated });
});
