import { promises as fs } from "node:fs";
import path from "node:path";
import { deleteDataFile, inspectImage } from "@/lib/server/assets";
import { BadRequestError, route } from "@/lib/server/http";
import { getSettings, newId, resolveDataPath, saveSettings } from "@/lib/server/store";
import { maskSettings } from "@/lib/settings-view";

/** 우리 가족 reference photo: attached to the AI image of photos set to 「가족」 so the same family appears every reel. */
export const GET = route(async () => {
  const { familyPhotoFile } = await getSettings();
  if (!familyPhotoFile) return new Response(null, { status: 404 });
  const bytes = await fs.readFile(resolveDataPath(familyPhotoFile));
  const ext = path.extname(familyPhotoFile).slice(1);
  return new Response(new Uint8Array(bytes), {
    headers: { "content-type": ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", "cache-control": "no-store" },
  });
});

export const POST = route(async (request: Request) => {
  const settings = await getSettings();
  const file = (await request.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) throw new BadRequestError("가족 사진을 선택하세요.");
  const buffer = Buffer.from(await file.arrayBuffer());
  const { ext } = inspectImage(buffer);
  const name = path.posix.join("brand", `family-${newId()}.${ext}`);
  await fs.mkdir(path.dirname(resolveDataPath(name)), { recursive: true });
  await fs.writeFile(resolveDataPath(name), buffer);
  await deleteDataFile(settings.familyPhotoFile);
  const saved = await saveSettings({ ...settings, familyPhotoFile: name });
  return Response.json({ settings: maskSettings(saved) }, { status: 201 });
});

export const DELETE = route(async () => {
  const settings = await getSettings();
  await deleteDataFile(settings.familyPhotoFile);
  const saved = await saveSettings({ ...settings, familyPhotoFile: undefined });
  return Response.json({ settings: maskSettings(saved) });
});
