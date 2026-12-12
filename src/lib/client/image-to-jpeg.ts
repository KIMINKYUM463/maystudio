// 가족 사진처럼 한 장 올리는 사진을 브라우저에서 JPG로 바꿔 올린다 (메이 12/12 「가족 사진이 아예 안 들어가요, 용량을 작게도 했는데」).
// 앱·사이트로 용량을 줄이면 HEIC·AVIF 같은 형식이 되거나 서버가 못 읽는 JPG가 나올 수 있다 → 브라우저가 열 수 있으면 다시 그려서 JPG로.

const MAX_SIDE = 2048;

export class ImageConvertError extends Error {}

export async function imageToJpeg(file: File): Promise<File> {
  const heic = /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageConvertError(
      heic
        ? "아이폰 HEIC 사진은 크롬이 열지 못해요. 사진 앱에서 JPG로 내보내거나 캡처한 사진으로 올려 주세요."
        : "이 사진 파일을 열 수 없어요. 다른 사진이나 캡처한 사진으로 올려 주세요.",
    );
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageConvertError("사진을 바꾸지 못했어요. 새로고침 후 다시 올려 주세요.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new ImageConvertError("사진을 바꾸지 못했어요. 다른 사진으로 올려 주세요.");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}
