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
  "Apart from the slow camera move, only the soft natural elements named above move, subtly and slowly. Photorealistic, same lighting and colours as the photo.",
].join(" ");
// 메이 12/13 「리플리케이트에서 자동차가 왜 지나가?」: wan/seedance take no negative prompt, so vehicles are ruled out here too.
// 메이 12/14: naming vehicles made Seedance draw one (a truck outside the lobby window) → say what stays, not what may come.
const NO_PEOPLE = "No people appear. Roads, driveways, yards and the view outside the windows stay empty and quiet, exactly as in the photo.";
/**
 * 영상 속 사람 (메이 12/13 「영상에 사람들 나오게 하려면?」): none = empty place (default), same = keep the people already in the
 * photo, family / couple = new Korean people walk into the scene naturally.
 */
export type VideoPeople = "none" | "same" | "family" | "couple";
export const VIDEO_PEOPLE_OPTIONS: Array<{ id: VideoPeople; label: string }> = [
  { id: "none", label: "사람 없음 (장소만)" },
  { id: "same", label: "사진 속 사람 그대로" },
  { id: "family", label: "등장인물이 나오게" },
  { id: "couple", label: "커플이 나오게" },
];
const NEW_PEOPLE: Record<"family" | "couple", string> = {
  family:
    "A few young Korean (East Asian) travelers calmly walk into the scene and enjoys the place, natural and unposed, not looking at the camera, faces seen from the front or side (not only their backs), small in the frame; they stay the same people the whole clip. No other people and no vehicles appear.",
  couple:
    "A young Korean (East Asian) couple calmly walks into the scene and enjoys the place together, natural and unposed, not looking at the camera, faces seen from the front or side (not only their backs), small in the frame; they stay the same two people the whole clip. No other people and no vehicles appear.",
};
function peopleLine(people: boolean | VideoPeople, faceHidden = false): string {
  const mode: VideoPeople = people === true ? "same" : people === false ? "none" : people;
  // 설정 「얼굴 안 나오게 (뒷모습)」: 새로 들어오는 사람도 앞·옆 얼굴 대신 뒷모습으로
  if (mode === "family" || mode === "couple")
    return faceHidden ? `${NEW_PEOPLE[mode].replace(", faces seen from the front or side (not only their backs)", "")} ${FACE_HIDDEN}` : NEW_PEOPLE[mode];
  if (mode === "same") return faceHidden ? `${SAME_PEOPLE} ${FACE_HIDDEN}` : SAME_PEOPLE;
  return NO_PEOPLE;
}
const SAME_PEOPLE =
  "Same people throughout the clip, do not change face, hair, age or clothing; no new people appear; everyone stays the same Korean (East Asian) person as in the image, never a foreigner." +
  // 메이 12/15 학생: 옷·자리를 영상 프롬프트로 바꾸려 하자 평상복으로 물에 뛰어들고 엄마가 사라졌다
  // 메이 12/15 「첫 화면 사람이 끝까지 그 자리에 있으면 어떡해」: 움직임은 자유롭게, 사라지거나 옷이 바뀌는 것만 막는다
  " People may move naturally as described (walk, swim, play), but nobody vanishes or turns into someone else, and everyone keeps the clothes they wear in the first frame." +
  // 메이 12/25 「뒷모습 나오는 거였는데 왜 돌아봐?」: 뒷모습 사진 속 아이가 영상 중간에 카메라 쪽으로 돌아앉았다
  " Everyone keeps facing the same way as in the first frame: a person seen from behind stays seen from behind and never turns around toward the camera." +
  // 메이 12/26 재시험: 뒷모습 아이가 욕조에서 일어나 내려오며 옆모습이 됐다 → 뒷모습인 사람은 자세·자리 그대로, 작은 동작만
  " A person seen from behind keeps the same pose and spot the whole clip (sitting stays sitting, standing stays standing) with only small natural movements such as a slight head tilt or a hand in the water.";
const FACE_HIDDEN =
  "Faces are never shown: every person is seen only from behind, over the shoulder or far away, and nobody turns toward the camera the whole clip.";

export const PROMPT_TYPES = [
  {
    id: "hotspring",
    label: "온천·노천탕",
    pattern: /온천|노천|탕|스파|자쿠지|히노끼|욕조/,
    motion: "The camera moves forward toward the hot water for the whole clip, a clearly visible distance, getting close over the water surface. The steam already over the water keeps rising and drifting the whole clip and never fades away; the water ripples. Curtains and blinds stay completely still, no wind.",
  },
  {
    id: "pool",
    label: "수영장",
    pattern: /수영장|풀|pool|워터파크/i,
    motion: "The camera pushes in slowly over the pool; only the water surface ripples gently. The light stays exactly as in the photo. Curtains and blinds stay completely still, no wind.",
  },
  {
    id: "night",
    label: "야경",
    pattern: /야경|밤|night|조명|루프탑/i,
    motion: "The camera glides sideways steadily for the whole clip, a clearly visible distance along the building. Not a flat zoom: near and far things shift against each other (parallax). Every light stays steady at the same brightness, no flicker or blinking.",
  },
  {
    id: "fire",
    label: "숯불·바비큐",
    pattern: /바비큐|바베큐|bbq|그릴|숯불|화로|불멍|캠프파이어|벽난로/i,
    motion: "The camera pushes in slowly toward the fire; the charcoal glows and pulses red, small flames flicker and light smoke rises.",
  },
  {
    id: "kiln",
    label: "참숯가마·찜질",
    pattern: /참숯|가마|찜질|사우나/,
    motion: "The camera glides slowly sideways; the charcoal pile glows and pulses red, small flames flicker across the top.",
  },
  {
    id: "food",
    label: "음식·조식",
    pattern: /조식|음식|식사|레스토랑|요리|디저트|food|breakfast/i,
    motion: "The camera moves gently forward toward the table for the whole clip, a short but visible distance, getting closer to what is on it, never pulling back. Not a flat zoom: near and far things shift against each other (parallax). Everything on the table stays exactly as in the photo: no new dishes, bowls, cups or food, no steam or smoke. Curtains and blinds stay completely still, no wind.",
  },
  {
    id: "interior",
    label: "실내·객실",
    pattern: /객실|침실|방|실내|거실|욕실|room|bed|침대|온돌|다다미/i,
    motion: "The camera glides slowly sideways through the room; curtains completely still, no wind.",
  },
  {
    id: "view",
    label: "전경·외관",
    pattern: /전경|외관|건물|입구|마당|정원|한옥|exterior/i,
    motion: "The camera glides sideways steadily for the whole clip, a clearly visible distance along the front of the place. Not a flat zoom: near and far things shift against each other (parallax). Trees and plants stay still, no leaves or petals fall or float. Snow or rain already falling may keep falling.",
  },
  {
    id: "nature",
    label: "자연 풍경",
    pattern: /풍경|바다|오션|뷰|산|숲|설경|계곡|노을|해변|view/i,
    motion: "The camera rises slowly over the scenery; trees stay still, no leaves or petals fall or float. Water and waves move naturally; snow or rain already falling may keep falling.",
  },
  {
    id: "still",
    label: "앞으로 다가가기 (기타)",
    pattern: /$^/,
    motion: "The camera moves forward gently and continuously for the whole clip, a short but visible distance at an unhurried walking pace, never rushing. Not a flat zoom: near and far things shift against each other (parallax).",
  },
] as const;

export type PromptTypeId = (typeof PROMPT_TYPES)[number]["id"];

/**
 * 메이 12/25 (윙스 비교 뒤) 「AI 영상에도 그런 움직임이 필요해」: 사진마다 카메라 움직임을 한국어로 고르는 칸.
 * 기본 「AI가 고르기」 = AI가 쓴 움직임 문장 그대로. 고르면 움직임 문장만 바뀌고, 사진 종류의 효과·막는 말(김·조명·커튼·낙엽)은 그대로 붙는다.
 * orbit·truck·static 같은 낱말은 쓰지 않는다 (cleanMotionLine이 바꾸고, Seedance가 트럭을 그리거나 건물을 휘었다).
 */
export const VIDEO_MOVES = [
  { id: "auto", label: "AI가 고르기", line: "" },
  { id: "forward", label: "앞으로 다가가기", line: "The camera moves forward gently and continuously for the whole clip, a short but clearly visible distance, never rushing. Not a flat zoom: near and far things shift against each other (parallax)." },
  { id: "back", label: "뒤로 멀어지기", line: "The camera moves slowly backward for the whole clip, a clearly visible distance, showing more of the place around it. Not a flat zoom: near and far things shift against each other (parallax)." },
  { id: "side", label: "옆으로 흐르기", line: "The camera glides sideways steadily for the whole clip, a clearly visible distance. Not a flat zoom: near and far things shift against each other (parallax)." },
  { id: "rise", label: "위로 떠오르기", line: "The camera rises slowly upward for the whole clip, a clearly visible distance, showing the place from a little higher." },
  { id: "down", label: "위에서 아래로 훑기", line: "The camera tilts slowly downward for the whole clip, from the top of the scene toward the bottom." },
  { id: "hold", label: "고정 (김·물·불만 움직임)", line: "The camera holds its position for the whole clip; only what moves by itself (steam, water, flames) moves." },
] as const;

export type VideoMoveId = (typeof VIDEO_MOVES)[number]["id"];

/** What each photo kind adds besides the camera move (steam, steady lamps, still curtains, no falling leaves). */
const TYPE_EFFECTS: Record<string, string> = {
  hotspring: "The steam already over the water keeps rising and drifting the whole clip and never fades away; the water ripples. Curtains and blinds stay completely still, no wind.",
  pool: "Only the water surface ripples gently. The light stays exactly as in the photo. Curtains and blinds stay completely still, no wind.",
  night: "Every light stays steady at the same brightness, no flicker or blinking.",
  fire: "The charcoal glows and pulses red, small flames flicker and light smoke rises.",
  kiln: "The charcoal pile glows and pulses red, small flames flicker across the top.",
  food: "Everything on the table stays exactly as in the photo: no new dishes, bowls, cups or food, no steam or smoke. Curtains and blinds stay completely still, no wind.",
  interior: "Curtains completely still, no wind.",
  view: "Trees and plants stay still, no leaves or petals fall or float. Snow or rain already falling may keep falling.",
  nature: "Trees stay still, no leaves or petals fall or float. Water and waves move naturally; snow or rain already falling may keep falling.",
};

/** The motion line for a hand-picked move, or null when the AI's own line should be used. */
export function pickedMoveLine(move: string | undefined, type: PromptTypeId): string | null {
  const line = VIDEO_MOVES.find((m) => m.id === move)?.line;
  return line ? [line, TYPE_EFFECTS[type] ?? ""].filter(Boolean).join(" ") : null;
}

const PEOPLE_PATTERN = /사람|인물|가족|커플|아이|부모|친구|모델/;

/** Vague listing names ("CAVERN") fall back to the AI photo group, then to the safest near-still motion. */
const GROUP_TYPE: Record<string, PromptTypeId> = { water: "hotspring", room: "interior" };

/**
 * 「객실: …」 사진의 이름은 그 사진이 아니라 방 상품명이다 (메이 12/16: 「(바다5초)노천탕 독채 감성 커플카라반6호」 침실 사진에
 * 「노천탕」 때문에 온천 동작이 붙어 침대 앞에 김 나는 욕조가 생겼다) → 이름의 낱말은 보지 않고 AI가 본 사진 종류만 쓴다.
 */
const photoWords = (label = "") => (/^객실\s*:/.test(label.trim()) ? "" : label);

export function detectPromptType(label: string, group?: string): PromptTypeId {
  const words = photoWords(label);
  return (words ? PROMPT_TYPES.find((t) => t.pattern.test(words))?.id : undefined) ?? (group ? GROUP_TYPE[group] : undefined) ?? "still";
}

/** For models that take one (Kling): what must never happen. */
export const NEGATIVE_PROMPT =
  "morphing, warping, melting, bending walls, distorted buildings, distorted furniture, wobbling lines, new objects, extra people, face change, text, watermark, blur, flicker";

export function labelHasPeople(label: string): boolean {
  return PEOPLE_PATTERN.test(label);
}

export function buildVideoPrompt(type: PromptTypeId, withPeople: boolean | VideoPeople, faceHidden = false): string {
  const motion = PROMPT_TYPES.find((t) => t.id === type)?.motion ?? PROMPT_TYPES[0].motion;
  return [motion, peopleLine(withPeople, faceHidden), KEEP_SCENE].join(" ");
}

const PHOTO_GUARD =
  // 메이 12/10 「왜 이렇게 흔들려」: smooth gimbal-like camera, never a walking bob or handheld wobble.
  "One continuous shot from the very first frame, no cuts. Smooth, steady camera like a gimbal or dolly: no shaking, no bobbing, no wobble. Indoors no snow or rain falls inside; weather only outside the windows. Light, sky and time of day stay exactly as in the photo (a night photo stays night with a dark sky). Windows, blinds and curtains stay exactly as in the photo: no blinds or curtains appear or disappear. The view through the windows is a real 3D place that shifts naturally with the camera (parallax, depth), not a flat picture; nothing new appears there. Keep the photo exactly as it is: same layout, shapes and colours; straight lines stay straight; no added people, buildings, objects or text.";

/** The prompt sent to Flow / Replicate for a photo with an AI-written motion line (asset.videoPrompt) + 메이's guard line. */
/**
 * Older saved lines say "truck sideways" (a camera move) — Seedance drew a real truck (메이 12/14). Also drop the fixed
 * "4 seconds": clips are now 2–3s.
 */
export function cleanMotionLine(motion: string): string {
  return motion
    .replace(/\b(slow\s+)?truck(?:s|ing)?(\s+(?:sideways|left|right))?\b/gi, (_m, slow) => `${slow ? "slow " : ""}glide sideways`)
    .replace(/for the whole \d+ seconds/gi, "for the whole clip")
    // 메이 12/14 「12번 영상은 일그러지듯」: an orbit around a wide scene bends buildings → a sideways glide instead
    .replace(/\b(?:performs\s+)?(?:a\s+)?(slow\s+)?orbit(?:s|ing)?\b/gi, (_m, slow) => `${slow ? "slow " : ""}glide sideways`)
    // 메이 12/14 「카메라는 고정하지 말고 다 무빙을 줘」: old saved lines that lock the camera get a slow glide instead
    .replace(/\b(?:locked-off(?: tripod)?(?: shot)?|static(?: close)? shot|camera does not move|camera stays still)\s*[,;.]?\s*(?:camera does not move\s*[,;.]?\s*)?/gi, "The camera glides slowly sideways; ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Per-photo hints from its label (메이 12/14): hot water steams, a night photo keeps its dark sky (a night 노천탕 clip
 * brightened into day).
 */
export function labelHints(label = ""): string {
  label = photoWords(label);
  return [
    /온천|노천|탕|스파|자쿠지|히노끼|욕조|사우나/i.test(label) ? "Soft white steam rises gently from the hot water." : "",
    /야경|밤|night|나이트/i.test(label) ? "It is night: the sky stays dark exactly as in the photo, the lamps stay on." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function finalVideoPrompt(motion: string, withPeople: boolean | VideoPeople = false, faceHidden = false): string {
  const newPeople = withPeople === "family" || withPeople === "couple";
  // 새 사람이 들어오는 컷은 「사람 추가 금지」 문장을 빼야 한다
  const guard = newPeople ? PHOTO_GUARD.replace("no added people, buildings, objects or text.", "no added buildings, objects or text.") : PHOTO_GUARD;
  return [cleanMotionLine(motion), guard, peopleLine(withPeople, faceHidden)].join(" ");
}
