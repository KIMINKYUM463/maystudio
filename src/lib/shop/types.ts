import { z } from "zod";

/**
 * 쇼핑숏폼 (메이 12/27): 잘 된 쇼핑 릴스 하나 → 같은 상품 해외 영상을 모아 다시 편집한 15~30초 숏폼.
 * 순서는 메이 쇼핑 키트(Claude Code) ①~⑬ 그대로, 화면은 리믹스 방식 7단계:
 *   1 레퍼 분석(+소스 찾기 뒤에서) · 2 제품 정보 · 3 대본 5안·섬네일 문구 · 4 나레이션 · 5 소스 고르기 · 6 편집 · 7 완성
 * 여행 숏폼과 같은 Project 안에 `shop` 칸으로 둔다 — 나레이션·자막·렌더·캡션·휴대폰 받기를 그대로 쓴다.
 */

// 메이 12/28 스타일 단계 → 「편집 다음에 스타일 고르는거 넣자」: 편집 → 스타일 → 완성
// 메이 12/29 「쇼핑 인스타 파인더를 여행숏폼처럼 단계 맨 처음으로」
export const SHOP_STEPS = ["find", "ref", "script", "voice", "sources", "edit", "style", "finish"] as const;
export type ShopStep = (typeof SHOP_STEPS)[number];

export const SHOP_PLATFORMS = ["tiktok", "douyin", "xiaohongshu", "youtube", "instagram", "file"] as const;
export type ShopPlatform = (typeof SHOP_PLATFORMS)[number];

/** 레퍼 컷 한 줄 (키트 ② 컷 단위 표). */
export const shopRefShotSchema = z.object({
  t: z.string().max(20),
  scene: z.string().max(200).default(""),
  line: z.string().max(160).default(""),
  /** 후킹 · 문제 · 과정 · 결과 · CTA */
  role: z.string().max(20).default(""),
  screenText: z.string().max(120).default(""),
});

/** 키트 ② 정보 카드 — 대본 단계로 넘기는 건 이것만. */
export const shopInfoCardSchema = z.object({
  product: z.string().max(80).default(""),
  /** 아이템 분류 13개 중 하나 (아이템분류표). */
  category: z.string().max(20).default(""),
  merits: z.array(z.string().max(80)).max(10).default([]),
  price: z.string().max(60).default(""),
  facts: z.array(z.string().max(100)).max(10).default([]),
  hero: z.string().max(120).default(""),
  diff: z.string().max(120).default(""),
  /** 레퍼 말투 한 줄 */
  tone: z.string().max(120).default(""),
});

export const shopRefSchema = z.object({
  url: z.string().max(500).default(""),
  /** project-relative mp4 (H.264로 받은 레퍼) */
  file: z.string().max(200).optional(),
  coverFile: z.string().max(200).optional(),
  durationSec: z.number().min(0).max(600).optional(),
  caption: z.string().max(2000).default(""),
  author: z.string().max(80).default(""),
  transcript: z.string().max(2000).default(""),
  screenText: z.string().max(1000).default(""),
  shots: z.array(shopRefShotSchema).max(40).default([]),
  info: shopInfoCardSchema.prefault({}),
  /** 소스 찾기 검색어: 틱톡·유튜브는 영어·한국어, 더우인·샤오홍슈는 중국어 — 대사 말고 제품 모양 낱말 */
  keywords: z
    .object({
      en: z.array(z.string().max(80)).max(8).default([]),
      ko: z.array(z.string().max(80)).max(8).default([]),
      zh: z.array(z.string().max(80)).max(8).default([]),
    })
    .prefault({}),
  /** 레퍼 화면의 상자·포장에 보이는 브랜드·제품 이름(원래 글자 그대로) — 원본 찾기 검색어 1순위 */
  brand: z.array(z.string().max(60)).max(6).default([]),
  /** 레퍼에 덧씌운 자막·워터마크 띠(화면 높이 비율 [위, 아래]) — 원본 대조 때 가린다(키트 may_src_match --cap) */
  capBands: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).max(4).default([]),
  analyzedAt: z.string().optional(),
});

/** 소스 영상 안의 한 장면 (원본의 장면 경계 안에서만 자른다 — 키트 ⑧). */
export const shopClipSceneSchema = z.object({
  id: z.string().max(24),
  start: z.number().min(0).max(600),
  end: z.number().min(0).max(600),
  desc: z.string().max(200).default(""),
  /** 클로즈업 · 미디엄 · 풀 · 사용 … */
  shot: z.string().max(20).default(""),
  /** 다른 상품·다른 방식·빈 화면·큰 글자 상자 → 빼기 (이유) */
  excluded: z.string().max(60).optional(),
  /** 원본에 덧씌운 글자·워터마크가 있다 */
  hasText: z.boolean().optional(),
  /** 한국어 글자 (키트: 한국 영상은 쓰지 않는다) */
  korean: z.boolean().optional(),
  /** 글자 자리 (0~1 비율) — 무료 모자이크용 */
  textBoxes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(6).optional(),
  /** 사용자가 직접 뺌/다시 넣음 */
  off: z.boolean().optional(),
  /** 장면 안에서 화면이 튀는 시각(브라우저가 프레임마다 잼) — 컷은 이 사이 조각에서만 쓴다 */
  jumps: z.array(z.number().min(0).max(600)).max(80).optional(),
  /** 멈춘 화면(사진) — 영상 컷에 안 쓴다 */
  still: z.boolean().optional(),
});
export type ShopClipScene = z.infer<typeof shopClipSceneSchema>;

export const shopSourceSchema = z.object({
  id: z.string().max(24),
  platform: z.enum(SHOP_PLATFORMS),
  /** 플랫폼 안 영상 번호 (같은 영상 두 번 담지 않기) */
  key: z.string().max(80).default(""),
  url: z.string().max(1000).default(""),
  title: z.string().max(400).default(""),
  author: z.string().max(80).default(""),
  coverUrl: z.string().max(2000).default(""),
  durationSec: z.number().min(0).max(3600).optional(),
  likes: z.number().int().min(0).optional(),
  /** 어떤 검색어로 찾았나 */
  query: z.string().max(80).default(""),
  /** 담음 → 받아서 장면 나누기 */
  picked: z.boolean().default(false),
  /** 받은 mp4 (project-relative) */
  file: z.string().max(200).optional(),
  coverFile: z.string().max(200).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  status: z.enum(["found", "downloading", "ready", "splitting", "split", "error"]).default("found"),
  error: z.string().max(300).optional(),
  scenes: z.array(shopClipSceneSchema).max(40).default([]),
  /** 레퍼와 같은 영상(원본)으로 보이면 점수 0~100 (가장 비슷한 레퍼 장면 점수) */
  refMatch: z.number().min(0).max(100).optional(),
  /** 레퍼 1초마다 이 소스에서 가장 비슷한 곳 [점수, 소스 초, 좌우반전 0|1] — 원본이면 그 자리를 레퍼 컷에 그대로 쓴다 */
  refHits: z.array(z.tuple([z.number(), z.number(), z.number()])).max(400).optional(),
  /** 썸네일 거르기 (메이 12/28 「9개 다 받아서 원본 아님」): 썸네일이 레퍼와 같은 제품으로 보이면 true → 이것만 받아서 대조 */
  coverSame: z.boolean().optional(),
  coverWhy: z.string().max(120).optional(),
  /** 썸네일이 레퍼 제품과 얼마나 똑같은지 0~100 (메이 12/29 — 원본 찾기를 이 순서로) */
  coverScore: z.number().min(0).max(100).optional(),
  /** 썸네일 판정 방식 번호 — 2 = 생김새 3가지로 보는 판정(12/29). 예전 판정은 다시 본다. */
  coverV: z.number().optional(),
  /** 한국 계정·한국어 영상 → 후보에서 뺌 */
  korean: z.boolean().optional(),
  /** 문제 장면용 (메이 12/27): 다른 상품이어도 되고, 대본이 문제를 말하는 줄에만 쓴다 */
  problem: z.boolean().optional(),
  /** 튀는 곳(프레임마다)을 잰 적 있음 */
  jumpScanned: z.boolean().optional(),
  /** 장면마다 사진을 보고 3D·광고 그래픽을 가려 뺀 판(번호) — 메이 12/29 「이런 컷은 쓰지 말아야」 · 2판: 그래픽으로 잘못 뺀 실사 장면 되살리기 */
  cgCheck: z.number().int().optional(),
  /** 깜박임을 재 봤음 (메이 12/29 「1번 화면 왜 이렇게 깜박거려」 — 전시장 LED 조명) */
  flickerChecked: z.boolean().optional(),
  /** 깜박여서 고친 사본을 file 로 쓸 때, 받은 그대로의 파일 */
  origFile: z.string().max(200).optional(),
});
export type ShopSource = z.infer<typeof shopSourceSchema>;

export const shopSearchSchema = z.object({
  platform: z.enum(SHOP_PLATFORMS),
  query: z.string().max(80),
  at: z.string(),
  count: z.number().int().min(0),
  error: z.string().max(300).optional(),
});

export const shopScriptDraftSchema = z.object({
  /** 대본을 따라 쓴 채널 (분석/쇼핑채널/<계정>) */
  channel: z.string().max(40).default(""),
  /** 대본 공식 T1~T23 이름 */
  formula: z.string().max(60).default(""),
  text: z.string().max(600),
  /** 예상 길이(초) — 그 채널 1초 글자 수 기준 */
  estSec: z.number().min(0).max(120).optional(),
});

/** 편집 단계 컷 하나 (자막 줄 chunk 부터 시작, 소스 장면의 clipStart~clipEnd 를 rate 배속으로). */
export const shopCutSchema = z.object({
  sceneId: z.string().max(40),
  chunk: z.number().int().min(0).max(40),
  text: z.string().max(200).default(""),
  start: z.number().min(0).max(120),
  end: z.number().min(0).max(120),
  sourceId: z.string().max(24),
  clipId: z.string().max(24),
  clipStart: z.number().min(0).max(3600),
  clipEnd: z.number().min(0).max(3600),
  rate: z.number().min(0.3).max(3).default(1), // 메이 12/29: 길게 고른 구간은 3배까지
  /** 좌우 반전 */
  flip: z.boolean().optional(),
  /** 화면 확대(1~3.6, 12/29 위아래 꽉 채우기)·위치(화면 폭·높이 비율, 가운데 0) — 메이 12/28 「비율 안 맞는 영상 확대·드래그로 위치」 */
  zoom: z.number().min(1).max(3.6).optional(),
  /** 앞 컷과 한 장면으로 이어 씀 (나레이션 문단이 바뀌는 곳 합치기) — 장면·구간·확대는 묶음 첫 컷이 정한다 */
  joinPrev: z.boolean().optional(),
  panX: z.number().min(-1).max(1).optional(),
  panY: z.number().min(-1).max(1).optional(),
  /** Vmake 로 글자 지운 이 컷 구간 (clipStart 부터, 1080×1920) · 길이 — 장면을 바꾸면 지워진다 */
  erasedFile: z.string().max(200).optional(),
  erasedSec: z.number().min(0).max(600).optional(),
  /** 「AI로 바꾸기」로 이미 넣어 본 장면들 — 다음에 누르면 안 넣어 본 장면부터 (메이 12/28 「왜 계속 같은 장면만 반복돼?」) */
  aiTried: z.array(z.string().max(60)).max(60).optional(),
  /** 바로 전 장면 (메이 12/28 「되돌리기 하면 이전 장면으로」): 장면 바꾸기·AI로 바꾸기 전에 쓰던 것 */
  prev: z
    .object({
      sourceId: z.string().max(24),
      clipId: z.string().max(24),
      clipStart: z.number().min(0).max(3600),
      clipEnd: z.number().min(0).max(3600),
      rate: z.number().min(0.3).max(3),
      flip: z.boolean().optional(),
      zoom: z.number().min(1).max(3.6).optional(),
      panX: z.number().min(-1).max(1).optional(),
      panY: z.number().min(-1).max(1).optional(),
      erasedFile: z.string().max(200).optional(),
      erasedSec: z.number().min(0).max(600).optional(),
    })
    .optional(),
});
export type ShopCut = z.infer<typeof shopCutSchema>;

export const shopSchema = z.object({
  // 제품 정보 단계는 레퍼 분석에 합침 (메이 12/28) — 예전 "product" 는 레퍼 분석으로
  step: z.preprocess((v) => (v === "product" ? "ref" : v), z.enum(SHOP_STEPS)).default("find"),
  /** 화자 (키트 처음 설정: 채널 이름 · 말하는 사람) */
  speaker: z.string().max(120).default("여성"),
  ref: shopRefSchema.prefault({}),
  /** 쿠팡 등 제품 페이지 (키트 ③) */
  productUrl: z.string().max(2000).default(""),
  /** 오늘 확인한 사실 · 가격 (제품.md) */
  productFacts: z.string().max(3000).default(""),
  priceToday: z.string().max(60).default(""),
  priceCheckedAt: z.string().optional(),
  scripts: z.array(shopScriptDraftSchema).max(5).default([]),
  scriptPick: z.number().int().min(0).max(4).nullable().default(null),
  thumbTexts: z.array(z.string().max(40)).max(10).default([]),
  thumbPick: z.number().int().min(0).max(9).nullable().default(null),
  sources: z.array(shopSourceSchema).max(120).default([]),
  /** 대본이 말하는 문제(불편) 모습 한 줄 · 그 모습을 찾을 더우인 검색어 — 대본 고를 때 제미나이가 만든다 */
  /** 튀는 곳 검사를 마친 초안 번호 (0 = 안 함) */
  jumpChecked: z.number().int().min(0).default(0),
  /** 썸네일을 따로 안 골랐을 때 쓰는 첫 컷 첫 화면 (메이 12/28) · 어떤 컷 화면인지 */
  autoCoverFile: z.string().max(200).optional(),
  autoCoverKey: z.string().max(300).optional(),
  problemNote: z.string().max(200).default(""),
  problemKeywords: z.array(z.string().max(80)).max(6).default([]),
  /** 메이 12/28 「더우인 검색어 옆에 한국어 번역도 있어야 고르지」: 중국어 검색어 → 한국어 뜻 */
  zhKo: z.record(z.string(), z.string().max(60)).default({}),
  /** 메이 12/28 「검색어 개선」: 제품을 흔히 부르는 이름·원래 디자인 이름으로 검색어를 만든 때 · 그 이름들 */
  nameKeywordsAt: z.string().max(40).nullable().default(null),
  productNames: z.array(z.string().max(80)).max(6).default([]),
  searches: z.array(shopSearchSchema).max(40).default([]),
  cuts: z.array(shopCutSchema).max(60).default([]),
  /** 초안 번호 (확정 전까지 늘어남) · 확정한 초안 */
  draftNo: z.number().int().min(0).default(0),
  confirmed: z.boolean().default(false),
  /** 원본 글자 처리: 그대로 · 모자이크(무료) · Vmake(유료, 확정 뒤 한 번) */
  // 「흐리게 가리기」(mosaic)는 뺐다(메이 12/27 — 제미나이가 짐작한 자리라 엉뚱한 곳이 흐려짐). 예전에 저장된 값이라 남겨 두고 그대로 두기와 같게 쓴다.
  textMode: z.enum(["keep", "mosaic", "vmake"]).default("keep"),
  /** 깜박임·규칙 검사 결과 (초안마다) */
  checks: z.array(z.string().max(200)).max(40).default([]),
  /** 안 맞는 컷 검사 (메이 12/28): 컷 화면 + 자막을 AI가 보고 안 맞는 컷과 바꿀 장면 추천 */
  cutReview: z
    .array(z.object({ index: z.number().int().min(0), why: z.string().max(160), suggest: z.string().max(80).optional(), suggestDesc: z.string().max(200).optional() }))
    .max(60)
    .optional(),
  /** 4K 화질 올리기 (메이 12/28 「원더홈처럼」): 자막 없는 화면 → Vmake 4K → 4K 위에 자막. 완성본(1080)은 그대로 둔다 */
  uhd: z
    .object({
      status: z.enum(["running", "done", "error"]),
      step: z.string().max(120).default(""),
      file: z.string().max(200).optional(),
      thumbFile: z.string().max(200).optional(),
      error: z.string().max(500).optional(),
      startedAt: z.string().optional(),
      finishedAt: z.string().optional(),
      /** 어떤 완성본에서 만들었나 — 완성본을 다시 만들면 4K 도 다시 */
      fromRender: z.string().optional(),
    })
    .optional(),
});
export type Shop = z.infer<typeof shopSchema>;
// 12/28 서버가 새 형식을 다시 읽게 (problemKeywords·zhKo)
