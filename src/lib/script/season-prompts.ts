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

/** Indoors only the view outside the windows shows the season (메이 12/12 「실내에도 다 눈이 내리고 있어」). */
const INDOOR_LOOKS: Record<ConcreteSeason, string> = {
  spring: "spring only in the view through the windows (blossoms, fresh green); the room itself stays exactly as it is",
  summer: "summer only in the view through the windows (lush green, bright sky); the room itself stays exactly as it is",
  autumn: "autumn only in the view through the windows (red and yellow leaves); the room itself stays exactly as it is",
  winter:
    "winter only in the view through the windows (snowy trees or roofs outside); inside the room there is no snow at all, nothing falls in the air, the floor, furniture, bed and water stay dry and clean, warm cozy indoor light",
};

/** Photo labels that are clearly inside a building (rooms, baths, lobby, indoor pool). Outdoor words win. */
export function isIndoorLabel(label = ""): boolean {
  if (/노천|야외|외관|전경|마당|정원|테라스|발코니|루프탑|옥상|해변|바다|산책|주변|항공|야경|풍경|입구|주차|캠핑|카라반|인피니티/.test(label)) return false;
  return /객실|침실|침대|방|룸|거실|주방|부엌|욕실|화장실|욕조|자쿠지|월풀|사우나|찜질|로비|라운지|레스토랑|식당|조식|카페|실내|복도|온돌|스위트|트윈|더블|디럭스|스탠다드|패밀리/.test(label);
}

/**
 * Instruction for an image-edit model (nano-banana): repaint the season, keep the place exactly as it is.
 * The scene line only sets the mood; it must never add buildings, signs or objects the stay does not have.
 */
export type PeopleMode = "none" | "pov" | "family";
export type PeopleOptions = { label?: string; people?: PeopleMode; familyMembers?: string; momSleeves?: string; hasFamilyPhoto?: boolean; season?: ConcreteSeason };

/** Mother's sleeves when the setting is blank: follows the reel's season (메이 12/10 「계절에 맞아야 하니깐」). */
export const SEASON_SLEEVES: Record<ConcreteSeason, string> = {
  spring: "a light beige cotton cardigan",
  summer: "a short-sleeved white linen shirt (bare forearm)",
  autumn: "an oatmeal knit cardigan",
  winter: "a thick cream wool knit sweater",
};

/** 우리 방식(1인칭 폰 촬영·가족): who appears in the picture and how (메이 2026-12-10, 가족은 카메라 보고 웃어도 됨). */
export function peopleLines(opts: PeopleOptions = {}): string[] {
  const indoor = "If this is indoors, everyone is barefoot or in socks or slippers, never shoes.";
  if (opts.people === "pov")
    return [
      "Make it look like an ordinary smartphone photo the mother took herself: first-person POV at eye level, slightly imperfect casual framing. The phone itself is never in the picture: no phone, no camera, no screen, no hand holding a device.",
      // 메이 12/12 「손은 구지 넣지 않아도」: a hand resting on nothing looked staged, so the image never adds one.
      "NO people, NO hands, NO arms, NO sleeves anywhere in the picture. Do not add a hand even if the scene invites one.",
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
  // The Korean reel line is no longer sent: the model drew it into the picture as a caption (메이 12/12).
  void sceneLine;
  return [
    "Redraw this exact photo of a travel accommodation as the same place in another season. It is already cropped to vertical 9:16: keep this exact framing and camera angle, taken from the same spot.",
    ...seasonLines(season, opts.label),
    "Keep the place exactly the same: same building, roof, ceiling, pillars, room layout, furniture, windows, pools, materials and lamps. Nothing moved, invented or removed. Do not add roofs, walls, sky or structures that are not in the photo.",
    "Keep the same time of day and the same lighting as the photo (a night photo stays night with the same lamps on); only the seasonal details change.",
    // A first test turned a ski slope into rice paddies; the stay's surroundings must never be invented.
    "Keep the surrounding landscape the same too: same mountains, slopes, sea, lawns and terrain. Do not add fields, crops, water or plants that are not in the photo; only recolor what is there.",
    ...peopleLines({ season, ...opts }),
    `Natural, sharp detail like a real photo. Do not write any words, letters, captions or subtitles anywhere in the image. No text, no logos, no watermarks, no borders or blank bands${opts.people === "family" ? "" : ", no visible faces"}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 메이 12/10 「실내에서는 눈이나 비가 내리지 않게」 → 12/12 still snowing indoors: the season look must not reach an
 * indoor photo at all. A clearly indoor label gets the indoor look only; otherwise the model decides first.
 */
function seasonLines(season: ConcreteSeason, label = ""): string[] {
  if (isIndoorLabel(label)) return [`This photo is INDOORS. Season: ${INDOOR_LOOKS[season]}.`];
  return [
    "First decide whether this photo is indoors (inside a room, bathroom, lobby, restaurant or indoor pool) or outdoors.",
    `If it is indoors: ${INDOOR_LOOKS[season]}. Never put snow, rain or flakes inside.`,
    `If it is outdoors: ${SEASON_LOOKS[season]}.`,
  ];
}

/** Starting choice per photo: scenery shots stay empty, everything else is the mother's first-person phone shot. */
export function defaultPeople(label = ""): PeopleMode {
  return /전경|외관|야경|항공|풍경|주변|입구|로비|주차|관광|공사/.test(label) ? "none" : "pov";
}

/** Places where a family photo looks natural: water play, yard, BBQ, the room itself (메이 12/12 「한 번도 가족이 안 나옴」). */
const FAMILY_SPOT = /수영장|풀|물놀이|워터|키즈|놀이|마당|정원|잔디|바베큐|BBQ|캠핑|불멍|테라스|거실|객실|침대|온돌|해변|바다|계곡|산책|체험|낚시|식사|조식|다이닝/i;
const NOT_FAMILY = /전경|외관|야경|항공|입구|주차|로비|화장실|욕실|관광|공사/;

type PeopleAsset = { id: string; label?: string; people?: PeopleMode; final?: boolean; scenery?: boolean };

/**
 * Up to two photos per reel get 「우리 가족」 on their own (공통 규칙: 가족 얼굴 컷은 한 편에 1~2컷), picked from the
 * photos in the reel (final lane if used) that nobody set by hand. Explicit 「우리 가족」 picks count toward the two.
 */
export function autoFamilyIds(assets: PeopleAsset[]): Set<string> {
  const pool = assets.some((a) => a.final) ? assets.filter((a) => a.final) : assets;
  let left = 2 - pool.filter((a) => a.people === "family").length;
  const ids = new Set<string>();
  for (const a of pool) {
    if (left <= 0) break;
    const label = a.label ?? "";
    if (a.people || a.scenery || !FAMILY_SPOT.test(label) || NOT_FAMILY.test(label) || isSharedBath(label)) continue;
    ids.add(a.id);
    left--;
  }
  return ids;
}

/** Who appears in this photo: the hand-picked choice, else auto family (≤2 per reel), else place-only / first-person. */
export function peopleFor(asset: PeopleAsset, assets: PeopleAsset[]): PeopleMode {
  const chosen = asset.people ?? (autoFamilyIds(assets).has(asset.id) ? "family" : defaultPeople(asset.label));
  return effectivePeople(chosen, asset.label);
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
