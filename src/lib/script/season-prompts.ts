import type { Season } from "../types";

export type ConcreteSeason = Exclude<Season, "auto">;

export const SEASON_LABELS: Record<ConcreteSeason, string> = {
  spring: "봄",
  summer: "여름",
  autumn: "가을",
  winter: "겨울",
};

/** "auto" → the season of `now` in Korea (Mar–May spring, Jun–Aug summer, Sep–Nov autumn, Dec–Feb winter). */
export function resolveSeason(season: Season, now = new Date()): ConcreteSeason {
  if (season !== "auto") return season;
  const month = now.getMonth() + 1;
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

const SEASON_LOOKS: Record<ConcreteSeason, string> = {
  spring:
    "spring: the existing trees show soft pink blossoms and fresh light-green leaves, gentle morning sunlight, clean airy colors",
  summer:
    "summer: the existing trees are lush deep green, clear blue sky with a few white clouds, crisp bright sunlight",
  autumn:
    "autumn: the existing trees and plants turn red, orange and yellow, warm late-afternoon sunlight with natural true-to-life colors (no orange filter, the sky stays a real sky)",
  winter:
    "winter: light fresh snow on the existing roofs, trees, plants and open ground, a few gently falling snowflakes are fine, bare or snow-dusted branches instead of summer leaves",
};

/**
 * Instruction for an image-edit model (nano-banana): repaint the season, keep the place exactly as it is.
 * The scene line only sets the mood; it must never add buildings, signs or objects the stay does not have.
 */
export type PeopleMode = "none" | "pov" | "family";
export type PeopleOptions = { people?: PeopleMode; familyMembers?: string; momSleeves?: string; hasFamilyPhoto?: boolean; season?: ConcreteSeason };

/** Mother's sleeves when the setting is blank: follows the reel's season (메이 12/10 「계절에 맞아야 하니깐」). */
export const SEASON_SLEEVES: Record<ConcreteSeason, string> = {
  spring: "a light beige cotton cardigan",
  summer: "a short-sleeved white linen shirt (bare forearm)",
  autumn: "an oatmeal knit cardigan",
  winter: "a thick cream wool knit sweater",
};

/** 우리 방식(1인칭 폰 촬영·가족): who appears in the picture and how (메이 2026-12-10, 가족은 카메라 보고 웃어도 됨). */
export function peopleLines(opts: PeopleOptions = {}): string[] {
  const sleeves = opts.momSleeves?.trim() || (opts.season ? SEASON_SLEEVES[opts.season] : "");
  const indoor = "If this is indoors, everyone is barefoot or in socks or slippers, never shoes.";
  if (opts.people === "pov")
    return [
      "Make it look like an ordinary smartphone photo the mother took herself: first-person POV at eye level, slightly imperfect casual framing. The phone itself is never in the picture: no phone, no camera, no screen, no hand holding a device.",
      `NO people. NO hands or arms, unless she is clearly holding or using something the scene is about (a cup, spoon, door handle, fishing rod); then exactly one normal-size hand${sleeves ? ` in her sleeve: ${sleeves}` : ""}.`,
      indoor,
    ];
  if (opts.people === "family")
    return [
      opts.hasFamilyPhoto
        ? `Add our family from the second attached photo${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it. Keep each person's face, hair, glasses, hair ties and body exactly like in the second photo; do not change who they are.`
        : `Add a Korean family${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it.`,
      "Like a photo the mother took of them on her phone: candid, mid-action. They may look at the camera and smile. Real body proportions, the place stays exactly the same around them.",
      indoor,
    ];
  return ["NO people, NO hands. Do not add any person, even far away."];
}

export function buildSeasonPrompt(season: ConcreteSeason, sceneLine = "", opts: PeopleOptions = {}): string {
  const line = sceneLine.trim().slice(0, 120);
  return [
    "Redraw this exact photo of a travel accommodation as the same place in another season. It is already cropped to vertical 9:16: keep this exact framing and camera angle, taken from the same spot.",
    `Season: ${SEASON_LOOKS[season]}.`,
    "Keep the place exactly the same: same building, roof, ceiling, pillars, room layout, furniture, windows, pools, materials and lamps. Nothing moved, invented or removed. Do not add roofs, walls, sky or structures that are not in the photo.",
    "Keep the same time of day and the same lighting as the photo (a night photo stays night with the same lamps on); only the seasonal details change.",
    // A first test turned a ski slope into rice paddies; the stay's surroundings must never be invented.
    "Keep the surrounding landscape the same too: same mountains, slopes, sea, lawns and terrain. Do not add fields, crops, water or plants that are not in the photo; only recolor what is there.",
    // 메이 12/10 「실내에서는 눈이나 비가 내리지 않게」
    "Indoors (rooms, lobbies, restaurants, indoor pools) nothing falls inside: no snow, rain or flakes in the air indoors; snow and weather only appear outside the windows.",
    ...peopleLines({ season, ...opts }),
    `Natural, sharp detail like a real photo. No text, no logos, no watermarks, no borders${opts.people === "family" ? "" : ", no visible faces"}.`,
    line ? `The reel line over this shot (mood only, do not write it): "${line}".` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Starting choice per photo: scenery shots stay empty, everything else is the mother's first-person phone shot. */
export function defaultPeople(label = ""): PeopleMode {
  return /전경|외관|야경|항공|풍경|주변|입구|로비|주차|관광|공사/.test(label) ? "none" : "pov";
}

/**
 * Baths men and women use separately (온천·노천탕·사우나·대중탕·찜질·스파 탕): never put the family in together
 * (메이 2026-12-10 「혼탕도 아닌데 같이 넣으면 어떡해」). Pools and water parks are fine (swimsuits, mixed).
 * A private bath in the room (객실 노천탕·개별 스파·자쿠지) is a family space, so it stays allowed.
 */
export function isSharedBath(label = ""): boolean {
  if (/객실|개별|전용|프라이빗|자쿠지|월풀|스파 ?빌라|풀빌라|수영장|워터|키즈풀|인피니티/.test(label)) return false;
  return /온천|노천탕|대중탕|사우나|찜질|목욕|탕$|스파/.test(label);
}

/** The people mode actually used: 「우리 가족」 in a shared bath falls back to the empty place. */
export function effectivePeople(people: PeopleMode, label = ""): PeopleMode {
  return people === "family" && isSharedBath(label) ? "none" : people;
}
