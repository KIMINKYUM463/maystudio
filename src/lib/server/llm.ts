import { CLAUDE_STYLE_POLISH_PROMPT, CLAUDE_STYLE_SYSTEM_PROMPT, dropHonorific } from "../script/claude-style-prompt";
import { z } from "zod";
import { MAX_HASHTAGS, normalizeTag } from "../script/copy";
import type { TextOverride } from "../script/generator";
import {
  buildMayUserPrompt,
  fixTourWords,
  isTourProduct,
  cleanScript,
  distributeScript,
  MAY_MAX_CHARS,
  MAY_SHORTEN_PROMPT,
  MAY_NO_FREE_PROMPT,
  MAY_CONNECT_PROMPT,
  choppySentences,
  scriptChars,
} from "../script/may-prompt";
import type { Project, Scene, Settings } from "../types";

const llmOutputSchema = z.object({
  scenes: z
    .array(
      z.object({
        id: z.string(),
        caption: z.string().optional(),
        subCaption: z.string().optional(),
        narration: z.string().optional(),
      }),
    )
    .min(1),
  hashtags: z.array(z.string()).optional(),
});

/** `drop`: scene ids left without a line by a short one-paragraph script (removed by the caller). */
export type LlmResult = { overrides: Record<string, TextOverride>; hashtags: string[]; drop?: string[] };

const SYSTEM_PROMPT = `너는 인스타그램 여행쇼츠(숙소 제휴 릴스) 전문 카피라이터다. 숙소를 고르고 결제하는 30~50대 여성이 "여기 가고 싶다", "여기 어디지?" 하고 댓글을 남기게 만든다.
여행쇼츠는 '필요'가 아니라 '로망'을 판다. 대본은 18~25초, 5단계다: hook(후킹) → feature(소구점) → romance(로망) → outro(덤·여운) → cta(댓글 키워드).
규칙:
- 숙소 이름은 자막·나레이션 어디에도 쓰지 않는다. 궁금해야 댓글이 달린다.
- hook: 숙소 소개("어디에 있는 이런 숙소예요")로 시작하지 않는다. 보는 사람의 상황이나 예상 밖의 한 가지로 시작한다. 조건형("아이랑 겨울 온천은 무조건 여기 가세요"), 대조형("한옥인데 노천탕에 진심인 곳"), 궁금증형, 공감형, 숫자형("서울에서 1시간, 눈 오는 노천탕"), 반전형, 이야기형, 귀띔형 중 hookAngle에 맞춘다. 2줄 이내(줄바꿈은 \\n), 한 줄 12자 내외.
- feature: 이 숙소에만 있는 소구점 한 가지를 14자 이내로. 시설을 나열하지 않는다.
- romance: 특징 → 좋은 점 → 그 자리에 있는 장면(FAB)으로 바꾼 로망 문장 하나. 예: 객실 전용 노천탕 → "눈치 볼 사람 없이 둘이 김 오르는 물에 앉아 있으면 시간 가는 줄 몰라요". 제작자가 직접 다녀온 척하는 후기체("제가 가봤는데")는 쓰지 않는다.
- outro: 덤(부가 혜택)과 감정으로 마무리. subCaption은 덤 요약.
- cta: caption에 댓글 키워드를 반드시 작은따옴표로 감싸 넣는다. 예: 정보는 댓글에\\n'쉼' 남겨주세요
- notes(리뷰·자주 묻는 질문)에 나온 걱정("아이랑 가도 돼요?")에 미리 답하면 좋다.
- 모든 문장은 제공된 정보에서 확인되는 사실 위에 쓴다. 없는 시설·가격·수치·최저가·100% 같은 과장은 금지.
- narration은 친근한 존댓말 구어체, 장면당 40자 이내.
- hashtags는 # 없이 최대 ${MAX_HASHTAGS}개, 지역/숙소유형/타깃 중심.
반드시 다음 JSON만 출력: {"scenes":[{"id":"...","caption":"...","subCaption":"...","narration":"..."}],"hashtags":["..."]}`;

export function buildUserPrompt(project: Project, scenes: Scene[]): string {
  const labels = new Map(project.assets.map((a) => [a.id, a.label]));
  const p = project.product;
  return JSON.stringify(
    {
      product: {
        nameNeverShowInVideo: p.name,
        stayType: p.stayType,
        region: p.region,
        access: p.access,
        occasion: p.occasion,
        price: p.priceText,
        originalPrice: p.originalPriceText,
        rating: p.rating,
        features: p.features,
        target: p.target,
        notes: p.notes.slice(0, 1500),
        visited: p.visited,
      },
      template: project.style.template,
      hookAngle: project.hookAngle,
      commentKeyword: project.copy.commentKeyword,
      scenes: scenes.map((s) => ({
        id: s.id,
        kind: s.kind,
        photoLabel: s.assetId ? labels.get(s.assetId) ?? "" : "",
        draftCaption: s.caption,
        draftNarration: s.narration,
      })),
    },
    null,
    2,
  );
}

/** Pulls the first JSON object out of a model reply (some wrap it in prose or fences). */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI 응답에서 JSON을 찾지 못했습니다.");
  return JSON.parse(text.slice(start, end + 1));
}

async function postJson(url: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const body = await res.text();
    // 429 원인(free_tier·limit: 0)은 300자 뒤에 나와서 잘린다 → 표시만 붙여 둔다 (메이 12/20)
    const detail = body.slice(0, 300) + (/free_tier|limit: 0\b/i.test(body) ? " [free_tier]" : "");
    throw new Error(`AI 호출 실패 (${res.status}): ${detail}`);
  }
  return res.json();
}

/** `json`: ask for a JSON object (scene rewrite); off for plain-text scripts. */
/**
 * The provider actually used: the one picked in settings if its key is there, otherwise the first one with a key.
 * Students put a key in but left "대본 AI" on "none", so every script came out as the template (메이 2026-12-10).
 */
export function activeProvider(settings: Settings): Settings["llmProvider"] {
  const keys = { openai: settings.openaiKey, anthropic: settings.anthropicKey, gemini: settings.geminiKey } as const;
  if (settings.llmProvider !== "none" && keys[settings.llmProvider]) return settings.llmProvider;
  return (["gemini", "openai", "anthropic"] as const).find((p) => keys[p]) ?? "none";
}

/**
 * 대본은 가장 좋은 모델로 고정 (메이 2026-12-10 「대본이 중요」). 제미나이는 3.1 Pro: 4-carbon·4-neon은 한 번에 약 100초라 너무 느리고 계절(「봄」)·숫자(23,125원)도 틀려서 뺌, 4-argon은 새 사용자 막힘. 설정의 모델은 사진 분류·매칭 같은 다른 일에 쓰고,
 * 대본 쓰기·다듬기만 이 모델로 부른다. MAYSTUDIO_SCRIPT_MODEL_* env 로 바꿀 수 있다.
 */
export const SCRIPT_MODELS = {
  gemini: process.env.MAYSTUDIO_SCRIPT_MODEL_GEMINI ?? "gemini-3.1-pro-preview",
  anthropic: process.env.MAYSTUDIO_SCRIPT_MODEL_ANTHROPIC ?? "claude-opus-5-5",
  openai: process.env.MAYSTUDIO_SCRIPT_MODEL_OPENAI ?? "gpt-5",
} as const;

/** Settings with the provider's top model for script writing. */
export function scriptSettings(settings: Settings): ScriptSettings {
  return {
    ...settings,
    geminiModel: SCRIPT_MODELS.gemini,
    anthropicModel: SCRIPT_MODELS.anthropic,
    openaiModel: SCRIPT_MODELS.openai,
    // 메이 12/26: 메이 설치판(.env.local MAYSTUDIO_CLAUDE_CODE=1)은 대본을 이 컴퓨터의 Claude Code로 — 실패하면 다음 시도가 원래 AI
    ...(process.env.MAYSTUDIO_CLAUDE_CODE === "1" ? { viaClaudeCode: true } : {}),
  };
}

/** Script calls may go to the local Claude Code instead of an API (메이 설치판만). */
export type ScriptSettings = Settings & { viaClaudeCode?: boolean };

export async function callProvider(settings: ScriptSettings, system: string, user: string, json = true): Promise<string> {
  if (settings.viaClaudeCode) {
    const { callClaudeCode } = await import("./claude-code");
    const started = Date.now();
    const text = await callClaudeCode(system, json ? `${user}\n\n(Answer with one JSON object only, no other text.)` : user);
    console.info(`[script] Claude Code ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return json ? text.replace(/^```(?:json)?\s*|\s*```$/g, "") : text;
  }
  switch (activeProvider(settings)) {
    case "openai": {
      const data = (await postJson(
        "https://api.openai.com/v1/chat/completions",
        {
          model: settings.openaiModel,
          // Reasoning models (gpt-5*, o*) default to long thinking and blew the timeout on a 6-scene script.
          ...(/^(gpt-5|o\d)/.test(settings.openaiModel) ? { reasoning_effort: "low" } : {}),
          ...(json ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        },
        { Authorization: `Bearer ${settings.openaiKey}` },
      )) as { choices?: Array<{ message?: { content?: string } }> };
      return data.choices?.[0]?.message?.content ?? "";
    }
    case "anthropic": {
      const data = (await postJson(
        "https://api.anthropic.com/v1/messages",
        // 메이 12/26 웹 주렁주렁: Opus 5.5는 생각이 늘 켜져 있고 그 토큰도 max_tokens에 들어간다 — 2000이면 대본이 「카피바」에서 끊겼다
        { model: settings.anthropicModel, max_tokens: 16000, system, messages: [{ role: "user", content: user }] },
        // 메이 12/26: 웹사이트판은 이 코드가 브라우저 안에서 돈다 — 이 표시가 없으면 Anthropic이 브라우저 요청을 막는다(사전 확인 400)
        { "x-api-key": settings.anthropicKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      )) as { stop_reason?: string; content?: Array<{ type: string; text?: string }> };
      // 끊긴 답·거절은 대본으로 쓰지 않는다(다음 시도·설정 AI로 넘어감)
      if (data.stop_reason === "max_tokens") throw new Error("Claude 답이 길이 제한에서 끊겼어요.");
      if (data.stop_reason === "refusal") throw new Error("Claude가 이 요청을 거절했어요.");
      return data.content?.filter((c) => c.type === "text").map((c) => c.text ?? "").join("") ?? "";
    }
    case "gemini": {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.geminiModel)}:generateContent`;
      const data = (await postJson(
        url,
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          ...(json ? { generationConfig: { responseMimeType: "application/json" } } : {}),
        },
        { "x-goog-api-key": settings.geminiKey },
      )) as {
        candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        promptFeedback?: { blockReason?: string };
      };
      const cand = data.candidates?.[0];
      const text = cand?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
      // Gemini sometimes answers 200 with no text (busy preview model, safety, token cut) — say why, so the caller retries.
      if (!text.trim()) throw new Error(`빈 답 (${data.promptFeedback?.blockReason ?? cand?.finishReason ?? "이유 없음"})`);
      return text;
    }
    case "none":
      throw new Error("AI 제공자가 설정되지 않았습니다.");
  }
}

export function hasLlm(settings: Settings): boolean {
  return activeProvider(settings) !== "none";
}

/** `hiddenName`: the stay name, which must not leak into the video (kit rule 1). */
/** Removes unsupported size words and stray trailing particles ("좋아요,고로") from AI narration. */
export function dropBanned(text: string | undefined): string | undefined {
  if (!text) return text;
  // Only the broken ",고로" tail; a normal connective ending ("놀기 좋고") must stay.
  return text
    .replace(/넉넉한\s*/g, "")
    .replace(/,\s*고로$/, "")
    // Models conjugate ㅎ-irregulars wrong ("그렇는데"); spoken aloud it sounds broken.
    .replace(/(그|이|저)렇는데/g, "$1런데")
    .replace(/(그|이|저)렇은/g, "$1런")
    .trim();
}

export function parseLlmOutput(raw: unknown, keyword: string, hiddenName = ""): LlmResult {
  const parsed = llmOutputSchema.parse(raw);
  const name = hiddenName.trim();
  const clean = (text: string | undefined) => (text && name && text.includes(name) ? undefined : text);
  const overrides: Record<string, TextOverride> = {};
  for (const scene of parsed.scenes) {
    const caption = clean(scene.caption?.replace(/\\n/g, "\n"));
    // Narration is spoken and re-chunked into subtitles; line breaks the model adds would split chunks oddly.
    // Words the prompt bans but models still slip in ("넉넉한" sizes nobody measured), plus odd trailing particles.
    const narration = clean(dropBanned(scene.narration?.replace(/\\n|\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim()));
    const subCaption = clean(scene.subCaption);
    // The CTA must keep the comment keyword or the DM automation won't match.
    if (scene.id === "cta" && caption && !caption.includes(`'${keyword}'`)) {
      overrides[scene.id] = { narration };
      continue;
    }
    overrides[scene.id] = { caption, subCaption, narration };
  }
  const hashtags = [...new Set((parsed.hashtags ?? []).map(normalizeTag).filter(Boolean))].slice(0, MAX_HASHTAGS);
  return { overrides, hashtags };
}

/**
 * 메이 강사님 대본 (review template): one paragraph from her prompt, one read-aloud polish, one shorten
 * pass when it runs past 125 characters, then laid over the scenes sentence by sentence.
 */
async function writeMayScript(project: Project, scenes: Scene[], settings: Settings): Promise<LlmResult> {
  // 메이 2026-12-10: 클로드 대본 노트 구조 하나만 (훅 스타일 15개 공식 대신)
  // Top model first; if the account can't use it (not enabled, quota), the settings model writes instead.
  // 메이 12/13 수강생 「대본에서 넘어가질 못해요」: the preview model sometimes returns an empty answer, and one try
  // ended the click with an error. Top model twice, then the settings model, before giving up.
  const ask = async (user: string) => {
    let last: unknown = null;
    const tries = [scriptSettings(settings), scriptSettings(settings), settings];
    for (const [i, s] of tries.entries()) {
      if (i > 0) {
        // 메이 12/13 「주말에 대본이 안 돼요」: three tries back to back all hit the same busy moment. Wait a little between them.
        // Not busy (no access to the top model, wrong key, safety) → the same model again won't help; go straight to the settings model.
        if (isBusyError(last)) await sleep(llmRetry.waitsMs[i - 1] ?? 0);
        else if (i < tries.length - 1) continue;
      }
      try {
        const text = cleanScript(await callProvider(s, CLAUDE_STYLE_SYSTEM_PROMPT, user, false));
        if (text) return text;
        last = new Error("빈 답");
      } catch (error) {
        last = error;
        console.error("[script] try failed, trying again", error);
      }
    }
    throw last instanceof Error ? last : new Error("AI가 대본을 돌려주지 않았습니다.");
  };
  // 메이 12/18 「우리 대본엔 저장해두세요가 있는데 왜 하나도 없어?」: 클로드 노트는 6편 중 2편을 이유 붙인 저장 권유로 끝낸다.
  // 사이트는 한 번에 1편이라 비율이 사라졌다 → 약 3편 중 1편은 저장 권유로 끝내라고 지시한다.
  const endWithSave = scriptEnding.saveRate > Math.random();
  const savePrompt = endWithSave ? `\n\n${MAY_SAVE_ENDING}` : "";
  let script = await ask(buildMayUserPrompt(project) + savePrompt).catch((error) => {
    throw new Error(`AI가 대본을 돌려주지 않았습니다. (${error instanceof Error ? error.message : String(error)})`);
  });
  const keepEnd = endWithSave ? " 끝 문장의 「저장해 두세요」는 그대로 둬." : "";
  const polished = await ask(`${CLAUDE_STYLE_POLISH_PROMPT}${keepEnd}

${script}`).catch(() => "");
  if (polished) script = polished;
  // 메이 12/22 「장소 섞이는 것까지 손봐」: 규칙만으론 「온돌에 앉아 족욕」처럼 칸이 섞여 나와서, 레퍼런스가 있으면 한 번 대조해 고친다.
  const refText = (project.product.refScript ?? "").trim();
  if (refText) {
    const checked = await ask(`${MAY_PLACE_CHECK_PROMPT}${keepEnd}

[레퍼런스 받아쓰기]
${refText.slice(0, 1500)}

[숙소 정보 메모]
${project.product.notes.slice(0, 1500)}

[대본]
${script}`).catch(() => "");
    if (checked && scriptChars(checked) >= scriptChars(script) * 0.7) script = checked;
  }
  // 메이 12/26 주렁주렁: 「돈 얘기는 쿠팡에 있는 것만」 규칙을 줘도 레퍼런스의 「거북이 간식 무료」가 계속 들어왔다.
  // 숙소 정보 칸(쿠팡)에 무료·공짜·포함이 없는데 대본에 있으면 그 말만 빼게 한 번 더 고친다.
  const FREE_WORDS = /무료|공짜|돈\s*안\s*내|포함/;
  const p0 = project.product;
  const sourceText = [p0.notes, p0.priceText, p0.reviewQuote ?? "", ...(p0.features ?? [])].join(" ");
  if (FREE_WORDS.test(script) && !FREE_WORDS.test(sourceText)) {
    const freed = await ask(`${MAY_NO_FREE_PROMPT}${keepEnd}

${script}`).catch(() => "");
    if (freed && !FREE_WORDS.test(freed) && scriptChars(freed) >= scriptChars(script) * 0.7) script = freed;
  }
  if (choppySentences(script) >= 4) {
    const joined = await ask(`${MAY_CONNECT_PROMPT}${keepEnd}

${script}`).catch(() => "");
    if (joined && choppySentences(joined) < choppySentences(script) && scriptChars(joined) >= scriptChars(script) * 0.8) script = joined;
  }
  if (scriptChars(script) > MAY_MAX_CHARS) {
    const shorter = await ask(`${MAY_SHORTEN_PROMPT}${keepEnd}

${script}`).catch(() => "");
    if (shorter) script = shorter;
  }
  const name = project.style.showName ? "" : project.product.name.trim();
  if (name && script.includes(name)) throw new Error("AI 대본에 숙소 이름이 들어가서 쓰지 않았어요.");
  script = dropHonorific(script);
  if (isTourProduct(project.product)) script = fixTourWords(script);
  const { lines, drop } = distributeScript(dropBanned(script) ?? script, scenes.map((s) => s.id));
  const overrides: Record<string, TextOverride> = {};
  for (const [id, line] of Object.entries(lines)) {
    // The hook keeps its rule-made cover caption (2 short lines); other captions follow the spoken line.
    // With a reference script the hook is the reference's angle, so the cover says the same thing as the voice.
    const keepCover = id === scenes[0]?.id && !project.product.refScript;
    overrides[id] = keepCover ? { narration: line } : { narration: line, caption: line.slice(0, 60) };
  }
  return { overrides, hashtags: [], drop };
}

const MAY_PLACE_CHECK_PROMPT =
  "아래 대본을 레퍼런스 받아쓰기·숙소 정보 메모와 대조해 두 가지만 고쳐서 대본만 돌려줘. 설명·따옴표·제목 없이 대본 한 덩어리만.\n" +
  "1) 장소 섞임: 서로 다른 장소·칸·층에 있는 시설을 한 장소에 있는 것처럼 합친 말을 고친다. 예: 족욕은 족욕 카페 칸에 있는데 「온돌에 앉아 족욕」「방에서 족욕」 → 「온돌 칸에서 쉬다가 족욕 칸에서 발 담그고」. 공용 시설을 객실 안 시설처럼 쓴 말도 고친다.\n" +
  "2) 빠진 말한 사람: 레퍼런스가 「○○ 다니는 친구가·지인이 ~라고」처럼 남의 말로 소문·추천을 전했는데 대본에 그 사람이 빠졌으면, 둘째 문장에 그 사람을 넣는다(지명·상호는 빼고 「기차회사 다니는 친구가」처럼).\n" +
  "그 밖의 단어·문장 순서·길이·훅·끝 문장은 바꾸지 않는다. 고칠 게 없으면 대본을 그대로 돌려준다.";

/** 저장 권유로 끝낼 비율 (메이 12/18: 클로드 노트 6편 중 2편). Tests set it to 0 or 1. */
export const scriptEnding = { saveRate: 1 / 3 };

const MAY_SAVE_ENDING =
  "[이번 대본의 끝 문장] 앞에서 말한 혜택이나 지금 계절을 이유로 붙여 「~면 저장해 두세요」로 끝낸다. 예: 「올겨울 온천 고민 중이면 저장해 두세요」「아이랑 갈 겨울 숙소 찾는다면 꼭 저장해 두세요」. 「저장」만 덩그러니 말하지 말고 누가·왜 저장할지를 같은 문장에 넣는다.";

/** Waits between script tries (busy Gemini). Tests set these to 0. */
export const llmRetry = { waitsMs: [5_000, 15_000] };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Busy / network / empty answer → worth trying again. Key and safety errors are not. */
export function isBusyError(error: unknown): boolean {
  const m = error instanceof Error ? error.message : String(error ?? "");
  if (/\((400|401|403|404)\)|API key|API_KEY|PERMISSION_DENIED|SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/i.test(m)) return false;
  return true;
}

export async function rewriteWithLlm(project: Project, scenes: Scene[], settings: Settings): Promise<LlmResult> {
  if (project.style.template === "review") return writeMayScript(project, scenes, settings);
  const user = buildUserPrompt(project, scenes);
  const raw = await callProvider(settings, SYSTEM_PROMPT, user);
  return parseLlmOutput(extractJson(raw), project.copy.commentKeyword || "숙소", project.style.showName ? "" : project.product.name);
}

/**
 * 메이 12/13 「쉬운 한국어로」: the raw reason ("빈 답 (OTHER)", "AI 호출 실패 (503): …") meant nothing to students.
 * Say what happened in plain words and what to do; nothing is lost either way.
 */
export function aiScriptFailMessage(message: string): string {
  const keep = "지금 대본은 그대로 뒀어요.";
  if (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/i.test(message))
    return `AI가 숙소 정보 중 일부를 민감한 내용으로 보고 대본을 안 썼어요. 숙소 정보·레퍼런스 대본에 이상한 글이 섞였는지 보고 고친 뒤 다시 눌러 주세요. ${keep}`;
  if (/MAX_TOKENS/i.test(message))
    return `AI가 대본을 쓰다가 중간에 멈췄어요. 한 번 더 눌러 주세요. ${keep}`;
  if (/\((401|403)\)|API key|API_KEY|PERMISSION_DENIED/i.test(message))
    return `AI 키가 맞지 않거나 쓸 수 없는 키예요. 설정에서 AI 키를 다시 넣어 주세요. ${keep}`;
  if (/\((429)\)/.test(message))
    return `AI를 단시간 너무 많이 불렀어요. 1분쯤 기다렸다가 다시 눌러 주세요. ${keep}`;
  if (/\((500|502|503|504)\)|UNAVAILABLE|overloaded|timeout|aborted|fetch failed/i.test(message))
    return `제미나이(구글 AI) 서버에 지금 사람이 몰려서 답을 못 줬어요. 우리 쪽이나 키 문제는 아니에요. 1~2분 뒤 다시 눌러 주세요. ${keep}`;
  return `제미나이(구글 AI) 서버가 세 번 다 빈 답을 줬어요. 구글 서버 쪽 문제라 우리 쪽이나 키 문제는 아니에요. 1~2분 뒤 다시 눌러 주세요. ${keep}`;
}
