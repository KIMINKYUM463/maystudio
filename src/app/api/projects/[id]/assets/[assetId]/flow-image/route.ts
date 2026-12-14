import { promises as fs } from "node:fs";
import path from "node:path";
import { deleteProjectFile, inspectImage, MAX_IMAGE_BYTES } from "@/lib/server/assets";
import { BadRequestError, route } from "@/lib/server/http";
import { getProject, projectFilePath, updateProject } from "@/lib/server/store";
import { resolveSeason } from "@/lib/script/season-prompts";

type Ctx = { params: Promise<{ id: string; assetId: string }> };

/**
 * multipart/form-data `file`: the 9:16 season/script image the 메이 Flow 도우미 brought back from Google Flow, or an image the
 * creator uploads in 「이 컷 고치기」.
 * It replaces the photo like the Replicate season image does; the untouched photo stays as preSeasonFile (undo).
 */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id, assetId } = await params;
  const project = await getProject(id);
  if (!project.assets.some((a) => a.id === assetId)) throw new BadRequestError("사진을 찾을 수 없습니다.");
  const upload = (await request.formData()).get("file");
  if (!(upload instanceof File) || upload.size === 0) throw new BadRequestError("받은 이미지가 없습니다.");
  if (upload.size > MAX_IMAGE_BYTES) throw new BadRequestError("이미지는 15MB 이하만 가능합니다.");
  const buffer = Buffer.from(await upload.arrayBuffer());
  const { ext, width, height } = inspectImage(buffer);
  const file = path.posix.join("assets", `${assetId}-flow-${Date.now().toString(36)}.${ext}`);
  const target = projectFilePath(id, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, buffer);
  let replaced: string | undefined;
  try {
    const updated = await updateProject(id, (p) => ({
      ...p,
      assets: p.assets.map((a) => {
        if (a.id !== assetId) return a;
        // A photo with a clip keeps its clip: the new image waits beside it until a clip is made from it (메이 12/14).
        if (a.videoFile) {
          replaced = a.draftFile;
          return { ...a, draftFile: file };
        }
        if (a.preSeasonFile) replaced = a.file; // an earlier AI image of this photo is dropped
        // 검수에서 「다시」로 표시한 사진이면 회차를 올리고 표시를 「좋음」으로 돌린다 (카드에 「다시 만듦 v2」)
        const remade = a.review === "image" ? { review: "ok" as const, reviewFixes: [], reviewNote: "", revision: (a.revision ?? 1) + 1 } : {};
        return { ...a, file, width, height, season: resolveSeason(p.style.season), preSeasonFile: a.preSeasonFile ?? a.file, ...remade };
      }),
    }));
    return Response.json({ project: updated }, { status: 201 });
  } catch (error) {
    await deleteProjectFile(id, file);
    throw error;
  } finally {
    if (replaced && replaced !== file) await deleteProjectFile(id, replaced);
  }
});
