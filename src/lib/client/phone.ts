/** A touch phone (iPhone/Android): previews there skip heavy full-frame effects (메이 12/13 아이폰 탭 꺼짐). */
export function phonePreview(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}
