/** Replicate official image-to-video models used instead of a manual Google Flow export. */
export const DEFAULT_REPLICATE_MODEL = "bytedance/seedance-1-pro-fast";
/**
 * 메이 12/14 비교(객실·해변·수영장): Wan 2.2는 사람·차가 갑자기 들어오고 흔들림 → Seedance 1 Pro Fast 720p로.
 * 컷 하나가 평균 1.8초라 2초로 만들고, 2.2초 넘는 컷만 3초. 초당 $0.025 (2초 $0.05 · 3초 $0.075).
 */
export const SEEDANCE_FAST = "bytedance/seedance-1-pro-fast";
export const SEEDANCE_FAST_USD_PER_SEC = 0.025;
/** 메이 12/25: Replicate가 아니라 설정의 Gemini 키로 만드는 모델 */
export const OMNI_MODEL_ID = "google/gemini-omni-1.2-flash";

export const REPLICATE_I2V_MODELS = [
  {
    id: "bytedance/seedance-1-pro-fast",
    label: "Seedance 1 Pro Fast (추천)",
    hint: "720p · 컷 길이에 맞춰 2~3초 · 사진을 잘 지키고 덜 흔들림 · 1개 약 70~110원",
  },
  {
    id: "bytedance/seedance-1-lite",
    label: "Seedance 1 Lite",
    hint: "중간 화질 · 5초 · 720p",
  },
  {
    id: "kwaivgi/kling-v2.5-turbo-pro",
    label: "Kling 2.5 Turbo",
    hint: "고화질 · 5초 · Flow에 가까운 움직임 (비쌈)",
  },
  {
    // 메이 12/25: Replicate가 아니라 설정의 Gemini 키로 만든다 (결제 연결된 키만). 3초 720p 테스트 약 $0.22.
    id: "google/gemini-omni-1.2-flash",
    label: "Gemini Omni 1.2 Flash (제미나이 키)",
    hint: "720p · 3초부터 · 소리 포함 · 설정의 Gemini 키로 만들어요(결제 연결된 키만) · 3초 1개 약 300원",
  },
] as const;

/**
 * 예전 기본값 Wan 2.2 Fast(대부분 수강생 설정에 그대로 저장됨)는 Seedance 1 Pro Fast로 바꿔 쓴다 (메이 12/14 배포).
 * 직접 고른 다른 모델(Seedance Lite·Kling)은 그대로.
 */
export const RETIRED_REPLICATE_MODELS = ["wan-video/wan-2.2-i2v-fast"];

export type ReplicateModelId = (typeof REPLICATE_I2V_MODELS)[number]["id"];

/**
 * Rough price of one ~5s clip at the settings the app sends (Wan: 480p default). Shown before a batch.
 * Wan 2.2 Fast i2v 480p = $0.05 per video (replicate.com/blog/wan-22, 2025); Seedance/Kling are estimates.
 * shortcut: fixed table, check replicate.com model pages when prices change.
 */
export const CLIP_COST_USD: Record<string, number> = {
  "bytedance/seedance-1-pro-fast": 0.06,
  "wan-video/wan-2.2-i2v-fast": 0.05,
  "bytedance/seedance-1-lite": 0.18,
  "kwaivgi/kling-v2.5-turbo-pro": 0.35,
  // 3초 720p: 영상 17,376토큰 × $12/1M + 입력·생각 ≈ $0.22 (메이 12/25 실제 1개)
  "google/gemini-omni-1.2-flash": 0.22,
};
export const KRW_PER_USD = 1400;
/** Season image, per image: Gemini Nano Banana 3 ≈ $0.034 (our Google Cloud runs). Replicate nano-banana fallback ≈ $0.039. */
export const SEASON_IMAGE_COST_USD = 0.034;
/** Winter hot-water cover photo only: Nano Banana Pro ≈ $0.134 (draws the steam; 메이 12/14). */
export const STEAM_COVER_COST_USD = 0.134;
