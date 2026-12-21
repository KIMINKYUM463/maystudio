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
    "winter only in the view through the windows (snowy trees or roofs outside); inside the room there is no snow at all, nothing falls from above, the floor, furniture and bed stay dry and clean, warm cozy indoor light",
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
export type PeopleMode = "none" | "pov" | "family" | "photo";
export type PeopleOptions = { label?: string; place?: "indoor" | "outdoor"; people?: PeopleMode; hasPeople?: boolean; familyMembers?: string; momSleeves?: string; hasFamilyPhoto?: boolean; season?: ConcreteSeason; look?: "dusk" | "night" };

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
  // 메이 12/21 「폰 촬영은 사람이 있으면 사람이 들어가게」: 폰 느낌은 그대로, 사진 속 사람은 지우지 않는다
  if (opts.people === "pov" && opts.hasPeople)
    return [
      "Make it look like an ordinary smartphone photo the traveler took themselves: eye level, slightly imperfect casual framing. The phone itself is never in the picture: no phone, no camera, no screen.",
      ...peopleLines({ ...opts, people: "photo" }),
      indoor,
    ];
  if (opts.people === "pov")
    return [
      "Make it look like an ordinary smartphone photo the traveler took themselves: first-person POV at eye level, slightly imperfect casual framing. The phone itself is never in the picture: no phone, no camera, no screen, no hand holding a device.",
      // 메이 12/12 「손은 구지 넣지 않아도」: a hand resting on nothing looked staged, so the image never adds one.
      "NO people, NO hands, NO arms, NO sleeves anywhere in the picture. Do not add a hand even if the scene invites one.",
      indoor,
    ];
  // 메이 12/21: 수강생이 사람 있는 사진을 넣으면 「사람 없음」으로 지우지 말고 그 사람 그대로
  if (opts.people === "photo")
    return [
      "Keep every person already in the photo exactly as they are: same faces, hair, body, clothes, pose and position. Do not remove anyone and do not add anyone new.",
      "Every person in the picture is Korean (East Asian) — never Western or other-looking people.",
    ];
  if (opts.people === "family")
    return [
      opts.hasFamilyPhoto
        ? `Add the Korean (East Asian) people from the second attached photo${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it. Keep each person's face, hair, glasses, hair ties and body exactly like in the second photo; do not change who they are.`
        : `Add Korean (East Asian) travelers${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it.`,
      // 메이 12/14 「인물 나올 때 꼭 한국인」
      "Every person in the picture is Korean (East Asian) — never Western or other-looking people.",
      // 메이 12/15 학생 「수영장이니까 긴팔 래시가드」: 가족 사진의 니트 그대로 수영장에 앉혀져 나왔다
      ...(isSwimLabel(opts.label)
        ? ["This is a swimming/bathing place: everyone wears swimwear — fitted long-sleeve rash guards with swim shorts or leggings (children too), wet hair if in the water. Change only their clothes; faces and hair stay the same. No knitwear, sweaters or everyday clothes."]
        : []),
      "Like a phone photo their travel companion took of them: candid, mid-action. They may look at the camera and smile. Real body proportions, the place stays exactly the same around them.",
      indoor,
    ];
  return ["NO people, NO hands. Do not add any person, even far away."];
}

export function buildSeasonPrompt(season: ConcreteSeason, sceneLine = "", opts: PeopleOptions = {}): string {
  // The Korean reel line is no longer sent: the model drew it into the picture as a caption (메이 12/12).
  void sceneLine;
  // 메이 12/14 「클로드에서 할 때는 김이 잘 생성되는데 왜 여긴 안 돼」: a separate steam sentence lost to the long
  // 「nothing invented」 lines → steam is part of the season line itself and the one allowed addition.
  const steamy = season === "winter" && isHotWaterLabel(opts.label);
  return [
    "Redraw this exact photo of a travel accommodation as the same place in another season. It is already cropped to vertical 9:16: keep this exact framing and camera angle, taken from the same spot.",
    ...seasonLines(season, opts.label, opts.place).map((line) => (steamy ? `${line} ${STEAM_LINE}` : line)),
    `Keep the place exactly the same: same building, roof, ceiling, pillars, room layout, furniture, windows, pools, materials and lamps. Nothing moved, invented or removed${steamy ? " (the rising steam above the hot water is the one thing to add)" : ""}. Do not add roofs, walls, sky or structures that are not in the photo.`,
    // 메이 12/14: 레퍼런스가 해 질 녘·밤 톤이면 그 빛으로 (한낮 겨울은 광고 사진처럼 평평했다)
    opts.look === "dusk"
      ? "Time of day like the reference reel: blue hour just after sunset — deep blue sky outside, every lamp, window light and pool light inside glowing warm (about 3000K), cozy and premium. Keep the structures exactly the same; only the light changes."
      : opts.look === "night"
        ? "Time of day like the reference reel: night — dark navy sky, all lamps, windows and pool lights glowing warm, cozy and premium. Keep the structures exactly the same; only the light changes."
        : "Keep the same time of day and the same lighting as the photo (a night photo stays night with the same lamps on); only the seasonal details change.",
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
function seasonLines(season: ConcreteSeason, label = "", place?: "indoor" | "outdoor"): string[] {
  if (place === "outdoor") return [`Season: ${SEASON_LOOKS[season]}.`];
  if (place === "indoor" || isIndoorLabel(label)) return [`This photo is INDOORS. Season: ${INDOOR_LOOKS[season]}.`];
  return [
    "First decide whether this photo is indoors (inside a room, bathroom, lobby, restaurant or indoor pool) or outdoors.",
    `If it is indoors: ${INDOOR_LOOKS[season]}. Never put snow, rain or flakes inside.`,
    `If it is outdoors: ${SEASON_LOOKS[season]}.`,
  ];
}

const STEAM_LINE = "Deep winter cold air: light white steam rises from the warm hot spring water, clearly visible above the water surface.";

/** Places where people wear swimwear (pools, water parks, private spa/jacuzzi). */
export function isSwimLabel(label = ""): boolean {
  return /수영장|풀|워터|물놀이|자쿠지|월풀|스파|온천|노천|pool|spa|jacuzzi/i.test(label);
}

/** Hot water a guest sits in (온천·노천탕·스파·자쿠지·욕조): steams in winter. Swimming pools are left out. */
/** 수영장 사진 (풀빌라·온수풀·인피니티풀 포함, 풀밭 제외). */
export function isPoolLabel(label = ""): boolean {
  return /수영장|풀(?!밭)|pool/i.test(label);
}

export function isHotWaterLabel(label = ""): boolean {
  return /온천|노천|탕|스파|자쿠지|히노끼|욕조|사우나|spa|onsen|jacuzzi/i.test(label);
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

/** Who is in this photo's AI image and clip: the user's pick, else the people the photo already shows, else by its name. */
export function assetPeople(asset: { people?: PeopleMode; label?: string; hasPeople?: boolean }): PeopleMode {
  const label = asset.label ?? "";
  const shows = assetShowsPeople(asset);
  // 사람 있는 사진: 기본이 폰 촬영이면 폰 촬영 그대로(사람은 살림), 장소만 컷(전경·외관 등)이면 사진 속 사람 그대로
  const fallback = defaultPeople(label);
  return effectivePeople(asset.people ?? (shows && fallback === "none" ? "photo" : fallback), label);
}

/** The photo already shows people (AI saw them, or its name says so). */
export function assetShowsPeople(asset: { label?: string; hasPeople?: boolean }): boolean {
  return Boolean(asset.hasPeople || /사람|인물|가족|커플|아이|부모|친구|모델/.test(asset.label ?? ""));
}

/** The clip's people line for a photo: 등장인물 → the family photo (or keep), photo people → keep, else nobody. */
export function assetVideoPeople(asset: { people?: PeopleMode; label?: string; hasPeople?: boolean }, hasFamilyPhoto = false): "none" | "same" | "family" {
  const mode = assetPeople(asset);
  if (mode === "family") return hasFamilyPhoto ? "family" : "same";
  return mode === "photo" || (mode === "pov" && assetShowsPeople(asset)) ? "same" : "none";
}
