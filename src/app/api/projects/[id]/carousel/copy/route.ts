import { z } from "zod";
import { CAROUSEL_LINE_MAX, lowestPriceHook, twoLines } from "@/lib/carousel";
import { BadRequestError, route } from "@/lib/server/http";
import { callProvider, extractJson, hasLlm, scriptSettings } from "@/lib/server/llm";
import { getProject, getSettings, updateProject } from "@/lib/server/store";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 캐러셀 문구 A·B·C (메이 12/22 황토방 테스트에서 고른 문구들이 기준).
 * 통과한 예: 「한겨울엔 무조건 여기 / 1박 10만원대 황토방」「통나무 사우나가 무료인데 / 1시간 우리끼리만 써요」
 * 「아궁이 땐 아랫목에 누우면 / 진심 일어나기 싫어요」「11만원대 방은 빨리 빠지니까 / 날짜부터 먼저 확인해 보세요」.
 * 떨어진 예: 「이번 겨울 놓치지 마세요」「저장해 두고 꼭 가 보세요」 — 유형이 아니라 숫자·이유 없는 뻔한 문장이라서.
 */
const SYSTEM = `너는 인스타그램 여행 캐러셀(여러 장 사진 게시물) 문구를 쓰는 카피라이터다. 장마다 사진 위에 올라갈 2줄 문구 후보 3개(A·B·C)를 쓴다.
규칙:
- 한 장 = 2줄. 표지는 한 줄 ${CAROUSEL_LINE_MAX.cover}자 이내, 나머지는 한 줄 ${CAROUSEL_LINE_MAX.body}자 이내. 첫 줄이 둘째 줄보다 너무 길지 않게.
- 글자 수에 맞추려고 말을 깎지 않는다(메이 12/22: 「날짜 보세요」는 어색 → 「날짜부터 확인해 보세요」). 동사·조사를 빼서 줄이지 말고, 길면 내용을 덜어서 맞춘다. 「~체크해요」「~보세요」만 덩그러니 같은 잘린 말투 금지.
- 친근한 해요체 구어(「~써요」「~싫어요」「~보세요」). 「바다멍 때리기 딱 좋아」「불멍까지 완벽해」 같은 혼잣말·감탄 끝맺음도 좋다(메이 12/22). 읽는 사람에게 시키는 반말(「~가 봐」「~해」)만 피한다. 기본은 담백한 구어(「야외 자쿠지 앉아 / 파도 소리 들으면 힐링」처럼 장면이 그려지는 말). 「진심」「레전드」「미쳤어요」「찐」「ㅠㅠ」「역대급」 같은 요즘 말은 양념으로만 — 한 장의 후보 3개 중 많아야 1개, 캐러셀 전체에서도 몇 번만(메이 12/22: 처음 담백한 문구가 좋고, 요즘 말이 장마다 붙으면 「너무 남발」). 한 문구에 요즘 말을 두 개 이상 겹치지 않는다. 광고·안내문 말투(「~를 제공합니다」「~이 마련되어 있어요」) 금지.
- 장마다 photo(사진 이름)에 보이는 것만 말한다. 사진에 없는 다른 시설로 바꾸지 않는다. 그 사진의 핵심 소구점 한 가지만. 구체적인 숫자·이유·장면을 넣는다(「1시간 우리끼리만」「아궁이 땐 아랫목」). 숫자·이유 없는 뻔한 말(「놓치지 마세요」「꼭 저장」만 덩그러니)은 쓰지 않는다.
- 표지: 릴스 대본의 핵심 소구점(coreAppeal)을 그대로 살린다. 캐러셀은 같은 숙소의 같은 이야기라 표지 후킹이 릴스와 달라지면 안 된다. coreAppeal 의 숫자·핵심 낱말(예: 「1700억」「동남아 야외 스파」)을 모든 후보에 넣고, 말만 조금씩 바꾼다. 다른 소구점(가격 등)으로 바꾸지 않는다.
- 가격: priceHook 이 주어졌을 때만, 그 값 그대로 쓴다(바꾸거나 더 싸게 쓰지 않는다). 없으면 가격을 쓰지 않는다.
- 본문 장: 릴스 대본(script)의 소구점 순서와 표현을 따른다.
- 마지막 장: 후보 3개를 서로 다른 유형으로 쓴다 (메이 12/22 「마지막 문구는 왜 긴박 유형만 있냐」).
  A = 행동 유도(날짜 확인·예약 서두르기): 숫자나 이유를 붙인다(「11만원대 방은 빨리 빠지니까 / 날짜부터 먼저 확인해 보세요」).
  B = 공감·장면 마무리: 누구와 어떤 순간에 딱인지 구체적으로(「아이들 잠든 밤 / 둘이 노천탕에서 별 보기」).
  C = 함께 갈 사람 떠올리게 하기(태그·공유·저장 유도): 왜 그 사람인지 이유를 붙인다(「온천 좋아하는 엄마 / 이번 주말에 모시고 가요」).
  세 유형 모두 숫자·이유·장면 없이 뻔한 말(「놓치지 마세요」「꼭 저장」만)은 쓰지 않는다.
- 숙소 이름·시·군·산 같은 지명은 쓰지 않는다. 주어진 정보에 없는 시설·가격·무료·수치는 쓰지 않는다.
반드시 이 JSON만 출력: {"slides":[{"id":"...","options":[["1줄","2줄"],["1줄","2줄"],["1줄","2줄"]]}]}`;

const outSchema = z.object({
  slides: z.array(z.object({ id: z.string(), options: z.array(z.array(z.string()).min(1).max(3)).min(1).max(3) })),
});

export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id } = await params;
  // 메이 12/22 「AI 문구 다시 쓰기」: slideId 가 오면 그 장만 새 후보로 (이전 후보와 겹치지 않게)
  const body = (await request.json().catch(() => ({}))) as { slideId?: string };
  const only = typeof body.slideId === "string" ? body.slideId : null;
  const [project, settings] = await Promise.all([getProject(id), getSettings()]);
  if (!project.carousel.slides.length) throw new BadRequestError("캐러셀 장이 없어요.");
  if (only && !project.carousel.slides.some((s) => s.id === only)) throw new BadRequestError("그 장을 찾지 못했어요.");
  if (!hasLlm(settings)) throw new BadRequestError("설정에서 AI 키를 넣어 주세요.");
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const p = project.product;
  const hook = project.scenes.find((s) => s.kind === "hook") ?? project.scenes[0];
  const scriptText = project.scenes.map((s) => `${s.caption} ${s.narration}`).join(" ");
  const scriptTalksPrice = /\d\s*만\s*원|1박|가격|원대/.test(scriptText);
  // 표지 A 는 릴스 훅 자막 그대로 (핵심 소구점 고정)
  const hookLines = hook?.caption ? twoLines(hook.caption, CAROUSEL_LINE_MAX.cover) : [];
  const user = JSON.stringify({
    product: {
      stayType: p.stayType,
      price: p.priceText,
      // 가격 후킹은 릴스 대본이 가격을 내세울 때만 (메이 12/22 「1700억으로 잡아 놓고 왜 캐러셀은 1박 100만원이야」)
      priceHook: scriptTalksPrice ? lowestPriceHook(p.priceText) : null,
      features: p.features,
      target: p.target,
      occasion: p.occasion,
      factsAndReviews: p.notes.slice(0, 1500),
      neverShow: [p.name, p.region].filter(Boolean),
      referenceScript: p.refScript.slice(0, 800),
    },
    coreAppeal: hook ? { caption: hook.caption, narration: hook.narration } : null,
    script: project.scenes.map((s) => s.narration).filter(Boolean),
    slides: project.carousel.slides
      .map((s, i, all) => ({
        id: s.id,
        role: s.cover ? "cover" : i === all.length - 1 ? "ending" : "body",
        photo: s.assetId ? assets.get(s.assetId)?.label ?? "" : "",
        current: s.lines.join(" / "),
      })),
  });
  // 메이 12/22 「딱 좋아·완벽해 같은 끝맺음 괜찮은데 왜 빼냐」: 반말 거르기는 하지 않는다.
  const clean = (lines: string[]) => lines.map((l) => l.trim().slice(0, 30)).filter(Boolean).slice(0, 3);
  const raw = await callProvider(scriptSettings(settings), SYSTEM, user, true);
  const parsed = outSchema.parse(extractJson(raw));
  const byId = new Map(parsed.slides.map((s) => [s.id, s.options.map(clean).filter((o) => o.length)]));
  const updated = await updateProject(id, (prev) => ({
    ...prev,
    carousel: {
      ...prev.carousel,
      slides: prev.carousel.slides.map((s) => {
        // 메이 12/22 「처음 문구는 괜찮은데 다시 쓰기는 별로」: 다시 쓰기도 처음과 똑같이 전체 장을 보고 쓰게 하고(한 장만
        // 보여 주며 「겹치지 않게」를 시키면 억지 표현이 나왔다), 결과는 그 장에만 넣는다.
        if (only && s.id !== only) return s;
        if (!byId.has(s.id)) return s;
        let options = byId.get(s.id)!;
        if (s.cover && hookLines.length) {
          const same = (o: string[]) => o.join("\n") === hookLines.join("\n");
          options = [hookLines, ...options.filter((o) => !same(o))].slice(0, 3);
        }
        return { ...s, options };
      }),
    },
  }));
  return Response.json({ project: updated });
});
