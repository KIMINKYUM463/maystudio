import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";
import { FONT_CHOICES, weightFile } from "./font-choices";
import { FONT } from "./theme";

let loaded: Promise<unknown> | null = null;

/** 글꼴 하나를 못 받아도(401·끊김 등) 영상이 멈추지 않게: 그 글꼴만 기본 글꼴로 두고 계속 간다. */
// 메이 12/27 폰 렌더링 실패 「delayRender "Loading fonts" was called but not cleared after 28000ms」: 휴대폰에서 몇 MB 글꼴 받기가
// 끝나지 않으면 영상 전체가 멈췄다 → 글꼴마다 12초까지만 기다리고, 못 받은 글꼴은 기본 글꼴로 두고 계속 만든다.
const FONT_WAIT_MS = 12_000;
function load(family: string, file: string, weight: string): Promise<unknown> {
  const font = loadFont({ family, url: staticFile(file), weight }).catch((error: unknown) => {
    console.warn(`글꼴을 불러오지 못했어요: ${file}`, error);
  });
  const late = new Promise<void>((resolve) =>
    setTimeout(() => {
      console.warn(`글꼴이 늦어서 기본 글꼴로 계속해요: ${file}`);
      resolve();
    }, FONT_WAIT_MS),
  );
  return Promise.race([font, late]);
}
const extra = new Map<string, Promise<unknown>>();

/** Loads the bundled fonts once, plus the picked subtitle/cover fonts (each is several MB, so only those). */
export function ensureFonts(...choices: string[]): Promise<unknown> {
  const picks = FONT_CHOICES.filter((f) => choices.includes(f.id) && f.family !== FONT.sans && f.family !== FONT.display);
  for (const pick of picks) {
    if (!extra.has(pick.id)) extra.set(pick.id, load(pick.family, pick.file, "400"));
  }
  // 두께를 고른 글꼴: 「글꼴id@두께」 (메이 12/28 두께 바)
  const weighted: string[] = [];
  for (const choice of choices) {
    const [id, w] = choice.split("@");
    const hit = w ? weightFile(id, Number(w)) : null;
    if (!hit) continue;
    if (!extra.has(choice)) extra.set(choice, load(hit.family, hit.file, "400"));
    weighted.push(choice);
  }
  loaded ??= Promise.all([
    load(FONT.sans, "fonts/PretendardVariable.woff2", "100 900"),
    load(FONT.display, "fonts/BlackHanSans-Regular.ttf", "400"),
    load(FONT.serif, "fonts/NanumMyeongjo-ExtraBold.ttf", "800"),
  ]);
  return Promise.all([loaded, ...picks.map((p) => extra.get(p.id)), ...weighted.map((c) => extra.get(c))]);
}
