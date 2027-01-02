/**
 * Extra subtitle/caption fonts the user can pick (the user's own font files).
 * Each file is one weight; free for commercial use (Gmarket, SB Aggro, TMON, Cafe24, Gangwon) or OFL
 * (Do Hyeon, Gowun Dodum, Nanum Handwriting).
 */
export const FONT_CHOICES = [
  { id: "gmarket", family: "GmarketSansBold", file: "fonts/gmarket-sans-bold.ttf", label: "G마켓 산스", mood: "굵고 반듯한" },
  { id: "dohyeon", family: "DoHyeon", file: "fonts/do-hyeon-regular.ttf", label: "도현", mood: "단단한 제목체" },
  { id: "aggro", family: "SBAggroBold", file: "fonts/sb-aggro-bold.ttf", label: "어그로체", mood: "시선 끄는 굵은" },
  { id: "monsori", family: "TmonMonsori", file: "fonts/tmon-monsori-black.ttf", label: "몬소리체", mood: "통통 튀는 예능" },
  { id: "cafe24", family: "Cafe24ProSlimMax", file: "fonts/cafe24-pro-slim-max.ttf", label: "카페24 슬림", mood: "길쭉하고 세련된" },
  { id: "gangwon", family: "GangwonModuBold", file: "fonts/gangwon-modu-bold.ttf", label: "강원모두체", mood: "둥글고 친근한" },
  { id: "gowun", family: "GowunDodum", file: "fonts/gowun-dodum-regular.ttf", label: "고운돋움", mood: "부드럽고 차분한" },
  { id: "galmaet", family: "NanumGalmaetgeul", file: "fonts/nanum-handwriting-galmaetgeul.ttf", label: "나눔 손글씨", mood: "손글씨 감성" },
  // 메이 강사님 스타일 (2026-11-22): subtitle KonKon / Gmarket / Pretendard SemiBold, cover KonKon / Yache / Paperlogy.
  { id: "konkon", family: "OnglyphKonKon", file: "fonts/onglyph-konkon.ttf", label: "콘콘체", mood: "동글동글 손글씨" },
  { id: "yache", family: "YanoljaYacheBold", file: "fonts/yanolja-yache-bold.ttf", label: "야체", mood: "통통 튀는 굵은" },
  { id: "paperlogy", family: "Paperlogy7Bold", file: "fonts/paperlogy-7bold.ttf", label: "페이퍼로지", mood: "깔끔하고 단단한" },
  // 메이 12/15 「굵은 한 방 폰트를 메이 썸네일에도」: 굵은 한 방(FONT.display)과 같은 글꼴, 이미 기본으로 불러 둔다.
  { id: "blackhan", family: "BlackHanSans", file: "fonts/BlackHanSans-Regular.ttf", label: "검은고딕", mood: "굵은 한 방 글씨" },
  // 메이 1/1 「나눔스퀘어라운드 ExtraBold 자막스타일에 추가」 (OFL)
  { id: "nanumround", family: "NanumSquareRoundEB", file: "fonts/nanum-square-round-extrabold.ttf", label: "나눔스퀘어라운드", mood: "둥글고 깔끔한" },
  // 메이 1/2 「아네모네 글자체」: Cafe24 Ohsquare, Copyright (c) 2020 Cafe24, SIL Open Font License 1.1 (글꼴 파일 안에 적힌 조건)
  { id: "anemone", family: "Cafe24Ohsquare", file: "fonts/cafe24-ohsquare.woff", label: "카페24 아네모네", mood: "도톰하고 각진" },
  // Already loaded as the app's variable sans; drawn at weight 600 (SemiBold).
  { id: "pretendard", family: "Pretendard", file: "fonts/PretendardVariable.woff2", label: "프리텐다드", mood: "또렷한 기본 고딕" },
] as const;

export type FontChoiceId = (typeof FONT_CHOICES)[number]["id"];
export const FONT_CHOICE_IDS = FONT_CHOICES.map((f) => f.id) as [FontChoiceId, ...FontChoiceId[]];

export function fontFamilyFor(id: string): string | null {
  return FONT_CHOICES.find((f) => f.id === id)?.family ?? null;
}

/**
 * 두께 바 (메이 12/28 「자막에 두께도 넣어줘」): 굵기 파일이 여러 개인 글꼴만. base = 원래 쓰던 파일의 두께.
 * 다른 두께는 따로 이름을 붙여(가족이름__w300) 불러서, 두께를 안 건드린 영상은 예전 그대로 나온다.
 */
export const FONT_WEIGHTS: Record<string, { base: number; files: { weight: number; file: string }[] }> = {
  gmarket: {
    base: 700,
    files: [
      { weight: 300, file: "fonts/gmarket-sans-light.otf" },
      { weight: 500, file: "fonts/gmarket-sans-medium.otf" },
    ],
  },
  paperlogy: {
    base: 700,
    files: [
      { weight: 300, file: "fonts/paperlogy-3light.ttf" },
      { weight: 400, file: "fonts/paperlogy-4regular.ttf" },
      { weight: 500, file: "fonts/paperlogy-5medium.ttf" },
      { weight: 600, file: "fonts/paperlogy-6semibold.ttf" },
      { weight: 800, file: "fonts/paperlogy-8extrabold.ttf" },
    ],
  },
  // 가변 글꼴이라 파일 없이 두께만 바꾼다
  pretendard: { base: 600, files: [300, 400, 500, 700, 800].map((weight) => ({ weight, file: "" })) },
};

/**
 * 고를 수 있는 두께 (얇은 → 두꺼운).
 * 굵기 파일이 하나뿐인 글꼴도 「두껍게」(브라우저가 굵게 그림, 700)는 된다 (메이 12/28 「두껍게는 넣을 수 있지 않아?」).
 */
export function weightsFor(id: string): number[] {
  const w = FONT_WEIGHTS[id];
  if (w) return [...new Set([w.base, ...w.files.map((f) => f.weight)])].sort((a, b) => a - b);
  return FONT_CHOICES.some((f) => f.id === id) ? [400, 700] : [];
}

/** 파일이 하나뿐인 글꼴인가 (두께 = 숫자만 바꿔 브라우저가 굵게) */
export function singleWeight(id: string): boolean {
  return !FONT_WEIGHTS[id] && FONT_CHOICES.some((f) => f.id === id);
}

/** 두께를 고른 글꼴의 불러올 파일 (없으면 null = 원래 파일 그대로) */
export function weightFile(id: string, weight: number | undefined): { family: string; file: string } | null {
  const w = FONT_WEIGHTS[id];
  if (!w || weight == null || weight === w.base) return null;
  const hit = w.files.find((f) => f.weight === weight);
  const base = FONT_CHOICES.find((f) => f.id === id);
  if (!hit || !hit.file || !base) return null;
  return { family: `${base.family}__w${weight}`, file: hit.file };
}
