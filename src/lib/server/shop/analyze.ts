// 12/28 다시 읽기
import { shopClipSceneSchema, shopRefSchema, type ShopClipScene } from "@/lib/shop/types";
import { SHOP_CATEGORIES } from "@/lib/shop/categories";
import { askImages, askVideo, str, strs } from "./gemini";

/** 경계(초)를 구간 목록으로: 0.1초 스캔으로 잰 화면 전환을 넘기면 제미나이는 내용만 채운다 (ref-video.ts 와 같은 이유). */
function segments(cuts: number[], durationSec: number): Array<[number, number]> {
  const b = [0, ...cuts.filter((t) => t > 0.15 && t < durationSec - 0.15), durationSec];
  return b.slice(0, -1).map((s, i) => [s, b[i + 1]]);
}

function segList(segs: Array<[number, number]>): string {
  return segs.map(([s, e], i) => `${i + 1}. ${s.toFixed(1)}–${e.toFixed(1)}초`).join("\n");
}

/** 키트 ② 레퍼 뜯어보기 — 받아쓰기 + 화면 글자 + 컷 단위 표 + 정보 카드 + 소스 찾기 검색어. */
function refPrompt(segs: Array<[number, number]>, caption: string): string {
  return `이 쇼핑 숏폼(릴스)을 빠짐없이 뜯어봐. 답은 JSON 하나만.
${caption ? `\n게시글 캡션(참고): ${caption.slice(0, 600)}\n` : ""}
컷 구간은 이미 정해져 있어(화면이 바뀌는 순간을 따로 잼). 이 구간마다 정확히 한 줄씩, 같은 순서·같은 개수로 써:
${segList(segs)}

JSON 모양:
{
  "transcript": "나레이션 전문 받아쓰기(들리는 그대로)",
  "screenText": "화면에 나온 글자 전부(자막 말고 덧붙인 큰 글자·가격·제목), 줄바꿈 대신 / ",
  "shots": [ { "t": "0.0–2.2", "scene": "누가 무엇을 어떤 동작으로(화면)", "line": "이 구간 대본 줄", "role": "후킹|문제|과정|결과|CTA 중 하나", "screenText": "이 구간 화면 글자" } ],
  "info": {
    "product": "제품 이름(일반 이름, 예: 이동식 슬라이딩 렌지대)",
    "category": "${SHOP_CATEGORIES.join("|")} 중 하나",
    "merits": ["장점 목록(레퍼가 말한 것)"],
    "price": "레퍼가 말한 가격·할인(없으면 빈칸)",
    "facts": ["레퍼에서 확인되는 사실(크기·구성·사용법)"],
    "hero": "핵심 소구점 1개 — 레퍼가 가장 앞세운 것",
    "diff": "이 제품만의 차별점 1줄 — 그 제품군 누구나 가진 장점 말고 이걸 살 이유",
    "tone": "말투 한 줄 (예: 친근한 주부 꿀팁 공유 구어체)"
  },
  "brand": ["상자·포장·제품에 찍힌 브랜드·제품 이름 글자를 원래 글자 그대로(예: WHATEVER, 阿拉比卡冻干咖啡块) — 없으면 빈 목록"],
  "capBands": [[0.36, 0.44]],
  "keywords": {
    "en": ["틱톡·유튜브 검색어 4개 — 영어, 색·재질·모양 낱말(예: white sliding microwave stand rack)"],
    "ko": ["한국어 검색어 3개"],
    "zh": ["더우인·샤오홍슈 검색어 4개 — 중국어 간체, 색·재질·모양 낱말(예: 白色抽拉式厨房置物架)"]
  }
}

규칙:
- 검색어는 대사 낱말이 아니라 화면 속 제품의 모양·재질·쓰임으로 쓴다(같은 상품의 해외 영상을 찾기 위해).
- 검색어에는 레퍼 제품의 색·재질·모양을 꼭 넣는다(예: 黄色 硅胶 行李箱轮套, yellow silicone luggage wheel cover). 종류 이름만 넣으면 비슷한 다른 제품만 나온다(메이 12/28: "캐리어 바퀴 커버"로는 파란 링·비닐 커버만 나오고, "노란색"을 넣자 원본이 나옴). 색이 여러 개면 가장 많이 나오는 색.
- capBands: 레퍼가 덧씌운 자막·워터마크·로고가 있는 가로 띠의 위치(화면 높이 비율 0~1, [위, 아래]). 자막 줄이 여러 높이에 나오면 띠 여러 개. 제품 위에 찍힌 글자는 넣지 않는다.
- zh·en 검색어 첫 번째는 brand 글자를 넣은 검색어(브랜드가 보이면).
- zh 검색어 하나는 중국 판매자·사용자가 이 제품을 흔히 부르는 이름(별명)으로 쓴다(예: 蝴蝶躺椅, 懒人沙发). 모양만 풀어 쓴 긴 말로는 원본이 잘 안 나온다(메이 12/28 소파: "黑色可调节翅膀沙发椅"로는 못 찾고 "蝴蝶躺椅"·"DS102躺椅"로 찾음). 유명 디자인을 따라 만든 제품이면 원래 디자인·모델 이름 검색어도 하나(확실할 때만).
- role: 첫 장면은 후킹. 제품을 쓰는 동작·바뀌는 순간은 과정, 깨끗해진·완성된 모습은 결과, 댓글·링크 요청은 CTA.
- 모두 한국어(검색어 en·zh 만 그 나라 말).`;
}

export async function analyzeShopRef(
  geminiKey: string,
  video: Blob,
  cuts: number[],
  durationSec: number,
  caption = "",
) {
  const segs = segments(cuts, durationSec);
  const answer = await askVideo(geminiKey, video, refPrompt(segs, caption), { durationSec, thinking: "medium", label: "shop-ref" });
  // 메이 12/29 웹 「컷이 하나도 분석이 안 됐는데」: 제미나이가 { ... } 대신 [ { ... } ] 로 감싸 보내면 모든 칸이 빈 채로 저장됐다 → 풀어서 읽는다
  const raw = (Array.isArray(answer.list) && answer.list.length && typeof answer.list[0] === "object" ? answer.list[0] : answer) as Record<string, unknown>;
  if (!str(raw.transcript, 10) && !(Array.isArray(raw.shots) && raw.shots.length) && !str((raw.info as Record<string, unknown> | undefined)?.product, 10)) {
    throw new Error("레퍼 영상을 읽었는데 내용이 비어서 왔어요. \"받아서 분석\"을 한 번 더 눌러 주세요.");
  }
  const shots = (Array.isArray(raw.shots) ? raw.shots : []).slice(0, 40).map((s: Record<string, unknown>, i) => ({
    t: i < segs.length ? `${segs[i][0].toFixed(1)}–${segs[i][1].toFixed(1)}` : str(s.t, 20),
    scene: str(s.scene, 200),
    line: str(s.line, 160),
    role: str(s.role, 20),
    screenText: str(s.screenText, 120),
  }));
  const info = (raw.info ?? {}) as Record<string, unknown>;
  const kw = (raw.keywords ?? {}) as Record<string, unknown>;
  const category = str(info.category, 20);
  return shopRefSchema.parse({
    transcript: str(raw.transcript, 2000),
    screenText: str(raw.screenText, 1000),
    shots,
    info: {
      product: str(info.product, 80),
      category: (SHOP_CATEGORIES as readonly string[]).includes(category) ? category : "생활잡화",
      merits: strs(info.merits, 80, 10),
      price: str(info.price, 60),
      facts: strs(info.facts, 100, 10),
      hero: str(info.hero, 120),
      diff: str(info.diff, 120),
      tone: str(info.tone, 120),
    },
    keywords: { en: strs(kw.en, 80, 6), ko: strs(kw.ko, 80, 6), zh: strs(kw.zh, 80, 6) },
    brand: strs(raw.brand, 60, 6),
    capBands: (Array.isArray(raw.capBands) ? raw.capBands : [])
      .filter((b): b is [number, number] => Array.isArray(b) && b.length === 2 && b.every((v) => typeof v === "number"))
      .map(([a, b]) => [Math.max(0, Math.min(a, b) - 0.05), Math.min(1, Math.max(a, b) + 0.05)] as [number, number])
      .slice(0, 4),
    durationSec,
    analyzedAt: new Date().toISOString(),
  });
}

/** 키트 ⑥ 소스 장면 시트를 눈으로 거르던 일: 장면마다 설명 + 쓸 수 없는 것(다른 상품·한국어 글자·큰 글자 상자) 표시. */
function splitPrompt(segs: Array<[number, number]>, product: string, refScenes: string): string {
  return `이 영상은 쇼핑 숏폼 재료(소스)야. 우리가 파는 제품: "${product}".
${refScenes ? `우리 제품이 나오는 레퍼 장면(참고):\n${refScenes}\n` : ""}
장면 구간은 이미 정해져 있어(화면 전환을 따로 잼). 구간마다 정확히 한 줄씩, 같은 순서·같은 개수로 써:
${segList(segs)}

JSON 모양:
{ "scenes": [ { "desc": "누가 무엇을 어떤 동작으로 — 한 줄", "shot": "클로즈업|미디엄|풀|사용", "same": true, "exclude": "", "text": false, "korean": false, "boxes": [[x, y, w, h]] } ] }

- same: 우리 제품과 같은 종류·같은 모양이면 true. 다른 상품·다른 방식이면 false.
- exclude: 쓰면 안 되는 이유가 있으면 짧게(다른 상품 · 빈 화면 · 큰 글자 상자 · 스티커·CG 홍보 그래픽 · 정지 사진(움직임 없는 사진을 천천히 확대만 함) · 화면 분할(두 화면을 위아래·옆으로 붙임) · 사람 얼굴이 크게 나옴 · 카메라 보고 말하는 사람 · 상자·포장만 들고 설명), 쓸 수 있으면 빈칸. 쇼핑 숏폼은 손과 제품 위주로 쓴다 — 얼굴이 작게 스치거나 손만 나오면 괜찮다. 제품으로 마시거나 먹는 모습은 제품을 쓰는 장면이라 얼굴이 나와도 빼지 않는다.
- 실제 카메라로 찍은 장면만 쓴다: 3D 렌더·제품 광고 그래픽(흰색·단색 배경에 제품만 떠 있거나 돌아가거나 미끄러져 들어감, 사람 손 없음, 제조사 홍보 영상 화면)은 exclude 를 "CG 홍보 그래픽"으로. 실제로 찍은 장면에 가게·채널 로고나 워터마크가 구석에 붙은 것만으로는 빼지 않는다(text: true).
- text: 원본에 덧씌운 글자·자막·워터마크가 보이면 true. korean: 그 글자가 한국어면 true.
- boxes: 덧씌운 글자 자리(화면 비율 0~1, 왼쪽 위 x,y + 너비 w, 높이 h). 없으면 [].
- 모두 한국어.`;
}

/** 장면 조각 사진(조각마다 처음·가운데·끝)을 보고 쓰게 한다 — 영상째보다 시간이 정확하다(12/27). */
function framesPrompt(n: number, product: string, refScenes: string): string {
  return splitPrompt([], product, refScenes)
    .replace(/장면 구간은 이미 정해져 있어[\s\S]*?\n\nJSON 모양:/, `위에 「장면 1」~「장면 ${n}」 조각마다 사진이 처음·가운데·끝 순서로 있어. 조각마다 정확히 한 줄씩, 같은 순서·같은 개수(${n}개)로 써.
desc 는 그 사진들에 실제로 보이는 것만 — 처음→끝 사이에 바뀌는 동작(넣기·붓기·녹기·흔들기·자르기)을 동사로 정확히. 사진에 없는 동작을 지어내지 않는다.

JSON 모양:`);
}

export async function splitShopSource(
  geminiKey: string,
  video: Blob,
  cuts: number[],
  durationSec: number,
  product: string,
  refScenes: string,
  shots?: { pieces: Array<[number, number]>; frames: string[][] },
  /** 문제 장면용 영상이면 찾는 문제 모습 (다른 상품이어도 된다) */
  problem?: string,
): Promise<ShopClipScene[]> {
  const adapt = (prompt: string) =>
    problem
      ? prompt
          .replace(/이 영상은 쇼핑 숏폼 재료\(소스\)야\. 우리가 파는 제품: "[^"]*"\./, `이 영상은 쇼핑 숏폼의 「문제 장면」 재료야. 우리 제품이 아니라 기존 제품·방법의 불편을 보여 줄 장면을 고른다. 찾는 문제 모습: "${problem}".`)
          .replace(/우리 제품이 나오는 레퍼 장면\(참고\):\n[\s\S]*?\n(?=\n|장면|위에)/, "")
          .replace(/- same: [^\n]*/, "- same: 그 문제 모습(예: 가루가 안 녹음·뭉침·가라앉음·흐린 색)이 화면에 실제로 보이면 true, 안 보이면 false. 다른 브랜드·다른 상품이어도 괜찮다.")
          .replace("쓰면 안 되는 이유가 있으면 짧게(다른 상품 · ", "쓰면 안 되는 이유가 있으면 짧게(브랜드 로고·상표가 크게 보임 · ")
      : prompt;
  // 너무 짧은 조각(0.4초 아래)은 앞 장면에 붙인다 — 컷 최소 0.7~0.9초라 혼자 쓸 일이 없다.
  const segs = shots?.pieces.length
    ? shots.pieces.slice(0, 40)
    : segments(cuts, durationSec).reduce<Array<[number, number]>>((acc, seg) => {
        const last = acc[acc.length - 1];
        if (last && seg[1] - seg[0] < 0.4) last[1] = seg[1];
        else acc.push([...seg]);
        return acc;
      }, []).slice(0, 40);
  const raw = shots?.pieces.length
    ? await askImages(
        geminiKey,
        segs.flatMap(([a, b], i) => [{ text: `장면 ${i + 1} (${a.toFixed(1)}–${b.toFixed(1)}초):` }, ...(shots.frames[i] ?? []).slice(0, 3).map((jpeg) => ({ jpeg }))]),
        adapt(framesPrompt(segs.length, product, refScenes)),
      )
    : await askVideo(geminiKey, video, adapt(splitPrompt(segs, product, refScenes)), { durationSec, label: "shop-source" });
  const answers = (Array.isArray(raw.scenes) ? raw.scenes : Array.isArray(raw.list) ? raw.list : []) as Record<string, unknown>[];
  return segs.map(([start, end], i) => {
    const a = answers[i] ?? {};
    const korean = a.korean === true;
    const exclude = a.same === false ? (problem ? "문제 모습이 안 보여요" : "다른 상품 같아요") : str(a.exclude, 60) || (korean ? "한국어 글자" : "");
    const boxes = (Array.isArray(a.boxes) ? a.boxes : [])
      .filter((b): b is number[] => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number"))
      .map((b) => b.map((n) => Math.min(1, Math.max(0, n))) as [number, number, number, number])
      .slice(0, 6);
    return shopClipSceneSchema.parse({
      id: `s${i + 1}`,
      start: Math.round(start * 100) / 100,
      end: Math.round(end * 100) / 100,
      desc: str(a.desc, 200),
      shot: str(a.shot, 20),
      ...(exclude ? { excluded: exclude } : {}),
      ...(a.text === true ? { hasText: true } : {}),
      ...(korean ? { korean: true } : {}),
      ...(boxes.length ? { textBoxes: boxes } : {}),
    });
  });
}
