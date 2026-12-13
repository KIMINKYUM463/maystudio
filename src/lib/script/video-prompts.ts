/**
 * Image-to-video prompts for AI video tools (Kling, Hailuo, Veo, Runway…): one 9:16 clip per photo.
 * Wording follows the kit: describe only small motion already implied by the photo, and pin
 * everything else down so the tool doesn't invent cuts, objects or new faces.
 */
/**
 * Shape lock (2026-11-19, user: "사물·건물 형태는 보존"). Big camera moves are what make rooms and buildings
 * bend, so the camera stays almost still and only soft natural elements are allowed to move.
 */
const KEEP_SCENE = [
  "Single continuous shot from the very first frame, no cuts, no scene change.",
  "Preserve the exact shape, size, position and perspective of every building, wall, roof, window, door, furniture, bed, bathtub and object.",
  "Rigid structures never bend, warp, melt, stretch, wobble or morph; straight lines stay perfectly straight; nothing appears or disappears.",
  "Only the soft natural elements named above move, subtly and slowly. Photorealistic, same lighting and colours as the photo.",
].join(" ");
// 메이 12/13 「리플리케이트에서 자동차가 왜 지나가?」: wan/seedance take no negative prompt, so vehicles are ruled out here too.
const NO_PEOPLE = "No people appear. No cars, trucks or other vehicles appear or drive through; roads, driveways and yards stay empty.";
/**
 * 영상 속 사람 (메이 12/13 「영상에 사람들 나오게 하려면?」): none = empty place (default), same = keep the people already in the
 * photo, family / couple = new Korean people walk into the scene naturally.
 */
export type VideoPeople = "none" | "same" | "family" | "couple";
export const VIDEO_PEOPLE_OPTIONS: Array<{ id: VideoPeople; label: string }> = [
  { id: "none", label: "사람 없음 (장소만)" },
  { id: "same", label: "사진 속 사람 그대로" },
  { id: "family", label: "가족이 나오게" },
  { id: "couple", label: "커플이 나오게" },
];
const NEW_PEOPLE: Record<"family" | "couple", string> = {
  family:
    "A young Korean (East Asian) family — a mother, a father and one small child — calmly walks into the scene and enjoys the place, natural and unposed, not looking at the camera, small in the frame; they stay the same people the whole clip. No other people and no vehicles appear.",
  couple:
    "A young Korean (East Asian) couple calmly walks into the scene and enjoys the place together, natural and unposed, not looking at the camera, small in the frame; they stay the same two people the whole clip. No other people and no vehicles appear.",
};
function peopleLine(people: boolean | VideoPeople): string {
  const mode: VideoPeople = people === true ? "same" : people === false ? "none" : people;
  if (mode === "family" || mode === "couple") return NEW_PEOPLE[mode];
  return mode === "same" ? SAME_PEOPLE : NO_PEOPLE;
}
const SAME_PEOPLE =
  "Same people throughout the clip, do not change face, hair, age or clothing; no new people appear; everyone stays the same Korean (East Asian) person as in the image, never a foreigner.";

export const PROMPT_TYPES = [
  {
    id: "hotspring",
    label: "온천·노천탕",
    pattern: /온천|노천|탕|스파|자쿠지|히노끼|욕조/,
    motion: "Locked-off tripod shot, camera does not move; soft steam rises slowly from the hot water and the water surface ripples gently.",
  },
  {
    id: "pool",
    label: "수영장",
    pattern: /수영장|풀|pool|워터파크/i,
    motion: "Locked-off tripod shot, camera does not move; the pool water ripples gently and sunlight sparkles softly on the surface.",
  },
  {
    id: "night",
    label: "야경",
    pattern: /야경|밤|night|조명|루프탑/i,
    motion: "Locked-off tripod shot, camera does not move; the lights twinkle softly and a few clouds drift slowly across the night sky.",
  },
  {
    id: "fire",
    label: "숯불·바비큐",
    pattern: /바비큐|바베큐|bbq|그릴|숯불|화로|불멍|캠프파이어|벽난로/i,
    motion: "Static close shot; the charcoal glows and pulses red, small flames flicker and light smoke rises.",
  },
  {
    id: "kiln",
    label: "참숯가마·찜질",
    pattern: /참숯|가마|찜질|사우나/,
    motion: "Static close shot; the charcoal pile glows and pulses red, small flames flicker across the top.",
  },
  {
    id: "food",
    label: "음식·조식",
    pattern: /조식|음식|식사|레스토랑|요리|디저트|food|breakfast/i,
    motion: "Static close shot; light steam rises from the hot food, the sauce glistens and the cold drink bubbles softly.",
  },
  {
    id: "interior",
    label: "실내·객실",
    pattern: /객실|침실|방|실내|거실|욕실|room|bed|침대|온돌|다다미/i,
    motion: "Almost static camera with an extremely slow, barely noticeable push-in; the sheer curtain sways very gently and daylight shifts softly on the floor.",
  },
  {
    id: "view",
    label: "전경·외관",
    pattern: /전경|외관|건물|입구|마당|정원|한옥|exterior/i,
    motion: "Almost static camera with an extremely slow, barely noticeable push-in; leaves on the trees sway gently in the breeze and clouds drift slowly.",
  },
  {
    id: "nature",
    label: "자연 풍경",
    pattern: /풍경|바다|오션|뷰|산|숲|설경|계곡|노을|해변|view/i,
    motion: "Almost static camera with an extremely slow, barely noticeable push-in; the trees sway gently in the breeze and the clouds drift slowly across the sky.",
  },
  {
    id: "still",
    label: "거의 정지 (기타)",
    pattern: /$^/,
    motion: "Locked-off tripod shot, camera does not move; only the light and shadows shift very slightly, like a living photograph.",
  },
] as const;

export type PromptTypeId = (typeof PROMPT_TYPES)[number]["id"];

const PEOPLE_PATTERN = /사람|인물|가족|커플|아이|부모|친구|모델/;

/** Vague listing names ("CAVERN") fall back to the AI photo group, then to the safest near-still motion. */
const GROUP_TYPE: Record<string, PromptTypeId> = { water: "hotspring", room: "interior" };

export function detectPromptType(label: string, group?: string): PromptTypeId {
  return PROMPT_TYPES.find((t) => t.pattern.test(label))?.id ?? (group ? GROUP_TYPE[group] : undefined) ?? "still";
}

/** For models that take one (Kling): what must never happen. */
export const NEGATIVE_PROMPT =
  "morphing, warping, melting, bending walls, distorted buildings, distorted furniture, wobbling lines, new objects, extra people, face change, text, watermark, blur, flicker";

export function labelHasPeople(label: string): boolean {
  return PEOPLE_PATTERN.test(label);
}

export function buildVideoPrompt(type: PromptTypeId, withPeople: boolean | VideoPeople): string {
  const motion = PROMPT_TYPES.find((t) => t.id === type)?.motion ?? PROMPT_TYPES[0].motion;
  return [motion, peopleLine(withPeople), KEEP_SCENE].join(" ");
}

const PHOTO_GUARD =
  // 메이 12/10 「왜 이렇게 흔들려」: smooth gimbal-like camera, never a walking bob or handheld wobble.
  "One continuous shot from the very first frame, no cuts. Smooth, steady camera like a gimbal or dolly: no shaking, no bobbing, no wobble. Indoors no snow or rain falls inside; weather only outside the windows. Keep the photo exactly as it is: same layout, shapes and colours; straight lines stay straight; no added people, buildings, objects or text.";

/** The prompt sent to Flow / Replicate for a photo with an AI-written motion line (asset.videoPrompt) + 메이's guard line. */
export function finalVideoPrompt(motion: string, withPeople: boolean | VideoPeople = false): string {
  const newPeople = withPeople === "family" || withPeople === "couple";
  // 새 사람이 들어오는 컷은 「사람 추가 금지」 문장을 빼야 한다
  const guard = newPeople ? PHOTO_GUARD.replace("no added people, buildings, objects or text.", "no added buildings, objects or text.") : PHOTO_GUARD;
  return [motion.trim().replace(/\s+/g, " "), guard, peopleLine(withPeople)].join(" ");
}
