/**
 * 검수 고칠 점 버튼 (메이 12/10): 수강생이 영어 프롬프트를 몰라도 버튼으로 고친다. 버튼마다 붙는 영어 지시.
 * image = 이미지 다시 만들 때, video = 영상 다시 만들 때.
 */
export const REVIEW_FIXES = [
  { id: "no-hands", label: "손·폰 빼기", for: "image", text: "No hands, no arms, no phone, no camera anywhere in the picture." },
  { id: "no-people", label: "사람 빼기", for: "both", text: "No people at all, not even far away." },
  { id: "same-as-photo", label: "원본이랑 똑같이", for: "image", text: "Match the original photo exactly: same layout, same objects in the same places, same windows and furniture; change only the season." },
  { id: "more-snow", label: "눈 더 많이", for: "image", text: "More visible snow on roofs, trees and the ground." },
  { id: "less-snow", label: "눈 덜", for: "image", text: "Only a light dusting of snow." },
  { id: "keep-light", label: "빛·시간 그대로", for: "image", text: "Keep the exact time of day and lighting of the original photo." },
  { id: "no-indoor-snow", label: "실내 눈·비 빼기", for: "both", text: "Nothing falls indoors: no snow, rain, sparkles or particles in the air inside." },
  { id: "steady", label: "흔들림 없이", for: "video", text: "Perfectly steady, smooth gimbal camera; no shaking or bobbing." },
  { id: "bigger-move", label: "더 크게 움직이기", for: "video", text: "Make the camera move clearly visible for the whole clip: a steady, noticeable glide, not a still image." },
  // 메이 12/15 「이미지가 고정이고 그냥 아래로 움직이기만」
  { id: "real-depth", label: "사진이 밀리기만 해요", for: "video", text: "Last time it looked like a flat photo sliding (camera only tilted). Now the camera itself travels forward through the space, so near things pass faster than far things (real 3D depth, parallax); water and light keep moving naturally. No tilt, no pan." },
  { id: "slower", label: "더 천천히", for: "video", text: "Slower, calmer camera movement." },
  { id: "no-cut", label: "장면 안 바뀌게", for: "video", text: "One continuous shot; the scene never changes or cuts to another place." },
  { id: "still-curtains", label: "커튼·물건 고정", for: "video", text: "Curtains, umbrellas and objects stay completely still; only the camera moves." },
] as const;

export type ReviewFixId = (typeof REVIEW_FIXES)[number]["id"];

export function fixText(ids: readonly string[] | undefined, target: "image" | "video"): string {
  return REVIEW_FIXES.filter((f) => ids?.includes(f.id) && (f.for === "both" || f.for === target))
    .map((f) => f.text)
    .join(" ");
}
