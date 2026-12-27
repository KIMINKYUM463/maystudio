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
export type PeopleOptions = { door?: "hinged" | "sliding"; hand?: boolean; action?: string; label?: string; place?: "indoor" | "outdoor"; people?: PeopleMode; hasPeople?: boolean; familyMembers?: string; momSleeves?: string; faceHidden?: boolean; hasFamilyPhoto?: boolean; otherPeople?: boolean; season?: ConcreteSeason; look?: "dusk" | "night" };

/** What everyone added to a photo wears, by the reel's season (메이 12/22 겨울인데 아빠 반팔). */
const SEASON_CLOTHES: Record<ConcreteSeason, string> = {
  spring: "Everyone is dressed for spring: light long-sleeve tops, cardigans or light jackets.",
  summer: "Everyone is dressed for summer: light short-sleeve or linen clothes.",
  autumn: "Everyone is dressed for autumn: long-sleeve tops, knit sweaters or light jackets.",
  winter: "Everyone is dressed for winter: long sleeves on everyone — knit sweaters, cardigans or warm long-sleeve tops indoors, padded coats outdoors. No short sleeves, no T-shirts, no bare arms.",
};

/** Mother's sleeves when the setting is blank: follows the reel's season (메이 12/10 「계절에 맞아야 하니깐」). */
export const SEASON_SLEEVES: Record<ConcreteSeason, string> = {
  spring: "a light beige cotton cardigan",
  summer: "a short-sleeved white linen shirt (bare forearm)",
  autumn: "an oatmeal knit cardigan",
  winter: "a thick cream wool knit sweater",
};

const OTHER_PEOPLE_GONE =
  "The people in this photo are someone else's (models in an advertisement or other guests) and must NOT appear in the new picture — not their faces, hair, bodies or clothes.";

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
  // 메이 12/21 「사람 넣는 기준은 우리 클로드코드와 같게」: 손은 무언가를 들거나 쓸 때만(숟가락·컵·낚싯대·집게), 그 밖의 폰 촬영은 손 없이.
  const doing = opts.action?.trim() ? `What is happening in the picture: ${opts.action.trim()}.` : "";
  if (opts.people === "pov" && (opts.hand ?? isHoldLabel(opts.label)))
    return [
      doing,
      "Make it look like an ordinary smartphone photo the mother took herself: first-person POV at eye level, handheld, slightly imperfect casual framing, an action in progress. The phone itself is never in the picture: no phone, no camera, no screen.",
      `Only the mother's own hand appears, naturally holding or using the main thing in this place in progress (for example chopsticks or a spoon lifting food, a cup, a fishing rod, tongs on the grill) — at most one hand, real size, never reaching into empty air. Her sleeve: ${opts.momSleeves?.trim() || SEASON_SLEEVES[opts.season ?? "winter"]}. No other people, no faces.`,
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
  // 메이 12/26 「이런게 다른 사람이 다 있는데 이걸 어떻게 써 · 우리가 이미지로 재생성해야지」: 쿠팡 광고 모델·후기 속 남은
  // 그대로 두지 않고, 같은 동작을 하는 다른 한국인으로 새로 그린다 (수강생이 직접 올린 사진만 그 사람 그대로).
  if (opts.people === "photo" && opts.otherPeople)
    return [
      OTHER_PEOPLE_GONE,
      "Redraw every one of them as different Korean (East Asian) travelers in the same spot doing the same thing (same pose and action, the same number of people or fewer): new faces, different hairstyles and different clothes, so nobody looks like the people in the original photo.",
      SEASON_CLOTHES[opts.season ?? "winter"],
      "Candid, an action in progress — nobody poses and nobody looks at the camera. The place, the animals and everything else stay exactly the same.",
    ];
  if (opts.people === "photo")
    return [
      "Keep every person already in the photo exactly as they are: same faces, hair, body, clothes, pose and position. Do not remove anyone and do not add anyone new.",
      "Every person in the picture is Korean (East Asian) — never Western or other-looking people.",
    ];
  if (opts.people === "family")
    return [
      ...(opts.otherPeople && opts.hasPeople ? [OTHER_PEOPLE_GONE, "Remove all of them and put our family in their place, doing the same thing in the same spot."] : []),
      opts.hasFamilyPhoto
        ? opts.faceHidden
          ? `Add the Korean (East Asian) people from the second attached photo${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it. Keep each person's hair, hair ties, body shape and clothes style exactly like in the second photo so they are clearly the same people.`
          : `Add the Korean (East Asian) people from the second attached photo${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it. Keep each person's face, hair, glasses, hair ties and body exactly like in the second photo; do not change who they are.`
        : `Add Korean (East Asian) travelers${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} naturally into this place, enjoying it.`,
      // 메이 12/14 「인물 나올 때 꼭 한국인」
      "Every person in the picture is Korean (East Asian) — never Western or other-looking people.",
      // 메이 12/22 「왜 4명이 꼭 다 나와야해?」→「1~2명일 수도, 필요에 따라 가족이 다 들어갈 수도」: 장면이 필요한 사람만
      "Only the people this scene needs appear: one or two of them when the moment is theirs (the mother and the daughter, the father and the son, the two children), the whole family when the scene is about all of them together (walking together, a meal, a family moment). Do not put everyone from the second photo into a picture just because they are in that photo.",
      // 메이 12/22 「아빠는 왜 겨울에도 한여름 반팔이야」
      ...(isSwimLabel(opts.label) ? [] : [SEASON_CLOTHES[opts.season ?? "winter"]]),
      // 메이 12/15 학생 「수영장이니까 긴팔 래시가드」: 가족 사진의 니트 그대로 수영장에 앉혀져 나왔다
      ...(isSwimLabel(opts.label)
        ? ["This is a swimming/bathing place: everyone wears swimwear — fitted long-sleeve rash guards with swim shorts or leggings (children too), wet hair if in the water. Change only their clothes; faces and hair stay the same. No knitwear, sweaters or everyday clothes."]
        : []),
      // 메이 12/21 「우리 클로드코드와 같게」: 포즈·카메라 보고 웃기 금지 — 무언가를 하는 중인 자연스러운 장면 (12/10 「카메라 보고 웃어도 됨」 대체)
      doing,
      "Like an ordinary phone photo the mother took of her family: candid, an action in progress (eating, playing, walking, fishing, relaxing) — nobody poses and nobody looks at the camera. Real body proportions, the place stays exactly the same around them.",
      // 메이 12/21 「계속 뒷모습으로 나오지 않게 — 부자연스럽고 AI 같아」
      // 메이 12/25 「뒷모습만 쓸 때」: 얼굴 없는 채널은 반대로 — 얼굴이 보이면 안 된다
      opts.faceHidden
        ? "Their faces must NOT be visible. Show only ONE person (two at most), seen from behind as they do something natural that faces away from the camera: walking into the room toward the window, standing at the window looking out at the view, stepping into the bath, sitting at the window seat. They always face something real in this photo (a window, the view, the doorway, the water) — never a blank wall, never everyone sitting with their backs to the camera on the beds. Hair, back and clothes are visible; no face, no profile with eyes and nose, nobody turns toward the camera."
        : "Show their faces naturally from the front or side (three-quarter view) as they do it — never everyone turned away with their backs to the camera.",
      indoor,
    ];
  return ["NO people, NO hands. Do not add any person, even far away."];
}

/** 메이 12/22 「문여는거 우리가 다 프롬프트 잡았었는데」: Claude Code 11/30 확정 — 닫힌 문 초근접, 문이 화면 거의 가득, 손잡이는 아래 가운데,
 *  보통 크기 손(문 폭의 1/4) 하나가 오른쪽 아래에서 올라와 손잡이를 쥠. 영상에서 문이 열리며 대본 속 장소가 보인다. */
export function doorPrompt(season: ConcreteSeason, opts: PeopleOptions = {}): string {
  const view = opts.action?.trim() || "the place right outside";
  // 메이 12/22 「미닫이를 어떻게 저렇게 잡고 있고 원근감도 무시」: 먼 구도에 손만 얹으면 팔이 2m로 뻗는다 → 새 카메라 위치를 먼저 정한다.
  // 기본은 레퍼런스 1번 컷처럼 「이미 열린 문틀 바로 안쪽에서 밖을 보는」 손 없는 1인칭. 블로그 사진도 같은 구도로 두지 않는다(메이 11/12 참고만).
  return [
    "Use this photo only as a reference for what this stay's real door and the view outside look like (door frame, glass, curtains, deck, water, buildings across). Do NOT keep its framing.",
    "Make a NEW vertical 9:16 first-person smartphone photo from a different camera position: standing just inside the doorway at eye level, the door already",
    opts.door === "sliding" ? "slid fully open to one side along its track" : "swung fully open",
    `, the door frame edges at the left and right sides of the picture, looking straight out at ${view}. The outside fills most of the frame and is sharp and close; the room floor shows only at the bottom edge.`,
    "Correct perspective: the door frame is large and close, the far shore small. NO hands, NO arms, NO people.",
    ...seasonLines(season, opts.label, "outdoor").slice(0, 1),
    season === "winter" ? "In winter any lake or pond outside is frozen white ice with a light snow cover." : "",
    "Natural, sharp detail like a real photo. Do not write any words, letters, captions or subtitles anywhere in the image. No text, no logos, no watermarks, no borders or blank bands.",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(" , ", ", ");
}

/** 쿠팡 광고 모델·후기 속 사람을 모두 지우고 장소·동물만 남기는 짧은 문장 (메이 12/27). */
export function removePeoplePrompt(season: ConcreteSeason, opts: PeopleOptions = {}): string {
  // 메이 12/27 「단순히 계절감만 넣으려고 이미지를 변경하는 게 아니잖아 — 대본대로 변경할 수 있어서 하는 건데」:
  // 원본 구도에 묶지 않고, 이 사진은 장소·동물이 실제로 어떻게 생겼는지만 참고해 대본 장면을 새 세로 사진으로 그린다
  const scene = opts.action?.trim();
  return [
    `Make a NEW vertical 9:16 photo for a travel reel${scene ? ` showing: ${scene}` : " showing the animal or attraction in this place"}.`,
    "Use the attached photo only as a reference for what this place and its animals really look like (the same enclosure, rocks, walls, glass, fences, lights and plants, the same kind of animal with the same colours), not for its framing. Indoors stays indoors; do not invent a different place, landscape or background.",
    "NO people at all: no faces, no hands, no arms, no clothes or bags — the people in the reference photo are someone else's and must not appear.",
    // 메이 12/27 「잘린 거 그대로 생성하는 게 아니라 동물이 다 나오게」
    "Frame it so the animal is large and clear with its whole body (head, legs, tail) inside the picture — never cut off at the edge. A natural eye-level phone photo.",
    // 메이 12/27 「8번은 왜 그러냐 몸이 붙어 있어」 · 2번 나무에 없던 새가 생김
    "If there are several animals, each one is a separate, complete animal with a little space between them — their bodies never merge, overlap into one or share legs. Draw only the animals that are really in the reference photo; never add an animal that is not there (a place with no animal stays without one).",
    ...seasonLines(season, opts.label, opts.place).slice(0, 1),
    "Natural, sharp detail like a real photo. Do not write any words, letters, captions or subtitles anywhere in the image. No text, no logos, no watermarks, no borders or blank bands.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** 쿠팡 광고 모델·후기 속 남을 다른 사람(또는 우리 가족)으로 바꿔 그리는 짧은 문장 (메이 12/26, 시험에서 한 번에 바뀐 형식). */
export function swapPeoplePrompt(season: ConcreteSeason, opts: PeopleOptions = {}): string {
  const doing = opts.action?.trim() ? ` What they are doing: ${opts.action.trim()}` : " They do the same thing in the same spot as the people in the photo.";
  const who =
    opts.people === "family"
      ? opts.hasFamilyPhoto
        ? `Replace every person in this photo with the Korean (East Asian) people from the second attached photo${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} — only the ones this moment needs (one or two of them, or the whole family for a family moment), with none of the original people's headbands, animal ears or hats. Keep each person's face, hair, glasses and hair ties exactly like in the second photo.`
        : `Replace every person in this photo with a Korean (East Asian) family${opts.familyMembers?.trim() ? ` (${opts.familyMembers.trim()})` : ""} — only the ones this moment needs, bare heads with no headbands, animal ears or hats.`
      : "Replace every person in this photo with completely different Korean (East Asian) travelers, with bare heads: NO headbands, NO animal ears, NO hats or hair accessories at all. Different faces, different hairstyles and different clothes, the same number of people or fewer.";
  const faces = opts.faceHidden
    ? "Their faces are NOT visible: seen from behind or over the shoulder, nobody turns toward the camera."
    : "Faces seen naturally from the front or side; nobody poses and nobody looks at the camera.";
  return [
    `${who}${doing}`,
    // 메이 12/26 웹 테스트: 얼굴·옷은 바뀌었는데 토끼·개구리 머리띠가 그대로 남아 광고 모델처럼 보였다
    "None of the original people's faces, hairstyles, clothes or accessories may remain: no headbands, animal-ear or character headbands, hats, caps, hair clips, glasses, bags, lanyards or name tags from the original photo. The new people wear their own plain everyday things.",
    faces,
    isSwimLabel(opts.label) ? "This is a swimming/bathing place: everyone wears swimwear (long-sleeve rash guards)." : SEASON_CLOTHES[season],
    opts.place === "outdoor" ? `Season outside: ${SEASON_LOOKS[season]}.` : "",
    "Keep the place, the animals, the objects and the lighting exactly the same, from the same camera angle. If this is indoors, keep it indoors exactly as it is (nothing outside changes either).",
    "Vertical 9:16 real photo. No text, no logos, no watermarks.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildSeasonPrompt(season: ConcreteSeason, sceneLine = "", opts: PeopleOptions = {}): string {
  if (opts.door) return doorPrompt(season, opts);
  // The Korean reel line is no longer sent: the model drew it into the picture as a caption (메이 12/12).
  void sceneLine;
  // 메이 12/14 「클로드에서 할 때는 김이 잘 생성되는데 왜 여긴 안 돼」: a separate steam sentence lost to the long
  // 「nothing invented」 lines → steam is part of the season line itself and the one allowed addition.
  const steamy = season === "winter" && isHotWaterLabel(opts.label);
  // 메이 12/26 주렁주렁: 긴 계절 문장(「사진 그대로·아무것도 빼지 말기」) 속에서는 광고 모델 얼굴이 두 번 다 그대로 나왔다.
  // 짧은 전용 문장으로는 한 번에 다른 사람으로 바뀌었다 → 남의 사진 속 사람은 이 문장으로만 그린다.
  if (opts.otherPeople && opts.hasPeople && opts.people && opts.people !== "none") return swapPeoplePrompt(season, opts);
  // 메이 12/27 「레퍼런스에 사람 나온 장면만 가족으로 하고 나머진 사람 빼줘」: 남의 사진에서 사람을 지울 때도 짧은 전용 문장
  // (긴 계절 문장의 「아무것도 빼지 말기」와 부딪치지 않게)
  if (opts.otherPeople && opts.hasPeople && opts.people === "none") return removePeoplePrompt(season, opts);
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

/** Photos where the mother's hand naturally holds or uses something (food, drink, fishing, grill) — 우리 규칙 「손은 들거나 쓸 때만」. */
export function isHoldLabel(label = ""): boolean {
  return /음식|조식|식사|요리|바베큐|바비큐|그릴|고기|라면|커피|컵|맥주|와인|낚시|마시멜로|빙수|과일|디저트|케이크|간식|밥상|한상|등불/.test(label);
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

/** 메이 12/26: 쿠팡에서 가져온 사진(대표·상세 설명·후기) — 그 안의 사람은 남이라 새 이미지에서 다른 사람으로 바꾼다.
 *  수강생이 직접 올린 사진(표시 없음)은 사진 속 사람 그대로. */
export function isOtherPeoplePhoto(asset: { fromSeller?: boolean; fromReview?: boolean; label?: string }): boolean {
  return Boolean(asset.fromSeller || asset.fromReview || asset.label === "상세 사진");
}

/** 메이 12/26 「안내만 해 — 초상권 문제가 있을 수 있으니 이미지를 새로 생성하라고」: 쿠팡 사진 속 남이 그대로 영상에 나가지 않게. */
export const OTHER_PEOPLE_VIDEO_BLOCK =
  "사진 속에 다른 사람(광고 모델·후기 속 손님)이 있어서 초상권 문제가 생길 수 있어요. 이 사진은 먼저 이미지를 새로 만든 뒤 영상을 만들어 주세요.";

/** 메이 12/27: 쿠팡 후기 사진은 손님이 찍은 사진이라 구도 참고용으로만 — 그대로 영상에 넣지 않고 새 이미지로 다시 만든 것만 쓴다. */
export const REVIEW_REF_NOTE = "후기 사진(손님이 찍은 사진)이라 구도 참고용으로만 사용해요. 이 사진으로 '새 이미지'를 만들어야 영상에 들어가요.";

/** 아직 새 이미지로 안 바꾼 후기 사진 = 참고용 (영상·완성본에 그대로 못 들어감) */
export function isReviewRefOnly(asset: { fromReview?: boolean; preSeasonFile?: string }): boolean {
  return Boolean(asset.fromReview && !asset.preSeasonFile);
}

/** 쿠팡 사진에 사람이 있는데 아직 새 이미지로 바꾸지 않았다 → AI 영상 전에 이미지를 먼저 만들어야 한다. 후기 사진은 사람이 없어도. */
export function needsNewImageFirst(asset: { fromSeller?: boolean; fromReview?: boolean; label?: string; hasPeople?: boolean; preSeasonFile?: string }): boolean {
  return isReviewRefOnly(asset) || (isOtherPeoplePhoto(asset) && assetShowsPeople(asset) && !asset.preSeasonFile);
}

/** The photo already shows people (AI saw them, or its name says so). */
export function assetShowsPeople(asset: { label?: string; hasPeople?: boolean }): boolean {
  return Boolean(asset.hasPeople || /사람|인물|가족|커플|아이|부모|친구|모델/.test(asset.label ?? ""));
}

/** The clip's people line for a photo: 등장인물 → the family photo (or keep), photo people → keep, else nobody. */
export function assetVideoPeople(asset: { people?: PeopleMode; label?: string; hasPeople?: boolean; preSeasonFile?: string; sceneHand?: boolean }, hasFamilyPhoto = false): "none" | "same" | "family" {
  const mode = assetPeople(asset);
  // 메이 12/21: 가족을 이미 그려 넣은 사진(새 이미지)은 영상에서 그 가족 그대로 — 새 사람을 또 걸어 들어오게 하지 않는다.
  if (mode === "family") return asset.preSeasonFile ? "same" : hasFamilyPhoto ? "family" : "same";
  // 손이 나오는 폰 촬영(음식·낚시 등): 영상에서도 그 손을 지우지 않는다.
  if (mode === "pov" && (asset.sceneHand ?? isHoldLabel(asset.label))) return "same";
  return mode === "photo" || (mode === "pov" && assetShowsPeople(asset)) ? "same" : "none";
}
