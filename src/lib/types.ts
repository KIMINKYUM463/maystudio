import { z } from "zod";
import { FONT_CHOICE_IDS } from "../remotion/font-choices";
import { DEFAULT_REPLICATE_MODEL } from "./replicate-models";
import { shopInfoCardSchema, shopSchema } from "./shop/types";

/** "review": first-person story reel benchmarked on top travel reels (spoken subtitles, hard cuts, cover + carousel). */
export const TEMPLATE_IDS = ["review", "emotional", "deal", "luxury"] as const;
/** Cover (thumbnail) designs; "auto" follows the video template. */
/** "may" = 메이 강사님 썸네일 (two lines, picked colour then white, black outline + glow). */
export const COVER_TEMPLATES = ["auto", "bold", "magazine", "card", "price", "frame", "split", "may"] as const;
export const CAMERA_MOVES = [
  "push-in",
  "pull-out",
  "pan-left",
  "pan-right",
  "tilt-up",
  "tilt-down",
  "drift",
] as const;
/** Kit structure: hook → 소구점(feature) → 로망(romance) → 덤·여운(outro) → cta. "info" is legacy. */
export const SCENE_KINDS = ["hook", "feature", "romance", "outro", "info", "cta"] as const;
export const HOOK_ANGLES = [
  "condition",
  "contrast",
  "curiosity",
  "empathy",
  "numbers",
  "twist",
  "story",
  "tip",
  "price",
  // Market shopping-shorts structures added from the 2026-11 benchmark (see docs/research).
  "overseas",
  "urgency",
  "secret",
  "sensory",
  "target",
  "reverse",
] as const;
/** Hook angles from earlier versions, mapped to their closest current type. */
const LEGACY_HOOK_ANGLES: Record<string, (typeof HOOK_ANGLES)[number]> = {
  scarcity: "tip",
  emotion: "empathy",
  question: "curiosity",
  comparison: "contrast",
};
export const hookAngleSchema = z.preprocess(
  (value) => (typeof value === "string" ? (LEGACY_HOOK_ANGLES[value] ?? value) : value),
  z.enum(HOOK_ANGLES),
);
export const CATEGORIES = ["stay", "tour", "ticket", "package"] as const;
export const PLATFORMS = [
  "coupang",
  "myrealtrip",
  "agoda",
  "tripcom",
  "yeogi",
  "klook",
  "booking",
  "other",
] as const;
export const CAPTION_POSITIONS = ["top", "center", "bottom"] as const;
/** Season painted onto photos before they become AI clips; "auto" follows today's month. */
export const SEASONS = ["auto", "spring", "summer", "autumn", "winter"] as const;
export type Season = (typeof SEASONS)[number];
/**
 * Spoken-subtitle looks: "serif" = serif spoken subtitles, "bold" = bold centred subtitles,
 * "may" = 메이 강사님 스타일 (KonKon 96px at y 561, thick black outline, faint [광고]).
 */
export const SUBTITLE_STYLES = ["may", "serif", "bold", "round"] as const; // 메이 스타일 맨 앞 (메이 12/28)
/** Fonts the 메이 cover can use (ids of FONT_CHOICES). */
// 메이 12/28 「글자체는 캐러셀처럼 리스트에서」: 썸네일도 자막과 같은 글꼴 목록 전부
export const COVER_FONTS = FONT_CHOICE_IDS;
export type CoverFont = (typeof FONT_CHOICE_IDS)[number];
export const TTS_PROVIDERS = ["none", "typecast", "gemini", "elevenlabs", "fishaudio", "openai"] as const;
export const LLM_PROVIDERS = ["none", "openai", "anthropic", "gemini"] as const;
export const PROJECT_STATUSES = ["draft", "scripted", "rendering", "done", "error"] as const;
export const OPENAI_VOICES = ["nova", "shimmer", "coral", "alloy", "echo", "onyx", "sage"] as const;
/** ElevenLabs premade multilingual voice ("Rachel"); users can paste any voice id. */
export const ELEVENLABS_DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";
/** ElevenLabs voices in the picker; any other voice id can still be pasted. */
export const ELEVENLABS_VOICES = [
  { id: ELEVENLABS_DEFAULT_VOICE, label: "Rachel · 기본 다국어 여성", name: "Rachel", tone: "기본 다국어 여성", gender: "female" },
  // Added for 메이 강사님's test (2026-11-22).
  { id: "NU1tHVnbwK9fMSQOPvwb", label: "메이 테스트 목소리", name: "메이 테스트", tone: "메이 강사님이 추가한 목소리", gender: "female" },
] as const;
/** Korean voices picked for travel reels (Typecast ssfm-v31); the first is the default. */
export const TYPECAST_VOICES = [
  { id: "tc_692799c46508f6b9468c54c7", label: "다은 · 밝은 쇼츠 톤", name: "다은", tone: "밝고 경쾌한 쇼츠 톤", gender: "female" },
  { id: "tc_68785db8ba9cd7503f27d921", label: "고운 · 부드러운 톤", name: "고운", tone: "부드럽고 다정한 톤", gender: "female" },
  { id: "tc_6a7446c19f2d7dfed990a900", label: "은경 · 차분한 톤", name: "은경", tone: "차분한 라디오 톤", gender: "female" },
  { id: "tc_69f2e455ea79fd197aa0476f", label: "서현 · 또렷한 톤", name: "서현", tone: "또렷한 아나운서 톤", gender: "female" },
  { id: "tc_691d49ccc47926d741f15913", label: "효은 · 설명하는 톤", name: "효은", tone: "친절하게 설명하는 톤", gender: "female" },
  { id: "tc_68537c9420b646f2176890ba", label: "서진 · 대화하는 톤", name: "서진", tone: "친구랑 대화하듯", gender: "female" },
  { id: "tc_68413e12459cfdf27b481183", label: "라연 · 감성 톤", name: "라연", tone: "감성 브이로그 톤", gender: "female" },
  { id: "tc_67c90ad544cf859417f2fc3a", label: "예진 · 생기 톤", name: "예진", tone: "생기 있는 20대 톤", gender: "female" },
  // 메이 12/28 「타입캐스트 문정·필재 샘플로」
  { id: "tc_68f9c6a72f0f04a417bb136f", label: "문정 · 설명·대화 톤", name: "문정", tone: "또박또박 설명·대화 톤", gender: "female" },
  { id: "tc_68257f68bc6e3c161ab5078d", label: "필재 · 중년 남성 톤", name: "필재", tone: "편안한 중년 남성 톤", gender: "male" },
] as const;
/** Fish Audio voices (same list as the live site, 2026-12-10); the first is the default. Any Fish Audio voice ID also works. */
export const FISHAUDIO_VOICES = [
  { id: "4e118bfbb83e401c84699c09b5f08257", name: "나긋나긋 쇼츠", tone: "20대 여성 · 밝고 친근", gender: "female" },
  // 메이 12/15 추가: Fish Audio 「활기찬 여행 큐레이터」 (공개 목소리, 한국어). 메이 「두번째로」.
  { id: "6e0d7f217bc24806a5024951843556b4", name: "활기찬 여행 큐레이터", tone: "여성 · 밝고 에너지 넘침", gender: "female" },
  { id: "4a81bbbb5cd44f22922bf934cb93b369", name: "밝은 광고", tone: "여성 · 밝고 경쾌", gender: "female" },
  { id: "773c8796d726413bb9273821fdc1a5f9", name: "차분한 내레이션", tone: "여성 · 부드럽고 차분", gender: "female" },
  { id: "8cf5ee4cb0224c109852a206f185a05f", name: "신나는 남성", tone: "남성 · 밝고 힘 있음", gender: "male" },
] as const;
/** Gemini prebuilt voices that read Korean naturally; the first is the default. */
/** All 30 Gemini TTS prebuilt voices (ai.google.dev speech-generation); first one is the default. */
export const GEMINI_VOICES = [
  { id: "Kore", label: "Kore · 또렷하고 단단한 여성", name: "코어", tone: "또렷하고 단단한 여성", gender: "female" },
  { id: "Aoede", label: "Aoede · 산뜻하고 가벼운 여성", name: "에이드", tone: "산뜻하고 가벼운 여성", gender: "female" },
  { id: "Leda", label: "Leda · 어리고 발랄한 여성", name: "레다", tone: "어리고 발랄한 여성", gender: "female" },
  { id: "Zephyr", label: "Zephyr · 밝고 시원한 여성", name: "제퍼", tone: "밝고 시원한 여성", gender: "female" },
  { id: "Callirrhoe", label: "Callirrhoe · 느긋하고 편안한 여성", name: "칼리로에", tone: "느긋하고 편안한 여성", gender: "female" },
  { id: "Autonoe", label: "Autonoe · 밝고 맑은 여성", name: "오토노에", tone: "밝고 맑은 여성", gender: "female" },
  { id: "Despina", label: "Despina · 부드럽고 매끄러운 여성", name: "데스피나", tone: "부드럽고 매끄러운 여성", gender: "female" },
  { id: "Erinome", label: "Erinome · 맑고 또렷한 여성", name: "에리노메", tone: "맑고 또렷한 여성", gender: "female" },
  { id: "Laomedeia", label: "Laomedeia · 경쾌하고 들뜬 여성", name: "라오메데이아", tone: "경쾌하고 들뜬 여성", gender: "female" },
  { id: "Achernar", label: "Achernar · 포근하고 부드러운 여성", name: "아케르나르", tone: "포근하고 부드러운 여성", gender: "female" },
  { id: "Gacrux", label: "Gacrux · 차분하고 성숙한 여성", name: "가크룩스", tone: "차분하고 성숙한 여성", gender: "female" },
  { id: "Pulcherrima", label: "Pulcherrima · 적극적이고 당당한 여성", name: "풀케리마", tone: "적극적이고 당당한 여성", gender: "female" },
  { id: "Vindemiatrix", label: "Vindemiatrix · 다정하고 온화한 여성", name: "빈데미아트릭스", tone: "다정하고 온화한 여성", gender: "female" },
  { id: "Sulafat", label: "Sulafat · 따뜻하고 포근한 여성", name: "술라파트", tone: "따뜻하고 포근한 여성", gender: "female" },
  { id: "Puck", label: "Puck · 경쾌한 남성", name: "퍽", tone: "경쾌한 남성", gender: "male" },
  { id: "Charon", label: "Charon · 차분하고 깊은 남성", name: "카론", tone: "차분하고 깊은 남성", gender: "male" },
  { id: "Fenrir", label: "Fenrir · 신나고 들뜬 남성", name: "펜리르", tone: "신나고 들뜬 남성", gender: "male" },
  { id: "Orus", label: "Orus · 단단하고 믿음직한 남성", name: "오루스", tone: "단단하고 믿음직한 남성", gender: "male" },
  { id: "Enceladus", label: "Enceladus · 숨결 섞인 낮은 남성", name: "엔켈라두스", tone: "숨결 섞인 낮은 남성", gender: "male" },
  { id: "Iapetus", label: "Iapetus · 맑고 깔끔한 남성", name: "이아페투스", tone: "맑고 깔끔한 남성", gender: "male" },
  { id: "Umbriel", label: "Umbriel · 느긋하고 편안한 남성", name: "움브리엘", tone: "느긋하고 편안한 남성", gender: "male" },
  { id: "Algieba", label: "Algieba · 부드럽고 매끄러운 남성", name: "알기에바", tone: "부드럽고 매끄러운 남성", gender: "male" },
  { id: "Algenib", label: "Algenib · 거칠고 허스키한 남성", name: "알제닙", tone: "거칠고 허스키한 남성", gender: "male" },
  { id: "Rasalgethi", label: "Rasalgethi · 설명 잘하는 남성", name: "라살게티", tone: "설명 잘하는 남성", gender: "male" },
  { id: "Alnilam", label: "Alnilam · 단단하고 힘 있는 남성", name: "알닐람", tone: "단단하고 힘 있는 남성", gender: "male" },
  { id: "Schedar", label: "Schedar · 고르고 안정적인 남성", name: "셰다르", tone: "고르고 안정적인 남성", gender: "male" },
  { id: "Achird", label: "Achird · 친근하고 다정한 남성", name: "아키르드", tone: "친근하고 다정한 남성", gender: "male" },
  { id: "Zubenelgenubi", label: "Zubenelgenubi · 편하고 캐주얼한 남성", name: "주벤엘게누비", tone: "편하고 캐주얼한 남성", gender: "male" },
  { id: "Sadachbia", label: "Sadachbia · 생기 있고 활발한 남성", name: "사다크비아", tone: "생기 있고 활발한 남성", gender: "male" },
  { id: "Sadaltager", label: "Sadaltager · 지적이고 신뢰감 있는 남성", name: "사달타게르", tone: "지적이고 신뢰감 있는 남성", gender: "male" },
] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];
export type CoverTemplate = (typeof COVER_TEMPLATES)[number];
/** Built-in music (public/audio, generated by scripts/make-audio.py); an uploaded bgmFile wins. */
/** wings1~6 (internal ids) = 메이 BGM 1~6 (the user's own tracks, 메이 BGM tracks). */
export const BGM_TRACKS = ["none", "calm", "bright", "lofi", "wings1", "wings2", "wings3", "wings4", "wings5", "wings6"] as const;
export type BgmTrack = (typeof BGM_TRACKS)[number];
/** Seconds per photo cut. The benchmark cuts every 1.1s, which many find too quick. */
export const CUT_PACES = { fast: 1.1, normal: 1.8, slow: 2.6 } as const;
export type CutPace = keyof typeof CUT_PACES;
export type CameraMove = (typeof CAMERA_MOVES)[number];
export type SceneKind = (typeof SCENE_KINDS)[number];
export type HookAngle = (typeof HOOK_ANGLES)[number];
export type Category = (typeof CATEGORIES)[number];
export type Platform = (typeof PLATFORMS)[number];
export type TtsProvider = (typeof TTS_PROVIDERS)[number];
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** One cut of a reference reel (scene table). Same shape as lib/data/stay-ref-shots.json. */
export const refShotSchema = z.object({
  t: z.string().max(20).default(""),
  scene: z.string().max(200).default(""),
  camera: z.string().max(60).default(""),
  light: z.string().max(60).default(""),
  caption: z.string().max(120).default(""),
  action: z.string().max(120).default(""),
});
/** A reference reel broken into cuts — the student's own upload (메이 12/14 「수강생이 직접 넣고 싶어해」). */
export const refReelSchema = z.object({
  name: z.string().max(80).default(""),
  timeOfDay: z.enum(["day", "dusk", "night", "mixed"]).default("mixed"),
  tone: z.string().max(200).default(""),
  hookShot: z.string().max(200).default(""),
  hookAction: z.string().max(200).default(""),
  heroFeature: z.string().max(120).default(""),
  shots: z.array(refShotSchema).max(60).default([]),
  /** Instagram code when the reel came from the map (ref-sheets/<code>.jpg). */
  code: z.string().max(20).optional(),
});

export const productSchema = z.object({
  name: z.string().max(80).default(""),
  category: z.enum(CATEGORIES).default("stay"),
  region: z.string().max(40).default(""),
  priceText: z.string().max(40).default(""),
  originalPriceText: z.string().max(40).default(""),
  rating: z.string().max(10).default(""),
  features: z.array(z.string().max(60)).max(12).default([]),
  target: z.string().max(40).default(""),
  /** 숙소 유형 for contrast/twist hooks: 한옥, 펜션, 료칸… */
  stayType: z.string().max(20).default(""),
  /** Distance/time hook material: "서울에서 1시간". */
  access: z.string().max(40).default(""),
  /** The viewer's situation: "겨울 온천", "엄마 칠순 여행". */
  occasion: z.string().max(30).default(""),
  /** Script material from reviews and FAQs; only the AI rewrite reads it. */
  notes: z.string().max(2000).default(""),
  /** The best-performing reel's transcript for this stay (from 메이의 숙소여행지도). Structure/selling points only — never copied. */
  refScript: z.string().max(1500).default(""),
  /** Scene table of a reference reel the creator uploaded; wins over the map's precomputed one. */
  refReel: refReelSchema.optional(),
  /** One real-review line shown as a "⭐ 실제 후기" card; empty = taken from the best review in notes. */
  reviewQuote: z.string().max(80).default(""),
  /** Only a stay the creator really visited may be written as a first-person review ("좋더라구요"). */
  visited: z.boolean().default(false),
  affiliateUrl: z.string().max(2000).default(""),
  sourceUrl: z.string().max(2000).default(""),
  platform: z.enum(PLATFORMS).default("other"),
});

export const MAX_ASSETS = 20;
export const MAX_SPARE_ASSETS = 60;
export const MAX_SCENE_SHOTS = 6;

export const assetSchema = z.object({
  id: z.string(),
  file: z.string(),
  label: z.string().max(30).default(""),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** AI image-to-video clip made from this photo; server-managed like audio files. */
  videoFile: z.string().optional(),
  /** Sent to the final lane ("↓ 최종에 넣기"): when any photo is final, the script uses only final photos. */
  final: z.boolean().optional(),
  /** AI-written motion line for this photo (from what it shows + the line it plays under); falls back to the fixed templates. */
  videoPrompt: z.string().max(600).optional(),
  /** The creator's own Korean prompt for this photo (메이 12/14 「영어로 써야 해?」); translated to English when sent. */
  imagePromptKo: z.string().max(400).optional(),
  videoPromptKo: z.string().max(400).optional(),
  /** 메이 12/25: camera move picked by hand for this photo's AI video (unset/"auto" = the AI's own line). */
  videoMove: z.enum(["auto", "forward", "back", "side", "rise", "down", "hold"]).optional(),
  /** Who is in the AI image of this photo: none (place only), pov (mother's phone, first person), family (our family in it). */
  people: z.enum(["none", "pov", "family", "photo"]).optional(),
  /** AI looked at the photo and saw people in it (수강생이 올린 사람 사진 등) → default 「사진 속 사람 그대로」 (메이 12/21); server-managed. */
  hasPeople: z.boolean().optional(),
  /** 메이 12/21 「대본에 따라 사람 모습이 들어가게 · 기본으로 다 적용」: AI가 대본 문장+사진으로 정한 장면 (server-managed).
   *  sceneAction = 사람·손이 하는 일(영어 한 문장), sceneHand = 엄마 손이 무언가를 들거나 씀, sceneFor = 정할 때의 대본 문장. */
  sceneAction: z.string().max(300).optional(),
  sceneHand: z.boolean().optional(),
  /** 문 여는 장면 (우리 규칙 11/30: 닫힌 문 초근접 + 손잡이 쥔 손 하나 → 영상에서 열리며 대본 속 장소). */
  sceneDoor: z.enum(["hinged", "sliding"]).optional(),
  sceneFor: z.string().max(400).optional(),
  /** Indoors or outdoors (AI photo sort, changeable on the card): indoor season images only change the view outside. */
  place: z.enum(["indoor", "outdoor"]).optional(),
  /** 검수 (메이 12/10, 우리 검수 페이지 방식): ok 좋음 · image 이미지부터 다시 · video 영상만 다시 · drop 빼기. */
  review: z.enum(["ok", "image", "video", "drop"]).optional(),
  /** Quick-fix chips picked on the card (ids from REVIEW_FIXES) and a Korean note, turned into English when remade. */
  reviewFixes: z.array(z.string().max(30)).max(12).optional(),
  reviewNote: z.string().max(300).optional(),
  /** How many times this photo was remade through 검수 (card shows 「다시 만듦 v2」). */
  revision: z.number().int().min(0).optional(),
  /** 「여기까지만 쓰기」: the clip is used only up to this second (0/empty = whole clip); reset when a new clip arrives. */
  clipEndSec: z.number().min(0).max(30).optional(),
  /** 「여기부터 쓰기」: the clip starts at this second (0/empty = default start). */
  clipStartSec: z.number().min(0).max(30).optional(),
  /** In-flight Replicate prediction id; server-managed, never taken from PATCH. */
  animateJobId: z.string().optional(),
  /** AI photo group (water/signature/room/other); "other" (cars, signs, lobbies) stays out of the reel when possible. */
  group: z.enum(["water", "signature", "room", "other"]).optional(),
  /** Where a wide photo is cut for a 9:16 video: horizontal centre 0–1 (AI picks it from the label; 메이 can move it). */
  focusX: z.number().min(0).max(1).optional(),
  /** 메이 12/27: 사람을 지우는 광고 사진의 동물 폭(0–1) — 동물이 다 들어가게 넓게 자르고 위아래를 이어 그린다 */
  subjectW: z.number().min(0).max(1).optional(),
  /** Faces were looked for (and mosaicked if found); server-managed. */
  faceChecked: z.boolean().optional(),
  /** Untouched copy kept when faces were mosaicked, so the mosaic can be undone; server-managed. */
  originalFile: z.string().optional(),
  /** In-flight season-image job (Replicate); server-managed. */
  seasonJobId: z.string().optional(),
  /** A new image tried on a photo that already has a clip (메이 12/14): the clip stays until a new clip is made from it. */
  draftFile: z.string().optional(),
  /** The running clip job starts from draftFile; when it finishes the draft becomes the photo. */
  animateFromDraft: z.boolean().optional(),
  /** Season painted onto this photo by AI (the photo is now a 9:16 seasonal image); server-managed. */
  season: z.enum(["spring", "summer", "autumn", "winter"]).optional(),
  /** The photo as it was before the season image replaced it, so it can be undone; server-managed. */
  preSeasonFile: z.string().optional(),
  /** A guest's photo from the listing's best review (not the stay's official photo). */
  fromReview: z.boolean().optional(),
  /** 메이 12/26: brought in from the sales page (쿠팡 대표·상세 설명 사진) — people in it are ad models, redrawn as others. */
  fromSeller: z.boolean().optional(),
  /** Free scenery added to match the script (Openverse); replaced when the script is regenerated. */
  scenery: z.boolean().optional(),
  /** Author and licence for CC photos; printed in the caption. */
  credit: z
    .object({ title: z.string().max(200), author: z.string().max(120), license: z.string().max(40), url: z.string().max(500) })
    .optional(),
});

export const sceneSchema = z.object({
  id: z.string(),
  kind: z.enum(SCENE_KINDS),
  assetId: z.string().nullable(),
  /** More photos cut in quick succession after `assetId` (kit: 1~1.5s per shot). */
  extraAssetIds: z.array(z.string()).max(MAX_SCENE_SHOTS - 1).default([]),
  caption: z.string().max(60),
  subCaption: z.string().max(60).default(""),
  narration: z.string().max(200).default(""),
  camera: z.enum(CAMERA_MOVES).default("push-in"),
  durationSec: z.number().min(1).max(10).default(2.5),
  audioFile: z.string().optional(),
  audioDurationSec: z.number().optional(),
  /** When each word starts in this scene's narration clip (seconds), from the TTS alignment; subtitles follow it. */
  wordStarts: z.array(z.number()).optional(),
  /** This scene's voice is one piece of a continuous take (한 번 녹음): the video plays it for exactly its length, no gap. */
  voiceJoin: z.boolean().optional(),
  /** 자막 나누기·합치기: words per subtitle chunk; ignored once the narration no longer has that many words. */
  subtitleSplits: z.array(z.number().int().min(1)).max(80).optional(),
});

/** 자막·썸네일 글자 조절 (메이 12/28 「캐러셀이 넣은 설정 그대로」). 비어 있는 값 = 템플릿 원래 모양. */
export const textAdjustSchema = z.object({
  textScale: z.number().min(0.5).max(1.8).optional(),
  textWidth: z.number().min(0.6).max(1.4).optional(),
  tracking: z.number().min(-0.15).max(0.3).optional(),
  leading: z.number().min(0.8).max(2).optional(),
  glow: z.number().min(0).max(3).optional(),
  stroke: z.number().min(0).max(16).optional(),
  /** 두께 (100~900) — 굵기 파일이 여러 개인 글꼴만 (메이 12/28) */
  weight: z.number().int().min(100).max(900).optional(),
  /** 기울기 (도, + = 오른쪽으로 기울임) — 메이 12/28 */
  slant: z.number().min(-20).max(20).optional(),
});
export type TextAdjust = z.infer<typeof textAdjustSchema>;

export const styleSchema = z.object({
  subtitleAdjust: textAdjustSchema.optional(),
  coverAdjust: textAdjustSchema.optional(),
  template: z.enum(TEMPLATE_IDS).default("emotional"),
  coverTemplate: z.enum(COVER_TEMPLATES).default("auto"),
  /** 메이 12/15 「썸네일은 이미지컷을 고를 수 있게」: 커버 배경 사진(장면에 쓴 사진의 asset id). 비어 있으면 첫 장면 첫 사진. */
  coverAssetId: z.string().max(64).nullable().optional(),
  /** 메이 12/16 「영상에 바를 넣어서 이 장면 쓰기」: 장면 영상에서 고른 한 화면(JPEG). 있으면 coverAssetId 사진보다 먼저 커버 배경이 된다. */
  coverFrameFile: z.string().max(200).nullable().optional(),
  /** Puts the cover on the reel's first frame (~0.03s) so Instagram's auto cover is the designed one. */
  // 메이 rule: the thumbnail is the reel's first frame (0.03s), so Instagram's auto cover is our design.
  coverInVideo: z.boolean().default(true),
  /** 메이 cover: font and first-line colour (the second line is always white). */
  coverFont: z.enum(COVER_FONTS).default("konkon"),
  coverLineColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#FFFFFF"), // 메이 12/15 「첫 줄 색을 처음엔 모두 화이트로」
  /** 메이 12/15 「두번째 줄 색도 고를 수 있게」: 메이 썸네일 둘째 줄 색 (기본 흰색). */
  coverLine2Color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#FFFFFF"),
  /** 굵은 한 방 cover: colour of the coloured line (falls back to the style accent colour). */
  coverBoldColor: z.string().max(20).optional(),
  /** 테두리 강조(굵은 한 방) 글자체·첫 줄 색 (메이 12/28) — 비면 검은고딕·흰색 */
  coverBoldFont: z.enum(FONT_CHOICE_IDS).nullable().optional(),
  coverBoldLine1Color: z.string().max(20).optional(),
  bgmTrack: z.enum(BGM_TRACKS).default("none"),
  /** Whoosh on scene changes, an impact on the hook, a ding on the closing line. */
  sfx: z.boolean().default(false),
  sfxVolume: z.number().min(0).max(1).default(0.5),
  /** Silence after each spoken sentence, in seconds (메이 12/10: 무음 구간 줄이기). */
  sentenceGapSec: z.number().min(0).max(0.8).default(0.08),
  /** Flash, location tag, number highlight, progress bar, save sticker. */
  motion: z.boolean().default(false),
  cutPace: z.enum(["fast", "normal", "slow"]).default("normal"),
  /** Picked subtitle/caption font ("auto" = the template's own). */
  font: z.enum(["auto", ...FONT_CHOICE_IDS]).default("auto"),
  /** One-click creation also turns the water/signature photos into AI clips (Replicate, billed per clip). */
  animatePhotos: z.boolean().default(false),
  /** Script generation adds 1~2 free scenery shots (CC0/BY/BY-SA) that fit the lines, credited in the caption. */
  autoScenery: z.boolean().default(false),
  /** Season for AI season images (photo → seasonal 9:16 image → AI clip). */
  season: z.enum(SEASONS).default("auto"),
  /**
   * 메이 12/25 「사람 넣기·장소만 버튼을 밖으로 빼서 처음부터 그렇게 생성」: 이 영상 사진 전체의 사람.
   * auto = 레퍼런스대로(레퍼런스에 사람이 없으면 사람 없이, 소노벨 청송처럼) · people = 어울리는 1~2장에 가족 · place = 모두 사람 없이.
   * 카드에서 직접 고른 사진은 이 값과 상관없이 고른 그대로.
   */
  peopleMode: z.enum(["auto", "people", "place"]).default("auto"),
  /** Shows the real-review card (needs a review line). */
  reviewCard: z.boolean().default(false),
  captionPosition: z.enum(CAPTION_POSITIONS).default("bottom"),
  subtitleStyle: z.enum(SUBTITLE_STYLES).default("may"), // 명조 말자막 뺌 → 새 숏폼은 메이 스타일 (메이 12/28)
  /** 말자막 세로 위치 (화면 높이 비율, 0.1 = 위 · 0.9 = 아래). 비우면 스타일 기본값 (메이 12/15 「자막 위치 조절 바」). */
  subtitleY: z.number().min(0.1).max(0.9).nullable().optional(),
  /** 메이 12/15: 자막 크기 배율(0.7~1.3). 비어 있으면 스타일 기본 크기(1). 위치 바(subtitleY)는 이걸로 바뀌어 더 쓰지 않는다. */
  subtitleScale: z.number().min(0.7).max(1.3).nullable().optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#FF6B4A"),
  watermark: z.string().max(30).default(""),
  /** Watermark text size in px on the 1080×1920 frame (메이 12/10: 조절 바). */
  watermarkSize: z.number().int().min(30).max(220).default(56), // 메이 12/28 「더 크게」 110 → 220
  /** 워터마크 위치·글꼴·불투명도 (메이 12/28) — 비어 있으면 원래 자리(70%)·프리텐다드·30% */
  watermarkY: z.number().min(0.05).max(0.95).nullable().optional(),
  watermarkFont: z.string().max(30).nullable().optional(),
  watermarkOpacity: z.number().min(0.05).max(1).nullable().optional(),
  /** 워터마크를 화면 가로 가득 (메이 12/28) */
  watermarkFit: z.boolean().optional(),
  showAdLabel: z.boolean().default(true),
  /** 메이 12/16 「[광고] 하나 더, 왼쪽 위」: 오른쪽 위와 같은 글자를 왼쪽 위에도. */
  showAdLabelLeft: z.boolean().default(false),
  showPriceBadge: z.boolean().default(false).transform(() => false), // 메이 12/28 「다 꺼」: 스위치 없앰 → 항상 끔
  /** Kit rule: keep the stay name out of the video and caption so viewers ask "여기 어디예요?". */
  showName: z.boolean().default(false).transform(() => false), // 메이 12/28 「다 꺼」: 스위치 없앰 → 항상 끔
  /** 대본 유형(틀): 메이 대본 노트의 E·A·B·C·D·G·K·S, "auto" = 레퍼런스·숙소에 맞게 (2026-12-10). */
  scriptFrame: z.enum(["auto", "E", "A", "B", "C", "D", "O", "G", "K", "S"]).default("auto"),
  /** 📍 지역 표시 (cover pill, location tag, cards). Off by default: 메이 2026-12-10 "장소 나오는거 없애줘". */
  showPlace: z.boolean().default(false).transform(() => false), // 메이 12/28 「다 꺼」: 스위치 없앰 → 항상 끔
  bgmFile: z.string().optional(),
  /** 채널 로고 자리 (메이 12/15 「지금 위치 말고 하나 더 · 제미나이 워터마크 자리에 딱 맞게」): 왼쪽 위(기본) 또는
   *  오른쪽 아래 = Flow(제미나이) 영상의 ✦ 워터마크 자리를 덮는 곳. 영상에만 적용. */
  logoPosition: z.enum(["top-left", "gemini"]).default("top-left"),
  /** 채널 로고 크기 배율 (메이 12/17 수강생 「로고가 너무 크게 나와요 · 크기 조정」): 1 = 기본(영상 높이 180px). */
  logoScale: z.number().min(0.3).max(1.5).default(1),
  /** 썸네일(첫 화면)에는 채널 로고 안 넣기 (메이 12/28 「채널로고에 썸네일에는 빼기 버튼」). 영상 안 로고는 그대로. */
  logoOffCover: z.boolean().optional(),
  /** 채널 로고 위치 옮기기 (메이 12/18 「위아래·좌우 슬라이더」): 기본 자리에서 px(1080×1920 기준), 오른쪽·아래가 +. 영상 안 로고만. */
  logoOffsetX: z.number().min(-1080).max(1080).default(0),
  logoOffsetY: z.number().min(-1920).max(1920).default(0),
  /** Channel logo drawn top-left on the reel, cover and carousel; server-managed like bgmFile. */
  logoFile: z.string().optional(),
  bgmVolume: z.number().min(0).max(1).default(0.25),
});

export const voiceSchema = z.object({
  provider: z.enum(TTS_PROVIDERS).default("none"),
  voiceId: z.string().max(60).default(""),
  speed: z.number().min(0.7).max(1.5).default(1.1),
  /** 일레븐랩스 모델 (메이 12/28 「v3, v4 선택칸」). 따로 맞춘 목소리(ELEVEN_TUNED)는 이 값을 안 쓴다 */
  model: z.enum(["eleven_v3", "eleven_v4"]).default("eleven_v3"),
});

/** 캡션 좋은 점 줄 앞 기호 후보 — 캡션 쓸 때마다 하나를 아무거나 고른다 (메이 12/28 「니가 랜덤으로 넣어」) */
export const CAPTION_BULLETS = ["✔", "✅", "✓", "☑️", "•"] as const;

export const copySchema = z.object({
  caption: z.string().max(2200).default(""),
  hashtags: z.array(z.string().max(40)).max(10).default([]),
  commentKeyword: z.string().max(10).default(""),
  pinnedComment: z.string().max(300).default(""),
  dmTemplate: z.string().max(1000).default(""),
  /** 메이 12/28 「인스타·틱톡·유튜브 캡션 세 가지로」: 인스타 캡션에서 만든 틱톡·유튜브용 */
  tiktokCaption: z.string().max(2200).default(""),
  youtubeTitle: z.string().max(100).default(""),
  youtubeCaption: z.string().max(5000).default(""),
  /** 메이 12/28 「윙스처럼 플랫폼 탭」: 틱톡·유튜브도 해시태그·고정 댓글을 따로 (인스타는 hashtags·pinnedComment) */
  tiktokHashtags: z.array(z.string().max(40)).max(10).default([]),
  tiktokPinned: z.string().max(300).default(""),
  youtubeHashtags: z.array(z.string().max(40)).max(10).default([]),
  youtubePinned: z.string().max(300).default(""),
  /** 네이버 클립 (메이 12/28) */
  naverCaption: z.string().max(2200).default(""),
  naverHashtags: z.array(z.string().max(40)).max(10).default([]),
  naverPinned: z.string().max(300).default(""),
  /** Item number on the profile link page ("프로필링크 174번"); assigned once, kept by duplicates. */
  linkNumber: z.number().int().min(1).max(99_999).optional(),
});

/**
 * 캐러셀 탭 (메이 12/22): 릴스와 따로 만드는 여러 장 게시물. 장마다 사진·클립 한 개, 2줄 문구(A/B/C 후보 중 고름),
 * 글자 높이를 정한다. 클립이 있으면 그 클립을 만든 그림·클립의 한 순간·클립 몇 초(영상 장) 중 고른다.
 */
/** 메이 12/22 「우리 업로드 한 게 3:4 비율」: 황토방 카드가 3:4(1080×1440) → 기본 3:4 */
export const CAROUSEL_RATIOS = ["3:4", "4:5"] as const;
export const CAROUSEL_MEDIA = ["image", "frame", "video"] as const;
export const carouselSlideSchema = z.object({
  id: z.string().max(40),
  assetId: z.string().nullable().default(null),
  media: z.enum(CAROUSEL_MEDIA).default("image"),
  /** frame: 이 초의 장면 · video: 여기부터 clipSec 초 */
  clipAt: z.number().min(0).max(30).default(0),
  clipSec: z.number().min(0.5).max(10).default(3),
  lines: z.array(z.string().max(30)).max(3).default([]),
  /** 문구 후보 A·B·C */
  options: z.array(z.array(z.string().max(30)).max(3)).max(3).default([]),
  /** 글자 가운데 높이 (0 = 맨 위, 1 = 맨 아래) */
  textY: z.number().min(0.05).max(0.95).default(0.2),
  /** 세로 사진을 4:5로 자를 때 어느 높이를 남길지 (0 = 위, 1 = 아래) */
  focusY: z.number().min(0).max(1).default(0.5),
  /** 좌우 위치 (0 = 왼쪽, 1 = 오른쪽) */
  focusX: z.number().min(0).max(1).default(0.5),
  /** 사진 확대 (1 = 꽉 채움, 메이 12/22 「확대와 위아래 위치 조정」) */
  zoom: z.number().min(1).max(3).default(1),
  cover: z.boolean().default(false),
});
/** 캐러셀 글자 모양 (메이 12/22 「글자체·크기·장평·자간·줄간격·글로우·테두리」). 황토방 테스트 카드가 페이퍼로지라 기본값으로. */
export const carouselTextSchema = z.object({
  font: z.string().max(20).default("paperlogy"),
  textScale: z.number().min(0.5).max(1.8).default(1),
  /** 장평: 글자 가로 비율 */
  textWidth: z.number().min(0.6).max(1.4).default(1),
  /** 자간 (em) */
  tracking: z.number().min(-0.15).max(0.3).default(-0.03),
  /** 줄간격 */
  leading: z.number().min(0.9).max(2).default(1.28),
  /** 글씨 뒤 글로우 세기 (0 = 없음, 색은 검정 고정) */
  glow: z.number().min(0).max(3).default(1),
  /** 글자 테두리 두께(px, 색은 검정 고정) */
  stroke: z.number().min(0).max(16).default(4),
});
export type CarouselText = z.infer<typeof carouselTextSchema>;

export const carouselSchema = z.object({
  ratio: z.enum(CAROUSEL_RATIOS).default("3:4"),
  slides: z.array(carouselSlideSchema).max(10).default([]),
  /** 강조할 줄 색 (표지 둘째 줄 등) */
  accent: z.string().max(9).default("#ffffff"),
  /** 채널 로고를 캐러셀에 넣을지 (릴스 설정과 따로, 메이 12/22) */
  showLogo: z.boolean().default(true),
  /** 캐러셀 로고 자리·크기 (메이 12/22 「여기도 로고 위치·크기 조정 다 가능하게」): 왼쪽 위 기준 px(가로 1080 기준), 크기 배율. */
  logoX: z.number().min(0).max(1080).default(80),
  logoY: z.number().min(0).max(1440).default(100),
  logoScale: z.number().min(0.2).max(1.5).default(1),
  /** 표지 글자 높이 시작값 (메이 12/22 「1장에 고른 글자 높이가 썸네일 첫 기본설정으로」) */
  coverTextY: z.number().min(0.05).max(0.95).default(0.2),
  /** 본문 장 글자 높이 시작값 (2장에서 고른 값, 메이 12/22) */
  bodyTextY: z.number().min(0.05).max(0.95).default(0.2),
  /** 글자 모양은 표지와 본문을 따로 (메이 12/22 「썸네일과 본문은 글자 스타일 다르잖아」) */
  coverText: carouselTextSchema.prefault({}),
  bodyText: carouselTextSchema.prefault({ textScale: 0.8 }),
  caption: z.string().max(2200).default(""),
  pinnedComment: z.string().max(300).default(""),
  // server-managed
  status: z.enum(["idle", "rendering", "done", "error"]).default("idle"),
  error: z.string().max(500).optional(),
  files: z.array(z.string()).default([]),
  renderedAt: z.string().optional(),
  /** 저장할 때의 문구·모양 지문 (지금 설정과 다르면 「다시 만들기」 안내, 메이 12/22) */
  renderedSig: z.string().optional(),
});
export type CarouselSlideData = z.infer<typeof carouselSlideSchema>;
export type Carousel = z.infer<typeof carouselSchema>;

/** Reels views are typed in by hand (Instagram has no API for this here); clicks come from /go. */
export const statsSchema = z.object({
  views: z.number().int().min(0).max(1_000_000_000).default(0),
});

export const renderStateSchema = z.object({
  status: z.enum(["idle", "queued", "bundling", "rendering", "done", "error"]),
  progress: z.number().min(0).max(1).default(0),
  outputFile: z.string().optional(),
  thumbnailFile: z.string().optional(),
  /** 4:5 carousel slides rendered alongside the reel. */
  carouselFiles: z.array(z.string()).default([]),
  error: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
});

export const projectSchema = z.object({
  id: z.string(),
  title: z.string().max(80),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(PROJECT_STATUSES),
  hookAngle: hookAngleSchema.default("condition"),
  product: productSchema,
  assets: z.array(assetSchema).max(MAX_ASSETS),
  /** 안 고른 사진: listing photos the AI left out (kept on disk so they can be swapped in). */
  spareAssets: z.array(assetSchema).max(MAX_SPARE_ASSETS).default([]),
  scenes: z.array(sceneSchema).max(16),
  style: styleSchema,
  voice: voiceSchema,
  copy: copySchema,
  render: renderStateSchema,
  stats: statsSchema.default({ views: 0 }),
  carousel: carouselSchema.prefault({}),
  /** 메이 12/22: 레퍼런스의 핵심 장면 중 우리 사진에 없는 것 (AI가 레퍼런스 컷 모음과 사진을 비교해 남김, server-managed). */
  refMissing: z.array(z.string().max(120)).max(6).optional(),
  /** 쇼핑숏폼 (메이 12/27): 있으면 이 프로젝트는 쇼핑 리믹스 7단계 화면으로 연다 (lib/shop/types.ts). */
  shop: shopSchema.optional(),
});

/**
 * Like `.partial()` but strips `.default()` first. Zod's own `.partial()` still
 * fills defaults for missing keys, which would wipe stored values on PATCH.
 */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>): z.ZodType<Partial<z.output<z.ZodObject<T>>>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    // default·prefault 를 벗긴다. 메이 12/22 「본문 텍스트 설정 저장한 게 안 나왔어」: prefault(캐러셀 coverText·bodyText)를
    // 그대로 두면 PATCH 에 그 칸이 없을 때도 기본값이 채워져, 캐러셀 다른 걸 고칠 때마다 글자 설정이 기본으로 덮였다.
    let inner: z.ZodType = field as z.ZodType;
    while (inner instanceof z.ZodDefault || inner instanceof z.ZodPrefault) inner = inner._zod.def.innerType as z.ZodType;
    shape[key] = inner.optional();
  }
  return z.object(shape) as unknown as z.ZodType<Partial<z.output<z.ZodObject<T>>>>;
}

/** Fields a client is allowed to change via PATCH. */
export const projectPatchSchema = z.object({
  title: z.string().max(80).optional(),
  hookAngle: hookAngleSchema.optional(),
  product: patchOf(productSchema).optional(),
  assets: z
    .array(z.object({ id: z.string(), label: z.string().max(30).optional(), videoPrompt: z.string().max(600).optional(), imagePromptKo: z.string().max(400).optional(), videoPromptKo: z.string().max(400).optional(), videoMove: z.enum(["auto", "forward", "back", "side", "rise", "down", "hold"]).optional(), final: z.boolean().optional(), people: z.enum(["none", "pov", "family", "photo"]).optional(), place: z.enum(["indoor", "outdoor"]).optional(), review: z.enum(["ok", "image", "video", "drop"]).optional(), reviewFixes: z.array(z.string().max(30)).max(12).optional(), reviewNote: z.string().max(300).optional(), revision: z.number().int().min(0).optional(), clipEndSec: z.number().min(0).max(30).optional(), clipStartSec: z.number().min(0).max(30).optional(), focusX: z.number().min(0).max(1).optional() }))
    .max(MAX_ASSETS)
    .optional(),
  scenes: z.array(sceneSchema).max(16).optional(),
  // Files are server-managed (upload routes) so clients cannot point them at arbitrary paths.
  style: patchOf(styleSchema.omit({ bgmFile: true, logoFile: true, coverFrameFile: true })).optional(),
  voice: patchOf(voiceSchema).optional(),
  copy: patchOf(copySchema.omit({ linkNumber: true })).optional(),
  stats: patchOf(statsSchema).optional(),
  carousel: patchOf(carouselSchema.omit({ status: true, error: true, files: true, renderedAt: true, renderedSig: true })).optional(),
  /** 쇼핑숏폼: 사용자가 고치는 칸만 (파일·찾기 결과는 서버가 채운다). */
  shop: z
    .object({
      step: shopSchema.shape.step.optional(),
      speaker: z.string().max(120).optional(),
      productUrl: z.string().max(2000).optional(),
      productFacts: z.string().max(3000).optional(),
      priceToday: z.string().max(60).optional(),
      scriptPick: z.number().int().min(0).max(4).nullable().optional(),
      thumbPick: z.number().int().min(0).max(9).nullable().optional(),
      textMode: z.enum(["keep", "mosaic", "vmake"]).optional(),
      confirmed: z.boolean().optional(),
      /** 정보 카드 고치기 (핵심 소구점·차별점 등) */
      ref: z.object({ info: shopInfoCardSchema.partial().optional() }).optional(),
      /** 장면 빼기·다시 넣기, 소스 담기 표시 */
      sources: z
        .array(z.object({ id: z.string().max(24), picked: z.boolean().optional(), off: z.array(z.string().max(24)).max(40).optional() }))
        .max(120)
        .optional(),
    })
    .optional(),
});

/** 캐러셀 모양 저장값 (메이 12/22 「지금 설정 저장하기해서 매번 다시 불러오게」): 문구·사진·결과는 빼고 모양만. */
export const carouselLookSchema = z
  .object({
    ratio: z.enum(CAROUSEL_RATIOS),
    accent: z.string().max(9),
    showLogo: z.boolean(),
    logoX: z.number().min(0).max(1080),
    logoY: z.number().min(0).max(1440),
    logoScale: z.number().min(0.2).max(1.5),
    coverTextY: z.number().min(0.05).max(0.95),
    bodyTextY: z.number().min(0.05).max(0.95),
    coverText: carouselTextSchema,
    bodyText: carouselTextSchema,
  })
  .partial();
export type CarouselLook = z.infer<typeof carouselLookSchema>;

/**
 * 메이가 컴퓨터판에서 「설정 저장」한 캐러셀 모양 (메이 12/22 「웹판에도 이 설정이 기본으로」).
 * 저장한 설정이 없을 때(웹판·새 수강생) 이 값으로 시작한다. 로고 켜기 여부는 넣지 않는다(로고 있는 사람만 켜짐).
 */
/**
 * 쇼핑숏폼 기본 스타일 = 메이가 저장한 설정 (메이 12/28 「기울기만 빼고 기본 스타일로」).
 * 「자막·썸네일 설정 저장」을 안 한 사람(수강생)도 이 모양으로 시작한다. 워터마크 글자는 각자 계정이라 넣지 않는다.
 */
export const MAY_SHOP_LOOK = {
  subtitleStyle: "may",
  subtitleY: null,
  subtitleScale: null,
  font: "dohyeon",
  captionPosition: "bottom",
  coverTemplate: "may",
  coverInVideo: true,
  coverFont: "paperlogy",
  coverLineColor: "#D1F93E",
  coverLine2Color: "#FFFFFF",
  coverBoldColor: "#FFFFFF",
  coverBoldLine1Color: "#FFFFFF",
  watermarkSize: 96,
  watermarkY: null,
  watermarkFont: "yache",
  watermarkOpacity: 0.1,
  watermarkFit: true,
  subtitleAdjust: { tracking: -0.01 },
  coverAdjust: {},
} as const;

export const MAY_CAROUSEL_LOOK = {
  ratio: "3:4",
  accent: "#ffffff",
  logoX: 80,
  logoY: 100,
  logoScale: 0.6,
  coverTextY: 0.21,
  bodyTextY: 0.18,
  coverText: { font: "paperlogy", textScale: 1.05, textWidth: 1, tracking: -0.03, leading: 1.28, glow: 2.2, stroke: 4 },
  bodyText: { font: "pretendard", textScale: 0.8, textWidth: 1, tracking: -0.03, leading: 1.2, glow: 0.25, stroke: 4 },
} as const satisfies CarouselLook;

/** 쇼핑숏폼 「자막·썸네일 설정 저장」에 넣는 모양 값 */
export const SHOP_LOOK_KEYS = {
  subtitleStyle: true,
  subtitleY: true,
  subtitleScale: true,
  font: true,
  captionPosition: true,
  coverTemplate: true,
  coverInVideo: true,
  coverFont: true,
  coverLineColor: true,
  coverLine2Color: true,
  coverBoldColor: true,
  coverBoldFont: true,
  coverBoldLine1Color: true,
  watermark: true,
  watermarkSize: true,
  watermarkY: true,
  watermarkFont: true,
  watermarkOpacity: true,
  watermarkFit: true,
  showAdLabel: true,
  showAdLabelLeft: true,
  subtitleAdjust: true,
  coverAdjust: true,
} as const;

export const settingsSchema = z.object({
  llmProvider: z.enum(LLM_PROVIDERS).default("gemini"),
  openaiKey: z.string().default(""),
  openaiModel: z.string().default("gpt-5-mini"),
  anthropicKey: z.string().default(""),
  anthropicModel: z.string().default("claude-sonnet-5-5"),
  geminiKey: z.string().default(""),
  geminiModel: z.string().default("gemini-3.5-flash"),
  elevenlabsKey: z.string().default(""),
  typecastKey: z.string().default(""),
  /** Fish Audio: read with the free model (s3-pro-free). */
  fishaudioKey: z.string().default(""),
  /** Replicate token: turns still photos into clips (Wan / Kling), same role as Google Flow. */
  replicateKey: z.string().default(""),
  replicateModel: z.string().default(DEFAULT_REPLICATE_MODEL),
  /** 쿠팡 파트너스 API (메이 12/19): 숙소 쿠팡 주소 → 내 수익링크(link.coupang.com/a/…). */
  coupangAccessKey: z.string().default(""),
  coupangSecretKey: z.string().default(""),
  /** 쇼핑숏폼 (메이 12/27): 같은 상품 영상 찾기·받기(틱톡·더우인·샤오홍슈·유튜브·인스타) — 검색어마다 요금. */
  tikhubKey: z.string().default(""),
  /** 쇼핑숏폼 글자 지우기 (Vmake, 유료 — 초안 확정 뒤 한 번만). */
  vmakeKey: z.string().default(""),
  vmakeSecret: z.string().default(""),
  instagramHandle: z.string().max(30).default(""),
  /** Unused since 2026-12-10: each reel picks its own keyword from the script (lib/script/keyword.ts). */
  defaultCommentKeyword: z.string().max(10).default(""),
  linkPageTitle: z.string().max(40).default("여행 숙소 큐레이션"),
  linkPageBio: z.string().max(120).default("영상 속 숙소 예약 링크를 모아뒀어요"),
  /** 우리 가족: reference photo (DATA_DIR-relative), who is in it, and the mother's sleeves for first-person hand shots. */
  familyPhotoFile: z.string().optional(),
  familyMembers: z.string().max(120).default(""),
  momSleeves: z.string().max(80).default(""),
  /** 메이 12/25 「뒷모습만 쓸 때」: 얼굴 없는 채널(여자 혼자 등) — 사람 컷은 뒷모습·어깨 너머·멀리만, 얼굴은 안 보이게. */
  familyFaceHidden: z.boolean().default(false),
  /** Last uploaded channel logo (DATA_DIR-relative); new projects start with a copy of it. */
  brandLogoFile: z.string().optional(),
  /** Reel collection (Meta Business Discovery): other channels' reel views for 오늘 터진 릴스. */
  metaToken: z.string().default(""),
  metaAppId: z.string().default(""),
  metaAppSecret: z.string().default(""),
  /** The user's own Instagram professional account id; found from the token on 연결 확인. */
  igUserId: z.string().default(""),
  /** Accounts to watch, one username per line. */
  reelAccounts: z.string().max(5000).default(""),
  reelIntervalHours: z.number().int().min(1).max(24).default(3),
  metaTokenRefreshedAt: z.string().default(""),
  /** "내 설정을 기본값으로": look and voice copied onto every new project. */
  carouselDefaults: carouselLookSchema.nullable().optional(),
  /** 내 목소리 ID 여러 개 (메이 12/28 「일레븐랩스·피시오디오 내 목소리 ID 여러 개 저장」) */
  myVoices: z
    .array(z.object({ provider: z.enum(["elevenlabs", "fishaudio", "typecast"]), id: z.string().min(1).max(60), name: z.string().max(30).default("") }))
    .max(40)
    .default([]),
  /** 쇼핑숏폼 「자막·썸네일 설정 저장」 (메이 12/28): 새 쇼핑 프로젝트가 이 자막·썸네일 모양으로 시작. */
  shopDefaults: patchOf(styleSchema.pick(SHOP_LOOK_KEYS)).nullable().optional(),
  /** 쇼핑숏폼 나레이션 「설정 저장」 (메이 12/28): 새 쇼핑 프로젝트가 이 목소리·속도로 시작 */
  shopVoice: patchOf(voiceSchema).nullable().optional(),
  projectDefaults: z
    .object({
      style: patchOf(styleSchema.omit({ bgmFile: true, logoFile: true })),
      voice: patchOf(voiceSchema),
    })
    // null = cleared by the user (undefined would be dropped from the JSON patch and keep the old value).
    .nullable()
    .optional(),
});

export type Product = z.infer<typeof productSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type Style = z.infer<typeof styleSchema>;
export type Voice = z.infer<typeof voiceSchema>;
export type Copy = z.infer<typeof copySchema>;
export type RenderState = z.infer<typeof renderStateSchema>;
export type Stats = z.infer<typeof statsSchema>;
export type Project = z.infer<typeof projectSchema>;
export type ProjectPatch = z.infer<typeof projectPatchSchema>;
export type Settings = z.infer<typeof settingsSchema>;

export const SECRET_SETTING_KEYS = [
  "openaiKey",
  "anthropicKey",
  "geminiKey",
  "elevenlabsKey",
  "typecastKey",
  "fishaudioKey",
  "replicateKey",
  "coupangAccessKey",
  "coupangSecretKey",
  "tikhubKey",
  "vmakeKey",
  "vmakeSecret",
  "metaToken",
  "metaAppSecret",
] as const satisfies readonly (keyof Settings)[];
