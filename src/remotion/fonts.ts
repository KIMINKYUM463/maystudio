import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";
import { FONT_CHOICES } from "./font-choices";
import { FONT } from "./theme";

let loaded: Promise<unknown> | null = null;

/** 글꼴 하나를 못 받아도(401·끊김 등) 영상이 멈추지 않게: 그 글꼴만 기본 글꼴로 두고 계속 간다. */
function load(family: string, file: string, weight: string): Promise<unknown> {
  return loadFont({ family, url: staticFile(file), weight }).catch((error: unknown) => {
    console.warn(`글꼴을 불러오지 못했어요: ${file}`, error);
  });
}
const extra = new Map<string, Promise<unknown>>();

/** Loads the bundled fonts once, plus the picked subtitle/cover fonts (each is several MB, so only those). */
export function ensureFonts(...choices: string[]): Promise<unknown> {
  const picks = FONT_CHOICES.filter((f) => choices.includes(f.id) && f.family !== FONT.sans && f.family !== FONT.display);
  for (const pick of picks) {
    if (!extra.has(pick.id)) extra.set(pick.id, load(pick.family, pick.file, "400"));
  }
  loaded ??= Promise.all([
    load(FONT.sans, "fonts/PretendardVariable.woff2", "100 900"),
    load(FONT.display, "fonts/BlackHanSans-Regular.ttf", "400"),
    load(FONT.serif, "fonts/NanumMyeongjo-ExtraBold.ttf", "800"),
  ]);
  return Promise.all([loaded, ...picks.map((p) => extra.get(p.id))]);
}
