// 12/28 다시 읽기 3
import fs from "node:fs/promises";
import path from "node:path";
import { shopSchema, shopSourceSchema, type Shop, type ShopPlatform, type ShopSource } from "@/lib/shop/types";
import { ACTION_MIN_RATE, sceneUsable, textOnlyExclude, assignCuts, avoidJumps, baseClipId, checkCuts, clipBounds, clipKey, cutUnits, MIN_SLOW_RATE, scenePieces, type CutClip, type CutLine } from "@/lib/shop/cuts";
import { timeChunks } from "@/lib/script/subtitles";
import { classifyItem } from "@/lib/shop/categories";
import { ORIGINAL_SCORE, originalVerdict } from "@/lib/shop/match";
import { MAY_SHOP_LOOK, type Project, type Scene, type Settings } from "@/lib/types";
import { BadRequestError } from "../http";
import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import { FFMPEG, FFMPEG_ENV } from "../audio-trim";
import { createProject, getProject, newId, projectFilePath, saveProject, updateProject } from "../store";
import { analyzeShopRef, splitShopSource } from "./analyze";
import { askImages, askText, str } from "./gemini";
import { writeShopScripts, writeShopThumbTexts } from "./script";
import { downloadMedia, searchVideos, TikhubError, videoByUrl, type FoundVideo } from "./tikhub";

/** 쇼핑숏폼 단계별 일 — /api/projects/[id]/shop/[action] 이 부른다 (웹판도 같은 코드가 브라우저에서 돈다). */

const FPS = 30;
const MAX_SOURCES = 120;

function shopOf(project: Project): Shop {
  if (!project.shop) throw new BadRequestError("쇼핑숏폼 프로젝트가 아니에요.");
  return project.shop;
}

async function writeFile(projectId: string, rel: string, bytes: Uint8Array): Promise<string> {
  const target = projectFilePath(projectId, rel);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  return rel;
}

async function readFileBlob(projectId: string, rel: string): Promise<Blob> {
  const buf = await fs.readFile(projectFilePath(projectId, rel));
  return new Blob([new Uint8Array(buf)], { type: "video/mp4" });
}

function wrapTikhub<T>(p: Promise<T>): Promise<T> {
  return p.catch((e: unknown) => {
    throw new BadRequestError(e instanceof Error ? e.message : String(e));
  });
}

/** 새 쇼핑숏폼 프로젝트 */
export async function createShopProject(settings: Settings, refUrl: string): Promise<Project> {
  // 여행 「내 설정으로 고정」은 쇼핑숏폼에 쓰지 않는다 — 쇼핑은 쇼핑 저장값(shopDefaults)만 (메이 12/28 「여행이랑은 별개로」)
  const base = await createProject({ ...settings, projectDefaults: null });
  return saveProject({
    ...base,
    title: "새 쇼핑 숏폼",
    // 쇼핑 릴스: 말 따라 바뀌는 자막, 바로 컷 (전환 없음)
    // 「자막·썸네일 설정 저장」 값이 있으면 그 모양으로 시작 (메이 12/28)
    // 워터마크는 여행 계정 아이디(설정의 인스타그램 아이디)를 쓰지 않는다 — 쇼핑 계정은 따로 (메이 12/28).
    // 쇼핑 「자막·썸네일 설정 저장」에 넣어 둔 워터마크가 있으면 그걸로 시작.
    style: { ...base.style, template: "review", watermark: "", ...(settings.shopDefaults ?? MAY_SHOP_LOOK) },
    // 나레이션 단계 「설정 저장」 값이 있으면 그 목소리·속도로 시작 (메이 12/28)
    voice: { ...base.voice, ...(settings.shopVoice ?? {}) },
    shop: shopSchema.parse({ ref: { url: refUrl.trim() }, step: refUrl.trim() ? "ref" : "find" }),
  });
}

/** ① 레퍼 받기 — 링크면 TikHub, 파일이면 그대로. 컷 재기는 브라우저가 한다(받은 파일로). */
export async function fetchRef(projectId: string, settings: Settings, input: { url?: string; file?: File }): Promise<Project> {
  const project = await getProject(projectId);
  shopOf(project);
  let bytes: Uint8Array;
  let meta: Partial<FoundVideo> = {};
  if (input.file) {
    bytes = new Uint8Array(await input.file.arrayBuffer());
  } else {
    const url = (input.url ?? "").trim();
    if (!url) throw new BadRequestError("레퍼 영상 링크를 넣어 주세요.");
    meta = await wrapTikhub(videoByUrl(settings.tikhubKey, url));
    bytes = await wrapTikhub(downloadMedia(meta.mediaUrl!, meta.platform!));
  }
  if (bytes.byteLength < 10_000) throw new BadRequestError("영상 파일이 비어 있어요. 다른 링크로 해 주세요.");
  const file = await writeFile(projectId, `shop/ref-${newId()}.mp4`, bytes);
  let coverFile: string | undefined;
  if (meta.coverUrl) {
    try {
      coverFile = await writeFile(projectId, `shop/ref-cover-${newId()}.jpg`, await downloadMedia(meta.coverUrl, meta.platform!));
    } catch {}
  }
  return updateProject(projectId, (p) => ({
    ...p,
    shop: {
      ...shopOf(p),
      ref: {
        ...shopOf(p).ref,
        url: input.url?.trim() || shopOf(p).ref.url,
        file,
        coverFile,
        caption: meta.title ?? "",
        author: meta.author ?? "",
        durationSec: meta.durationSec,
      },
    },
  }));
}

/** ① 레퍼 뜯어보기 (Gemini, 약 30원) */
export async function analyzeRef(projectId: string, settings: Settings, cuts: number[], durationSec: number): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.ref.file) throw new BadRequestError("레퍼 영상을 먼저 받아 주세요.");
  const ref = await analyzeShopRef(settings.geminiKey, await readFileBlob(projectId, shop.ref.file), cuts, durationSec, shop.ref.caption);
  const category = ref.info.category || classifyItem(ref.info.product);
  return updateProject(projectId, (p) => ({
    ...p,
    title: ref.info.product ? `${ref.info.product}` : p.title,
    product: { ...p.product, name: ref.info.product || p.product.name },
    shop: {
      ...shopOf(p),
      ref: { ...shopOf(p).ref, ...ref, url: shopOf(p).ref.url, file: shopOf(p).ref.file, coverFile: shopOf(p).ref.coverFile, caption: shopOf(p).ref.caption, author: shopOf(p).ref.author, durationSec, info: { ...ref.info, category } },
      step: "ref",
    },
  }));
}

function toSource(v: FoundVideo, query: string, problem = false): ShopSource {
  return shopSourceSchema.parse({
    id: newId().slice(0, 12),
    platform: v.platform,
    key: v.key.slice(0, 80),
    url: v.url.slice(0, 1000),
    title: v.title.slice(0, 400),
    author: v.author.slice(0, 80),
    coverUrl: v.coverUrl.slice(0, 2000),
    durationSec: v.durationSec && v.durationSec < 3600 ? v.durationSec : undefined,
    likes: v.likes ? Math.round(v.likes) : undefined,
    query: query.slice(0, 80),
    ...(v.korean ? { korean: true } : {}),
    ...(problem ? { problem: true } : {}),
  });
}

/** ⑤ 같은 상품 영상 찾기 (TikHub, 검색어마다 요금) — 찾은 건 담기 전 후보. 한국 영상은 뒤로 보내고 표시. */
export async function searchSources(
  projectId: string,
  settings: Settings,
  queries: Array<{ platform: ShopPlatform; query: string }>,
  problem = false,
): Promise<Project> {
  if (!queries.length) throw new BadRequestError("검색어를 하나 이상 골라 주세요.");
  if (queries.length > 4) throw new BadRequestError("한 번에 검색어 4개까지만 찾을 수 있어요.");
  const results: Array<{ platform: ShopPlatform; query: string; found: FoundVideo[]; error?: string }> = [];
  for (const q of queries) {
    try {
      results.push({ ...q, found: await searchVideos(settings.tikhubKey, q.platform, q.query) });
    } catch (e) {
      if (e instanceof TikhubError && /키가 맞지 않|잔액/.test(e.message)) throw new BadRequestError(e.message);
      results.push({ ...q, found: [], error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
    }
  }
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const have = new Set(shop.sources.map((s) => `${s.platform}:${s.key}`));
    const fresh = results.flatMap((r) =>
      r.found.filter((v) => (v.durationSec ?? 30) <= 300).map((v) => toSource(v, r.query, problem)),
    ).filter((s) => !have.has(`${s.platform}:${s.key}`) && (have.add(`${s.platform}:${s.key}`), true));
    fresh.sort((a, b) => Number(Boolean(a.korean)) - Number(Boolean(b.korean)) || (b.likes ?? 0) - (a.likes ?? 0));
    const at = new Date().toISOString();
    return {
      ...p,
      shop: {
        ...shop,
        sources: [...shop.sources, ...fresh].slice(0, MAX_SOURCES),
        searches: [
          ...shop.searches,
          ...results.map((r) => ({ platform: r.platform, query: r.query, at, count: r.found.length, ...(r.error ? { error: r.error } : {}) })),
        ].slice(-40),
      },
    };
  });
}

/**
 * 썸네일 거르기 — 받기 전에 찾은 영상의 썸네일을 레퍼 첫 화면과 한 번에 비교(약 1원)해서
 * 레퍼와 같은 제품(모양·색·재질)으로 보이는 것만 coverSame=true. 원본 찾기는 이것만 받는다.
 */
/**
 * 썸네일 거르기 판정 글 (메이 12/29 「레퍼 원본 확인 단계 또 엉망」: 구멍 3개 둥근 판 필터 레퍼에 링 필터·뒷판 필터를
 * 「같은 마그네틱 CPL」이라며 90~95점 → 다른 제품 5개를 담았다). 레퍼 생김새 3가지를 먼저 적게 하고, 몇 개 맞는지로 점수 상한을 건다.
 */
export const COVER_V = 2;
export const COVER_PROMPT = `맨 앞 사진이 레퍼(따라 할 영상)의 첫 화면이야. 후보 사진마다 레퍼와 "같은 제품"인지 판정해.
먼저 레퍼 제품만의 눈에 띄는 생김새 3가지를 적어(refTraits). 종류 이름(「폰 필터」「접이식 컵」)이 아니라 눈으로 구별되는 것: 모양·구멍·홈·무늬·테두리·로고 자리·부품 모양 등. 색은 넣지 않는다(한 제품이 여러 색으로 팔린다 — 메이 12/28 청록 커버도 레퍼 제품이었음).
후보마다 그 3가지 중 몇 개가 똑같이 보이는지 센다(matched 0~3).
- 같은 종류·같은 용도·같은 브랜드여도 생김새가 다르면 다른 제품이다(예: 둥근 링 필터 ≠ 구멍 뚫린 판 필터, 집게형 ≠ 자석형).
- 화면 뒤쪽·옆에 같은 제품이 보여도 같은 제품으로 본다. 화면 글자·배경·사람은 무시하고 제품만 본다.
- 후보에 제품이 작거나 가려서 생김새를 알 수 없으면 matched 는 -1, same: true (받아서 화면 대조로 확인한다).
score = 레퍼 제품과 얼마나 똑같은지 0~100. matched 3 → 80~100 · 2 → 55~75 · 1 이하 → 30 아래 · -1 → 45.
원본 찾기는 score 높은 순서로 받는다.
JSON 하나만: { "refTraits": ["생김새1", "생김새2", "생김새3"], "items": [ { "n": 후보번호, "matched": -1~3, "same": true|false, "score": 0~100, "why": "한 줄(한국어, 30자 안)" } ] }`;

/** 제미나이 답 → 후보별 판정. matched 개수로 점수·same 에 상한을 건다(말로만 막으면 종류만 같아도 95점을 줬다). */
export function coverVerdicts(raw: Record<string, unknown>, sent: string[]): Map<string, { same: boolean; why: string; score?: number }> {
  const items = (Array.isArray(raw.items) ? raw.items : []) as Array<Record<string, unknown>>;
  const verdict = new Map<string, { same: boolean; why: string; score?: number }>();
  for (const it of items) {
    const n = Number(it.n);
    const id = sent[n - 1];
    if (!id) continue;
    let score = Number(it.score);
    let same = it.same === true;
    const matched = Number(it.matched);
    if (Number.isFinite(matched)) {
      if (matched === -1) score = Number.isFinite(score) ? Math.min(score, 50) : 45;
      else if (matched <= 1) {
        score = Math.min(Number.isFinite(score) ? score : 30, 30);
        same = false;
      } else if (matched === 2) score = Math.min(Number.isFinite(score) ? score : 65, 75);
    }
    verdict.set(id, { same, why: str(it.why, 120), ...(Number.isFinite(score) ? { score: Math.max(0, Math.min(100, Math.round(score))) } : {}) });
  }
  return verdict;
}

export async function screenCovers(projectId: string, settings: Settings, sourceIds: string[]): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.ref.coverFile) throw new BadRequestError("레퍼 첫 화면이 없어요. 레퍼 분석을 먼저 해 주세요.");
  const list = shop.sources.filter((s) => sourceIds.includes(s.id) && s.coverUrl && s.coverV !== COVER_V).slice(0, 20); // 예전 방식 판정(번호 밀림·종류만 같아도 95점)은 다시 본다
  if (!list.length) return project;
  const refJpeg = Buffer.from(await fs.readFile(projectFilePath(projectId, shop.ref.coverFile))).toString("base64");
  const parts: Array<{ text: string } | { jpeg: string } | { image: string; mime: string }> = [
    { text: `레퍼 (제품: ${shop.ref.info.product}. 첫 장면: ${shop.ref.shots[0]?.scene ?? ""})` },
    { jpeg: refJpeg },
  ];
  const sent: string[] = [];
  for (const src of list) {
    try {
      const res = await fetch(src.coverUrl, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const mime = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) continue;
      const bytes = Buffer.from(await res.arrayBuffer());
      // 빈 썸네일(0바이트)을 보내면 제미나이가 400으로 전부 실패했다 (메이 12/28 「원본 찾기 했는데 아무 선택이 안 됐어」)
      if (bytes.length < 500) continue;
      // 메이 12/29: 썸네일을 못 받은 후보를 건너뛰면 번호가 비어(1,3,4…) 제미나이가 차례대로 다시 세어 판정이 한 칸씩 밀렸다 → 보낸 순서대로 번호
      parts.push({ text: `후보 ${sent.length + 1}` }, { image: bytes.toString("base64"), mime });
      sent.push(src.id);
    } catch {
      /* 썸네일을 못 받으면 판정 없이 둔다(원본 찾기에서 예전처럼 받는다) */
    }
  }
  if (!sent.length) return project;
  const raw = await askImages(settings.geminiKey, parts, COVER_PROMPT);
  const verdict = coverVerdicts(raw, sent);
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    return {
      ...p,
      shop: {
        ...sh,
        sources: sh.sources.map((s) => {
          const v = verdict.get(s.id);
          return v ? { ...s, coverSame: v.same, coverWhy: v.why, coverV: COVER_V, ...(v.score !== undefined ? { coverScore: v.score } : {}) } : s;
        }),
      },
    };
  });
}

/** 링크로 영상 하나 넣기 (담음으로) */
export async function addSourceByUrl(projectId: string, settings: Settings, url: string): Promise<Project> {
  const v = await wrapTikhub(videoByUrl(settings.tikhubKey, url.trim()));
  const src = { ...toSource(v, "링크"), picked: true };
  await updateProject(projectId, (p) => {
    const shop = shopOf(p);
    if (shop.sources.some((s) => s.platform === src.platform && s.key === src.key)) return p;
    return { ...p, shop: { ...shop, sources: [...shop.sources, src].slice(0, MAX_SOURCES) } };
  });
  const project = await getProject(projectId);
  const same = shopOf(project).sources.find((s) => s.platform === src.platform && s.key === src.key)!;
  return downloadSource(projectId, settings, same.id, v);
}

/** 파일로 영상 넣기 */
export async function addSourceFile(projectId: string, file: File): Promise<Project> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > 120_000_000) throw new BadRequestError("영상이 너무 커요(120MB까지).");
  const id = newId().slice(0, 12);
  const rel = await writeFile(projectId, `shop/src-${id}.mp4`, bytes);
  return updateProject(projectId, (p) => ({
    ...p,
    shop: {
      ...shopOf(p),
      sources: [
        ...shopOf(p).sources,
        shopSourceSchema.parse({ id, platform: "file", key: id, title: file.name.slice(0, 200), picked: true, file: rel, status: "ready" }),
      ].slice(0, MAX_SOURCES),
    },
  }));
}

function patchSource(p: Project, id: string, change: Partial<ShopSource>): Project {
  const shop = shopOf(p);
  return { ...p, shop: { ...shop, sources: shop.sources.map((s) => (s.id === id ? { ...s, ...change } : s)) } };
}

/** 담은 영상 받기 (찾기 결과엔 받을 주소가 없을 수 있어 상세를 한 번 더 부른다 — 영상당 약 1~15원) */
export async function downloadSource(projectId: string, settings: Settings, sourceId: string, known?: FoundVideo, pick = true): Promise<Project> {
  const project = await getProject(projectId);
  const src = shopOf(project).sources.find((s) => s.id === sourceId);
  if (!src) throw new BadRequestError("영상을 찾지 못했어요.");
  if (src.file) return project;
  await updateProject(projectId, (p) => patchSource(p, sourceId, { status: "downloading", ...(pick ? { picked: true } : {}), error: undefined }));
  try {
    const v = known?.mediaUrl ? known : await videoByUrl(settings.tikhubKey, src.url);
    const bytes = await downloadMedia(v.mediaUrl!, src.platform);
    if (bytes.byteLength < 10_000) throw new Error("영상 파일이 비어 있어요.");
    const file = await writeFile(projectId, `shop/src-${src.id}.mp4`, bytes);
    let coverFile: string | undefined;
    const coverUrl = v.coverUrl || src.coverUrl;
    if (coverUrl) {
      try {
        coverFile = await writeFile(projectId, `shop/src-${src.id}.jpg`, await downloadMedia(coverUrl, src.platform));
      } catch {}
    }
    return updateProject(projectId, (p) =>
      patchSource(p, sourceId, { status: "ready", file, coverFile, durationSec: v.durationSec ?? src.durationSec, width: v.width, height: v.height }),
    );
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 300) : String(e);
    await updateProject(projectId, (p) => patchSource(p, sourceId, { status: "error", error }));
    throw new BadRequestError(error);
  }
}

/** 받은 영상 장면 나누기 + 쓸 수 없는 장면 표시 (Gemini, 영상당 약 10~20원). 컷 경계는 브라우저가 잰다. */
export async function splitSource(
  projectId: string,
  settings: Settings,
  sourceId: string,
  cuts: number[],
  durationSec: number,
  shots?: { pieces: Array<[number, number]>; frames: string[][] },
): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const src = shop.sources.find((s) => s.id === sourceId);
  if (!src?.file) throw new BadRequestError("영상을 먼저 받아 주세요.");
  await updateProject(projectId, (p) => patchSource(p, sourceId, { status: "splitting", durationSec }));
  try {
    const refScenes = shop.ref.shots.filter((s) => s.role !== "CTA").slice(0, 8).map((s) => `- ${s.scene}`).join("\n");
    const scenes = await splitShopSource(settings.geminiKey, await readFileBlob(projectId, src.file), cuts, durationSec, shop.ref.info.product || project.product.name, refScenes, shots, src.problem ? shop.problemNote || "대본이 말하는 기존 제품의 불편" : undefined);
    const korean = scenes.filter((s) => s.korean).length >= Math.max(1, scenes.length / 3);
    return updateProject(projectId, (p) => patchSource(p, sourceId, { status: "split", picked: true, scenes, durationSec, ...(korean ? { korean: true } : {}) }));
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 300) : String(e);
    await updateProject(projectId, (p) => patchSource(p, sourceId, { status: "error", error }));
    throw new BadRequestError(error);
  }
}

/**
 * 대본이 말하는 문제(불편) 모습 → 그 모습을 찾을 더우인 검색어 (메이 12/27 「수강생 웹페이지에선 니가 키워드를 더 넣어 찾는 게 안 되잖아」).
 * 문제를 말하는 줄이 없으면 둘 다 빈칸.
 */
export async function makeProblemKeywords(projectId: string, settings: Settings): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const script = shop.scriptPick !== null ? shop.scripts[shop.scriptPick]?.text ?? "" : project.scenes.map((s) => s.narration).join(" ");
  if (!script.trim()) throw new BadRequestError("대본을 먼저 골라 주세요.");
  const raw = await askText(
    settings.geminiKey,
    `쇼핑 숏폼 대본이야. 제품: ${shop.ref.info.product || project.product.name}
대본: ${script}

이 대본에 「기존 제품·기존 방법의 불편(문제)」을 말하는 줄이 있으면, 그 문제가 화면에 어떻게 보이는지 한 줄로 쓰고(예: 스틱커피 가루가 찬물에 안 녹고 바닥에 가라앉음),
그 모습을 더우인에서 찾을 중국어 검색어 3개를 만들어(다른 브랜드·일반 제품이 그 문제를 보이는 영상이 나오게, 우리 제품 이름은 넣지 않는다. 짧은 낱말 2~4개).
문제를 말하는 줄이 없으면 note 와 zh 를 비워.
JSON 하나만: { "note": "문제 모습 한 줄(한국어)", "zh": ["…","…","…"] }`,
  );
  const note = str(raw.note, 200);
  const zh = (Array.isArray(raw.zh) ? raw.zh : []).map((q) => str(q, 80)).filter(Boolean).slice(0, 3);
  return updateProject(projectId, (p) => ({ ...p, shop: { ...shopOf(p), problemNote: note, problemKeywords: note ? zh : [] } }));
}

/** 중국어 검색어(제품·문제 장면)의 한국어 뜻을 한 번에 받아 둔다. 이미 있는 건 다시 묻지 않는다. */
export async function translateKeywords(projectId: string, settings: Settings): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const todo = [...new Set([...shop.ref.keywords.zh, ...shop.problemKeywords])].filter((q) => q && !shop.zhKo[q]);
  if (!todo.length) return project;
  const raw = await askText(
    settings.geminiKey,
    `중국어 검색어를 한국어 뜻으로 짧게(10자 안팎) 옮겨. 쇼핑 숏폼 영상 찾기용이라 무엇을 찾는 말인지 알 수 있게.
검색어: ${JSON.stringify(todo)}
JSON 하나만: { "ko": { "중국어 그대로": "한국어 뜻", ... } }`,
  );
  const ko = (raw.ko ?? {}) as Record<string, unknown>;
  const add: Record<string, string> = {};
  for (const q of todo) {
    const v = str(ko[q], 60);
    if (v) add[q] = v;
  }
  return updateProject(projectId, (p) => ({ ...p, shop: { ...shopOf(p), zhKo: { ...shopOf(p).zhKo, ...add } } }));
}

/** 중국어 검색어에 색 낱말이 있나 */
export const ZH_COLOR = /[白黑红黄蓝绿灰粉紫棕橙米卡其]色|白|奶白|米白|浅/;

/**
 * 색을 넣은 검색어 (메이 12/28 「왜 다 빨간색만 나와」 → 「컬러 넣은 검색어도 넣어 줘」):
 * 레퍼 첫 화면을 보고 제품 색을 넣은 더우인 검색어 2개를 만들어 맨 앞에 넣는다(약 1원). 한국어 뜻도 같이.
 */
export async function colorKeywords(projectId: string, settings: Settings): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.ref.coverFile) throw new BadRequestError("레퍼 첫 화면이 없어요. 레퍼 분석을 먼저 해 주세요.");
  const refJpeg = Buffer.from(await fs.readFile(projectFilePath(projectId, shop.ref.coverFile))).toString("base64");
  const raw = await askImages(
    settings.geminiKey,
    [{ jpeg: refJpeg }],
    `이 사진은 쇼핑 릴스 레퍼의 첫 화면이야. 제품: ${shop.ref.info.product}
지금 검색어: ${JSON.stringify(shop.ref.keywords.zh)}
화면 속 제품의 실제 색(가장 넓게 보이는 색)과 재질을 보고, 그 색 낱말을 꼭 넣은 더우인 검색어 2개를 중국어 간체로 써. 같은 상품 원본 영상을 찾기 위한 말이야.
예: 白色毛绒小羊沙发扶手收纳袋
JSON 하나만: { "color": "색(한국어)", "zh": [ { "q": "중국어 검색어", "ko": "한국어 뜻(15자 안)" } ] }`,
  );
  const list = (Array.isArray(raw.zh) ? raw.zh : []) as Array<Record<string, unknown>>;
  const add = list.map((x) => ({ q: str(x.q, 80), ko: str(x.ko, 60) })).filter((x) => x.q).slice(0, 2);
  if (!add.length) throw new BadRequestError("색 검색어를 받지 못했어요. 한 번 더 눌러 주세요.");
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    const zh = [...new Set([...add.map((x) => x.q), ...sh.ref.keywords.zh])].slice(0, 6);
    const zhKo = { ...sh.zhKo, ...Object.fromEntries(add.filter((x) => x.ko).map((x) => [x.q, x.ko])) };
    return { ...p, shop: { ...sh, ref: { ...sh.ref, keywords: { ...sh.ref.keywords, zh } }, zhKo } };
  });
}

/**
 * 메이 12/28 「검색어 개선」: 모양을 풀어 쓴 검색어로는 원본이 잘 안 나온다.
 * 원더홈2는 「蝴蝶躺椅」(중국에서 흔히 부르는 이름)·「DS-102」(원래 디자인 이름)로 찾았다.
 * 레퍼 첫 화면 + (있으면) 같은 제품으로 보인 영상 제목을 보여 주고 그런 이름과 검색어를 받는다(약 1원).
 */
export async function nameKeywords(projectId: string, settings: Settings): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.ref.coverFile) throw new BadRequestError("레퍼 첫 화면이 없어요. 레퍼 분석을 먼저 해 주세요.");
  const refJpeg = Buffer.from(await fs.readFile(projectFilePath(projectId, shop.ref.coverFile))).toString("base64");
  const same = shop.sources
    .filter((s) => s.title && (s.picked || s.coverSame === true || (s.refMatch ?? 0) >= 50))
    .slice(0, 15)
    .map((s) => s.title.slice(0, 80));
  // 써 봤는데 썸네일이 전부 다른 제품만 나온 검색어 → 같은 이름을 또 내지 않게 알려 준다
  const tried = [...new Set(shop.sources.map((s) => s.query))].filter((q) => {
    const xs = shop.sources.filter((s) => s.query === q && s.coverSame !== undefined);
    return xs.length >= 3 && xs.filter((s) => s.coverSame === true).length <= 1;
  });
  // 실패한 검색어와 낱말이 겹치는 이름도 빼기 (「大象耳朵沙发」가 안 맞으면 「黑色大象耳朵沙发折叠扶手」도 빼기)
  const core = (q: string) => q.replace(/黑色|白色|单人|可调节|真皮|折叠|扶手|\s/g, "");
  const failed = (q: string) => tried.some((t) => core(t) && (core(q).includes(core(t)) || core(t).includes(core(q))));
  const raw = await askImages(
    settings.geminiKey,
    [{ jpeg: refJpeg }],
    `이 사진은 쇼핑 릴스 레퍼의 첫 화면이야. 제품: ${shop.ref.info.product}
${same.length ? `같은 제품으로 확인된 중국 영상 제목들(여기 나온 이름이 정답에 가장 가까워): ${JSON.stringify(same)}\n` : ""}${tried.length ? `이 검색어로는 다른 제품만 나왔어(이 이름들과 비슷한 이름도 절대 다시 내지 마, 완전히 다른 낱말로): ${JSON.stringify(tried)}\n` : ""}
같은 상품의 원본 영상을 더우인·샤오홍슈에서 찾으려고 해. 모양을 풀어 쓴 말보다 사람들이 실제로 부르는 짧은 이름으로 찾아야 잘 나와.
중국 판매자·사용자가 이 제품을 부를 만한 이름 후보를 서로 다른 낱말로 6개 써(맞을 것 같은 순서). 예: 동물·사물에 빗댄 별명(蝴蝶躺椅, 蝴蝶沙发, 贵妃椅 같은 것), 기능 이름(折叠, 摇摇, 躺), 유명 디자인을 따라 만든 제품이면 원래 디자인·모델 이름(확실할 때만, 예: DS102躺椅).
같은 제품 제목이 있으면 그 제목에 나온 이름을 맨 앞에. 검색어는 2~8자 정도로 짧게.
JSON 하나만: { "names": ["가장 맞을 것 같은 이름 2~3개"], "zh": [ { "q": "중국어 검색어", "ko": "한국어 뜻(15자 안)" } ], "en": ["영어 검색어 1~2개"] }`,
  );
  const list = (Array.isArray(raw.zh) ? raw.zh : []) as Array<Record<string, unknown>>;
  const add = list.map((x) => ({ q: str(x.q, 80), ko: str(x.ko, 60) })).filter((x) => x.q && !failed(x.q)).slice(0, 6);
  const en = (Array.isArray(raw.en) ? raw.en : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 2);
  const names = (Array.isArray(raw.names) ? raw.names : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 3);
  const at = new Date().toISOString();
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    if (!add.length) return { ...p, shop: { ...sh, nameKeywordsAt: at } };
    const zh = [...new Set([...add.map((x) => x.q), ...sh.ref.keywords.zh])].slice(0, 6);
    const enAll = [...new Set([...en, ...sh.ref.keywords.en])].slice(0, 6);
    const zhKo = { ...sh.zhKo, ...Object.fromEntries(add.filter((x) => x.ko).map((x) => [x.q, x.ko])) };
    return { ...p, shop: { ...sh, ref: { ...sh.ref, keywords: { ...sh.ref.keywords, zh, en: enAll } }, zhKo, nameKeywordsAt: at, productNames: names } };
  });
}

/** 메이 12/28 「검색 결과 싹 비우기」: 받지 않은 검색 결과만 지운다. 담은 것·받은(돈 쓴) 것·내 파일은 남긴다 */
export async function clearFound(projectId: string): Promise<Project> {
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    const keep = sh.sources.filter((s) => s.picked || s.status !== "found" || s.platform === "file");
    return { ...p, shop: { ...sh, sources: keep, searches: [] } };
  });
}

/** ③ 대본 5안 */
export async function writeScripts(projectId: string, settings: Settings): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.ref.analyzedAt) throw new BadRequestError("레퍼 분석을 먼저 해 주세요.");
  const scripts = await writeShopScripts(project, settings, shop.speaker);
  return updateProject(projectId, (p) => ({ ...p, shop: { ...shopOf(p), scripts, scriptPick: null, thumbTexts: [], thumbPick: null } }));
}

/** 대본 한 안을 문장 = 장면으로 */
function sentences(text: string): string[] {
  return (
    text
      .replace(/\s+/g, " ")
      // 끝 부호 뒤가 띄어쓰기·끝일 때만 자른다 (「50~60mm」「1.5배」가 잘리지 않게)
      .match(/.+?(?:[.!?。！？~]+["”’]?(?=\s|$)|$)/g)
      ?.map((s) => s.trim())
      // 「~는데요, ~니까」로 길게 이은 문장은 쉼표에서도 장면을 나눈다 (메이 12/27: 2번이 너무 길어) — 양쪽 다 8자 넘을 때만
      .flatMap((s) => splitAtCommas(s))
      .filter((s) => s.replace(/[\s.!?~]/g, "").length > 0) ?? []
  );
}

function splitAtCommas(sentence: string): string[] {
  // 쉼표, 그리고 25자 넘는 조각은 「~니까 / ~는데 / ~길래 / ~더니」 뒤에서도 나눈다
  const parts = sentence
    .split(/(?<=[,，])\s+/)
    .flatMap((p) => (p.replace(/\s/g, "").length > 25 ? p.split(/(?<=(?:니까|는데|길래|더니))\s+/) : [p]));
  const out: string[] = [];
  for (const part of parts) {
    const len = (x: string) => x.replace(/[\s.,!?~'"]/g, "").length;
    if (out.length && (len(out[out.length - 1]) < 8 || len(part) < 8)) out[out.length - 1] += ` ${part}`;
    else out.push(part);
  }
  return out;
}

/** ③ 고른 대본 → 장면(문장) + 섬네일 문구 10종 */
export async function pickScript(projectId: string, settings: Settings, index: number, text?: string): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const draft = shop.scripts[index];
  if (!draft) throw new BadRequestError("대본을 골라 주세요.");
  const finalText = (text ?? draft.text).trim();
  const lines = sentences(finalText).slice(0, 16);
  const scenes: Scene[] = lines.map((line, i) => ({
    id: `s${i + 1}-${newId().slice(0, 6)}`,
    kind: i === 0 ? "hook" : i === lines.length - 1 ? "cta" : "feature",
    assetId: null,
    extraAssetIds: [],
    caption: line.slice(0, 60),
    subCaption: "",
    narration: line.slice(0, 200),
    camera: "push-in",
    durationSec: 2.5,
  })) as Scene[];
  let next = await updateProject(projectId, (p) => ({
    ...p,
    scenes,
    status: "scripted",
    shop: {
      ...shopOf(p),
      scriptPick: index,
      scripts: shopOf(p).scripts.map((s, i) => (i === index ? { ...s, text: finalText } : s)),
      cuts: [],
      confirmed: false,
    },
  }));
  try {
    next = await makeProblemKeywords(projectId, settings);
  } catch (e) {
    console.warn("shop problem keywords", e);
  }
  try {
    const thumbTexts = await writeShopThumbTexts(next, settings);
    // 고르지 않아도 첫 대본 문장이 섬네일에 남지 않게 1번 후보를 먼저 넣어 둔다 (메이 12/28 「왜 첫 대본이 그대로 들어가 있어?」)
    const first = thumbTexts[0]?.split("|").map((l) => l.trim()).join("\n").slice(0, 60);
    next = await updateProject(projectId, (p) => ({
      ...p,
      scenes: first ? p.scenes.map((sc, k) => (k === 0 ? { ...sc, caption: first } : sc)) : p.scenes,
      shop: { ...shopOf(p), thumbTexts, thumbPick: first ? 0 : null },
    }));
  } catch (e) {
    console.warn("shop thumbs", e);
  }
  return next;
}

/** 쓸 수 있는 장면 (담음 · 장면 나눔 · 빼기 아님) */
export function usableClips(shop: Shop): CutClip[] {
  return shop.sources
    .filter((s) => s.picked && s.file && s.status === "split" && !s.korean)
    .flatMap((s) =>
      s.scenes
        .filter((c) => sceneUsable(c) && !c.still)
        // 튀는 곳으로 나눈 조각마다 (메이 12/27 「영상 중간에 튀는 장면」) — 0.6초 안 되는 조각은 안 쓴다
        .flatMap((c) => scenePieces(c).filter((pc) => pc.end - pc.start >= 0.6).map((pc) => ({ ...pc, desc: c.desc })))
        .map((c) => ({ sourceId: s.id, clipId: c.id, start: c.start, end: c.end, desc: c.desc, ...(s.durationSec ? { srcDur: s.durationSec } : {}), ...(s.problem ? { problem: true } : {}) })),
    );
}

/** 자막 줄(시간 포함) — 나레이션이 있어야 정확하다 */
export function subtitleLines(project: Project, maxChars?: number): CutLine[] {
  let t = 0;
  return project.scenes.flatMap((scene) => {
    const dur = scene.audioDurationSec ?? scene.durationSec;
    const frames = Math.max(1, Math.round(dur * FPS));
    const chunks = timeChunks(scene.narration, frames, maxChars, scene.wordStarts, FPS, scene.subtitleSplits);
    const at = t;
    t += dur;
    return chunks.map((c, i) => ({
      sceneId: scene.id,
      chunk: i,
      text: c.text,
      start: at + c.from / FPS,
      end: at + (c.from + c.durationInFrames) / FPS,
    }));
  });
}

/** ⑥ 컷 자동 배정: 제미나이가 자막 줄마다 어울리는 장면 후보를 고르고, 규칙(⑧)은 코드가 지킨다. */
const CG_EXCLUDE = "CG 홍보 그래픽";
const CG_CHECK_VERSION = 2;
/** 장면 나누기 때 그래픽 이유로 뺀 장면 (구석 로고만 있는 실사 장면도 여기로 잘못 빠졌다 — 12/29 Wolf.store 영상 17장면) */
const cgExcluded = (excluded?: string) => Boolean(excluded && /CG|그래픽|스티커/.test(excluded) && !/다른 상품|분할|정지|얼굴|카메라|빈 화면|글자 상자/.test(excluded));
/**
 * 메이 12/29 「1, 14, 17 이런 컷은 쓰지 말아야」: 제조사 광고 3D 그래픽(흰 배경에 제품만, 「Source · Lexar」)이
 * 장면 설명만으로는 실사처럼 보여(「SSD가 파우치로 슬라이딩」) 컷에 들어갔다.
 * 장면마다 가운데 사진 한 장씩을 제미나이에게 보여 주고, 실제로 찍은 장면이 아닌 것은 빼 둔다. 영상마다 한 번만(약 1~3원).
 */
async function markCgScenes(projectId: string, settings: Settings): Promise<void> {
  if (!FFMPEG) return; // 웹사이트판: 컴퓨터 프로그램(ffmpeg)이 없어 이 점검은 건너뛴다
  const project = await getProject(projectId);
  const todo = shopOf(project).sources.filter((s) => s.picked && s.file && s.status === "split" && (s.cgCheck ?? 0) < CG_CHECK_VERSION && s.scenes.length);
  if (!todo.length) return;
  const run = promisify(execFile);
  const found: Record<string, string[]> = {};
  const revive: Record<string, string[]> = {}; // 그래픽으로 뺐지만 사진을 보니 실사인 장면 → 다시 쓴다
  for (const src of todo) {
    const scenes = src.scenes.filter((c) => !c.off && (sceneUsable(c) || cgExcluded(c.excluded)));
    if (!scenes.length) {
      found[src.id] = [];
      continue;
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "maystudio-cg-"));
    try {
      const parts: Array<{ text: string } | { jpeg: string }> = [];
      for (const [k, c] of scenes.entries()) {
        const out = path.join(dir, `${k}.jpg`);
        await run(
          FFMPEG,
          ["-hide_banner", "-loglevel", "error", "-y", "-ss", ((c.start + c.end) / 2).toFixed(2), "-i", projectFilePath(projectId, src.file!), "-frames:v", "1", "-vf", "scale=240:-2", out],
          { timeout: 30_000, env: FFMPEG_ENV },
        );
        parts.push({ text: `장면 ${k + 1}` }, { jpeg: (await fs.readFile(out)).toString("base64") });
      }
      const raw = await askImages(
        settings.geminiKey,
        parts,
        `쇼핑 숏폼 재료 영상의 장면 사진들이야(장면 1~${scenes.length}).
실제 카메라로 찍은 장면이 아닌 것을 골라: 3D 렌더 · 제품 광고 그래픽(흰색·단색 배경에 제품만 떠 있거나 돌아가는 화면) · 제조사 홍보 영상 화면.
사람이나 손이 제품을 실제로 다루는 장면, 매장·전시장에서 실제로 찍은 장면은 고르지 않는다.
JSON 하나만, 장면 번호(숫자)만: { "cg": [2, 5] }`,
      );
      const nums = (Array.isArray(raw.cg) ? raw.cg : []).map((x) => Number(String(x).replace(/\D/g, ""))).filter((n) => n >= 1 && n <= scenes.length);
      found[src.id] = nums.map((n) => scenes[n - 1].id);
      revive[src.id] = scenes.filter((c, k) => cgExcluded(c.excluded) && !nums.includes(k + 1)).map((c) => c.id);
    } catch (error) {
      console.warn("[shop] cg check", src.id, error); // 못 가려도 컷 짜기는 이어 간다 (다음에 다시 봄)
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  if (!Object.keys(found).length) return;
  await updateProject(projectId, (p) => ({
    ...p,
    shop: {
      ...shopOf(p),
      sources: shopOf(p).sources.map((s) =>
        s.id in found
          ? {
              ...s,
              cgCheck: CG_CHECK_VERSION,
              scenes: s.scenes.map((c) =>
                found[s.id].includes(c.id)
                  ? c.excluded
                    ? c
                    : { ...c, excluded: CG_EXCLUDE }
                  : revive[s.id]?.includes(c.id)
                    ? { ...c, excluded: undefined, hasText: true } // 로고·글자는 남아 있으니 글자 지우기 대상으로
                    : c,
              ),
            }
          : s,
      ),
    },
  }));
}

/**
 * 메이 12/29 「1번 화면 영상은 왜 이렇게 깜박거려」 → 「자동으로 고쳐 줘」:
 * 전시장 LED 조명을 찍은 영상은 3프레임마다 밝기가 크게 오르내린다(144→137→123…). 영상마다 한 번 재서,
 * 깜박이면 ffmpeg deflicker 로 고친 사본(src-…-df.mp4)을 만들어 file 로 쓴다(받은 파일은 origFile 로 남김). 돈 안 듦.
 */
const FLICKER_LIMIT = 2.5; // 프레임 밝기의 「이웃 평균과 차이」 중앙값 — 깜박이는 영상 ~8, 보통 영상 <1
async function fixFlicker(projectId: string): Promise<void> {
  if (!FFMPEG) return; // 웹사이트판: 컴퓨터 프로그램(ffmpeg)이 없어 이 점검은 건너뛴다
  const project = await getProject(projectId);
  const todo = shopOf(project).sources.filter((s) => s.picked && s.file && s.status === "split" && !s.flickerChecked);
  if (!todo.length) return;
  const run = promisify(execFile);
  const done: Record<string, { file?: string; origFile?: string }> = {};
  for (const src of todo) {
    const input = projectFilePath(projectId, src.file!);
    try {
      const dur = src.durationSec || 10;
      const diffs: number[] = [];
      for (const at of [0.2, 0.5, 0.8]) {
        const r = await run(
          FFMPEG,
          ["-hide_banner", "-ss", Math.max(0, dur * at - 0.75).toFixed(2), "-t", "1.5", "-i", input, "-vf", "scale=64:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-an", "-f", "null", "-"],
          { timeout: 60_000, env: FFMPEG_ENV, maxBuffer: 8 * 1024 * 1024 },
        );
        const ys = [...`${r.stdout}${r.stderr}`.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
        for (let i = 1; i + 1 < ys.length; i++) diffs.push(Math.abs(ys[i] - (ys[i - 1] + ys[i + 1]) / 2));
      }
      const median = diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)] ?? 0;
      if (median < FLICKER_LIMIT) {
        done[src.id] = {};
        continue;
      }
      const rel = `shop/src-${src.id}-df.mp4`;
      await run(
        FFMPEG,
        ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vf", "deflicker=size=5:mode=pm", "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "copy", projectFilePath(projectId, rel)],
        { timeout: 600_000, env: FFMPEG_ENV },
      );
      console.info(`[shop] deflicker ${src.id} (흔들림 ${median.toFixed(1)})`);
      done[src.id] = { file: rel, origFile: src.file };
    } catch (error) {
      console.warn("[shop] flicker", src.id, error); // 못 고쳐도 원본으로 이어 간다 (다음에 다시 봄)
    }
  }
  if (!Object.keys(done).length) return;
  await updateProject(projectId, (p) => ({
    ...p,
    shop: { ...shopOf(p), sources: shopOf(p).sources.map((s) => (s.id in done ? { ...s, flickerChecked: true, ...done[s.id] } : s)) },
  }));
}

/** 사람(손·몸)이 나오는 장면인지 — 장면 설명 기준 (여는 컷은 실사 행동 장면만, 메이 12/29) */
// 「손」이 안 적혀도 손으로 하는 동작(빼내기·넣기·붙이기…)이면 실사로 본다 — 「파우치 밖으로 SSD를 빼내는 모습」이 빠졌었다
const PERSON_RE = /손|손가락|양손|남성|여성|남자|여자|사람|아이|쥐|잡고|잡아|들고|들어 |꺼내|빼내|빼낸|집어|꽂|넣는|넣어|붙이|붙여|부착하|밀어|당겨|열어|여는|펼치|펼쳐/;

export async function planCuts(projectId: string, settings: Settings): Promise<Project> {
  if (!(await getProject(projectId)).scenes.some((s) => s.audioFile)) throw new BadRequestError("나레이션을 먼저 만들어 주세요.");
  await markCgScenes(projectId, settings); // 그래픽 장면을 먼저 빼 두고 그다음 프로젝트를 읽는다
  await fixFlicker(projectId);
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const clips = usableClips(shop);
  if (clips.length < 4) throw new BadRequestError("쓸 장면이 너무 적어요. 영상을 더 담아 장면을 나눠 주세요.");
  // 첫 컷(후킹) = 제품을 물·음료에 넣어 녹는 장면 (메이 12/27 「큐브를 물에 넣어서 녹는 게 보이는 게 후킹이 되지」).
  // 제미나이가 붓기·완성 장면을 골라도, 넣기·녹기 장면이 있으면 맨 앞으로.
  // 점수: 녹아 퍼지는 게 보임 +2 · 넣는 순간 +1 · 물·생수·얼음물(투명) +1 · 젓기·불투명 컵 -2
  const hookScore = (d: string) =>
    (/퍼지|녹아내|풀리|녹으|녹이며|녹는/.test(d) ? 2 : 0) + (/넣|떨어뜨|퐁당/.test(d) ? 1 : 0) + (/물|생수|얼음/.test(d) ? 1 : 0) - (/저어|젓|스테인리스|머그/.test(d) ? 2 : 0);
  // 메이 12/28 「대본 대사에만 맞춰서 첫 후킹 장면부터 엉망」: 녹는 장면 규칙은 레퍼 첫 장면이 녹이기·물일 때만 (다른 제품엔 안 맞음)
  // 「컵」만 들어가도 녹이기로 잘못 봤다(12/28 양치컵 1번 컷이 「물로 헹구기」로) → 녹이기·녹는 장면일 때만
  const meltRef = /녹/.test(shop.ref.shots[0]?.scene ?? "");
  let hooks = clips
    .filter((c) => meltRef && !c.problem && hookScore(c.desc) >= 2 && c.end - c.start >= 0.8)
    .sort((a, b) => hookScore(b.desc) - hookScore(a.desc) || b.end - b.start - (a.end - a.start))
    .map(clipKey);
  // 메이 12/28 「1번 컷은 레퍼런스랑 같은 행동 하는 걸로 — 계속 그게 안 나옴」: 낱말 겹치기로는 못 찾았다(「접혀있는 컵을 여는」 ↔ 「접힌 컵의 뚜껑을 연다」)
  // → 레퍼 첫 장면과 같은 동작 장면만 따로 제미나이에게 고르게 한다(약 1원). 이 장면들이 1번 컷 1순위(레퍼 원본 대조보다 먼저).
  const r1Scene = shop.ref.shots[0]?.scene ?? "";
  // 메이 12/28 「첫 1,2 장면은 레퍼런스와 같은 영상이나 같은 행동으로 연다 — 대사와 상관없이」: 2번 컷은 레퍼 둘째 장면과 같은 동작
  const r2Scene = shop.ref.shots[1]?.scene ?? "";
  let hooks2: string[] = [];
  if (!hooks.length && r1Scene) {
    // 메이 12/29 「왜 첫 컷이 이런 게」: 흰 배경 3D 제품 그래픽(설명엔 「SSD가 파우치로 슬라이딩」)이 1번 컷이 됐다.
    // 여는 컷은 사람 손이 나오는 실사 장면만 — 손·사람이 안 적힌 장면(그래픽·제품만 도는 화면)은 뺀다(남는 게 3개 미만이면 그대로).
    const all = clips.filter((c) => !c.problem && c.end - c.start >= 0.5);
    const human = all.filter((c) => PERSON_RE.test(c.desc));
    const cand = human.length >= 3 ? human : all;
    try {
      const r = await askText(
        settings.geminiKey,
        `쇼핑 숏폼 첫 장면(후킹) 고르기. 제품: ${shop.ref.info.product}
잘된 영상(레퍼)의 첫 장면: "${r1Scene}"${r2Scene ? `\n레퍼의 둘째 장면: "${r2Scene}"` : ""}
아래 장면 중 레퍼 첫 장면과 같은 동작(같은 손동작·같은 상태 변화)을 하는 장면을 잘 맞는 순서로 최대 5개 골라. 비슷한 동작이 없으면 제품을 쓰는 가장 가까운 행동 장면.${r2Scene ? "\n레퍼 둘째 장면과 같은 동작 장면도 따로 최대 5개(picks2). 첫 장면 고른 것과 겹치지 않게." : ""}
${cand.map((c, k) => `${k + 1}. ${(c.end - c.start).toFixed(1)}초 · ${c.desc}`).join("\n")}
JSON 하나만, 장면 번호(숫자)만: { "picks": [3, 7, 1]${r2Scene ? `, "picks2": [5, 2]` : ""} }`,
      );
      hooks = pickNums(r, cand).map(clipKey);
      hooks2 = pickNums({ picks: r.picks2 }, cand)
        .map(clipKey)
        .filter((id) => !hooks.slice(0, 1).includes(id));
    } catch (error) {
      console.warn("[shop] r1 hook pick", error);
    }
  }
  // 첫 컷이 녹는 장면(0.8배로 늘려도)보다 길면 자막 조각 경계에서 둘로 나눠 녹는 장면 두 개로 채운다
  // (메이 12/27 「첫 자막 둘로 나눠서 녹는 장면으로 채워줘」 · 키트 ⑧ 「자막 줄을 장면 길이에 맞게 다시 나눈다」).
  // 짧은 자막 조각들이 0.9초 규칙으로 한 컷에 합쳐진 경우라, 이어진 동작(녹기→녹기) 최소 0.7초로 다시 가른다.
  const lines = subtitleLines(project);
  const units = cutUnits(lines);
  let hookSplit = false;
  const hookLen = Math.max(0, ...clips.filter((c) => hooks.includes(clipKey(c))).map((c) => c.end - c.start));
  const first = units[0];
  if (first && hooks.length >= 2 && (first.end - first.start) * MIN_SLOW_RATE > hookLen) {
    const inner = lines.filter((l) => l.sceneId === first.sceneId && l.start > first.start + 0.01 && l.start < first.end - 0.01);
    const mid = (first.start + first.end) / 2;
    const at = inner
      .filter((l) => l.start - first.start >= 0.7 && first.end - l.start >= 0.7)
      .sort((a, b) => Math.abs(a.start - mid) - Math.abs(b.start - mid))[0];
    if (at) {
      const head = lines.filter((l) => l.sceneId === first.sceneId && l.start >= first.start - 0.01 && l.start < at.start - 0.01).map((l) => l.text).join(" ");
      const tail = lines.filter((l) => l.sceneId === first.sceneId && l.start >= at.start - 0.01 && l.start < first.end - 0.01).map((l) => l.text).join(" ");
      units.splice(0, 1, { ...first, end: at.start, text: head }, { ...first, chunk: at.chunk, start: at.start, text: tail });
      hookSplit = true;
    }
  }
  // 키트 ⑧ 「레퍼 컷 흐름이 먼저」: 우리 자막 줄이 레퍼의 어느 자리인지(시간 비율) → 레퍼가 거기 깐 장면
  const total = units.at(-1)?.end ?? 1;
  const refDur = shop.ref.durationSec ?? 0;
  const refShots = shop.ref.shots.map((r) => {
    const [a, b] = r.t.split(/[–-]/).map(Number);
    return { a, b, scene: r.scene, role: r.role };
  });
  const refAt = (u: { start: number; end: number }) => (refDur ? (((u.start + u.end) / 2) / total) * refDur : 0);
  const refShotAt = (t: number) => refShots.find((r) => t >= r.a && t < r.b) ?? refShots.at(-1);
  // 레퍼 원본(키트 ⑥ 원본대조 80↑)이 있으면 레퍼가 그 자리에 쓴 원본 장면이 1순위
  const originals = shop.sources.filter((s) => s.picked && s.status === "split" && s.refHits?.length && originalVerdict(s.refHits as [number, number, number][]).level === "original");
  const originalPick = units.map((u) => {
    const sec = Math.floor(refAt(u));
    let best: { sourceId: string; clipId: string; srcT: number; flip: boolean; score: number } | null = null;
    for (const s of originals) {
      const h = s.refHits![Math.min(sec, s.refHits!.length - 1)];
      if (!h || h[0] < ORIGINAL_SCORE || (best && best.score >= h[0])) continue;
      const clip = clips.find((c) => c.sourceId === s.id && h[1] >= c.start && h[1] < c.end);
      if (clip) best = { sourceId: s.id, clipId: clip.clipId, srcT: h[1], flip: h[2] === 1, score: h[0] };
    }
    return best;
  });
  const srcLetter = new Map([...new Set(clips.map((c) => c.sourceId))].map((id, i) => [id, String.fromCharCode(65 + i)]));
  const textScene = new Set(
    shop.sources.flatMap((s) => s.scenes.filter((c) => textOnlyExclude(c.excluded)).map((c) => `${s.id}:${c.id}`)),
  );
  const clipList = clips
    .map((c, i) => `C${i + 1} [영상${srcLetter.get(c.sourceId)}${c.problem ? " · 문제 장면" : ""}${textScene.has(`${c.sourceId}:${baseClipId(c.clipId)}`) ? " · 글자 있음" : ""}] (${(c.end - c.start).toFixed(1)}초): ${c.desc}`)
    .join("\n");
  // 레퍼 장면 분석 전체 (몇 초 · 역할 · 장면 · 그때 대사) — 컷은 이 흐름을 먼저 따른다
  const refList = shop.ref.shots.map((r, i) => `R${i + 1} ${r.t}초 [${r.role}] ${r.scene}${r.line ? ` / 대사: ${r.line}` : ""}`).join("\n");
  const unitList = units
    .map((u, i) => {
      const r = refShotAt(refAt(u));
      const k = r ? shop.ref.shots.findIndex((x) => x.scene === r.scene && x.t) + 1 : 0;
      // 3번 줄부터는 레퍼 시간 자리를 알려 주지 않는다 — 알려 주면 자막보다 그 자리를 따라갔다 (메이 12/28 「맥세이프 자리에」에 두께 장면)
      return `${i + 1}. (${(u.end - u.start).toFixed(1)}초) ${u.text}${r && i < 2 ? `  ← 같은 자리 레퍼 R${k}: ${r.scene}` : ""}`;
    })
    .join("\n");
  const raw = await askText(
    settings.geminiKey,
    `쇼핑 숏폼 편집. 자막 줄마다 화면에 깔 장면을 골라. 제품: ${shop.ref.info.product}
핵심 소구점: ${shop.ref.info.hero} / 차별점: ${shop.ref.info.diff}

레퍼(잘된 영상) 장면 분석 — 컷은 이 흐름을 따른다:
${refList}

우리 자막 줄(컷):
${unitList}

장면 목록:
${clipList}

순서:
1) 1·2번 줄은 대사와 상관없이 레퍼 R1·R2와 같은 화면(레퍼 원본이 담긴 영상이면 바로 그 장면, 없으면 같은 동작)으로 연다.
2) 3번 줄부터는 그 줄의 자막이 말하는 것을 화면이 보여 줘야 한다(예: "폰 뒤에 붙인다" → 폰 뒷면에 붙이는 장면, "케이블만 꽂으면" → 케이블 꽂는 장면). 자막 내용이 먼저, 레퍼 장면은 역할(후킹·문제·과정·결과)을 참고할 때만.
   자막 줄이 문장 중간에서 끊겼으면(예: "맥세이프 자리에" + 다음 줄 "자석으로 착 대 주기만 하면") 앞뒤 줄을 이어 읽고 그 문장이 말하는 동작을 보여 준다.
   앞 줄과 거의 같아 보이는 화면(같은 동작·같은 구도, 예: 두께 보여 주기 다음에 또 두께 보여 주기)을 바로 이어 붙이지 않는다.
3) 1·2번 줄은 사람 손이 나오는 실사 장면만 쓴다 — 흰 배경에 제품만 떠 있거나 도는 화면·3D 그래픽·광고 그래픽은 1·2번 줄에 쓰지 않는다.
   1번 줄(후킹)은 레퍼 R1(첫 장면)과 같은 행동·같은 화면으로 시작한다: R1에서 손이 하는 동작과 같은 동작을 하는 장면(레퍼 원본이 담긴 영상이면 바로 그 장면), 없으면 R1과 가장 비슷한 동작 장면. 그리고 반드시 「행동」 장면: 손이 제품의 핵심 기능을 하고 있는 순간(예: 정리대에 팩트를 착착 꽂아 정리함 · 칸막이를 밀어 옮김 · 넣고 빼기). 이미 정리된 모습·전경·제품만 놓여 있는 화면·가리키기만 하는 손은 1번 줄에 쓰지 않는다. 대사가 사연·감탄이어도 화면은 제품을 쓰는 행동이다. 2·3번 줄도 행동 장면 먼저(서로 다른 행동으로).
규칙: 손과 제품 위주 — 얼굴 크게·카메라 보고 말하기 피하기 · 담은 영상(영상A·B·C…)을 고루 섞고 같은 영상을 이어 붙이지 않기 · 장면 길이가 자막 줄보다 너무 짧지 않게 · 「글자 있음」 장면도 써도 된다(나중에 글자를 지움) · 「문제 장면」 표시가 붙은 장면은 다른 상품이라 문제(불편)를 말하는 줄에만 쓴다.
JSON 하나만: { "needs": ["줄마다 R번호 + 보여야 할 화면", …], "picks": [ ["C3","C7","C1"], … 자막 줄 수만큼, 줄마다 좋은 순서로 3개 ], "lookalike": [ ["C1","C5","C9"], … 거의 같아 보이는 장면끼리(같은 동작·같은 구도) 묶음, 없으면 [] ] }`,
  );
  const picks = (Array.isArray(raw.picks) ? raw.picks : Array.isArray(raw.list) ? raw.list : []) as unknown[];
  const ranked = units.map((_, i) =>
    (Array.isArray(picks[i]) ? (picks[i] as unknown[]) : [])
      .map((x) => Number(str(x, 6).replace(/\D/g, "")) - 1)
      .filter((n) => n >= 0 && n < clips.length)
      .map((n) => clipKey(clips[n])),
  );
  // 3번 컷부터 레퍼 원본 장면은 제미나이가 그 줄 자막에 맞다고 고른 3개 안에 있을 때만 쓴다 (아래 originalPick)
  const aiTop = ranked.map((r) => r.slice(0, 3));
  // 거의 같아 보이는 장면 묶음 → 바로 옆 컷에 이어 붙이지 않는다 (메이 12/28 「1·2·3 같은 컷」)
  const lookGroup = new Map<string, number>();
  (Array.isArray(raw.lookalike) ? raw.lookalike : []).forEach((g: unknown, gi: number) => {
    if (!Array.isArray(g) || g.length < 2) return;
    for (const x of g) {
      const n = Number(str(x, 6).replace(/\D/g, "")) - 1;
      if (n >= 0 && n < clips.length) lookGroup.set(clipKey(clips[n]), gi);
    }
  });
  // 메이 12/28 「첫 장면은 행동으로 — 착착 정리하는 모습이 나와야」: 1번 컷 후보를 행동 장면 먼저로
  const act = (d: string) =>
    (/꽂|끼우|끼워|넣|꺼내|정리하|옮기|옮겨|밀어|밀며|당기|접|펼치|조절하|세우|채우|차곡/.test(d) ? 2 : 0) +
    (/손/.test(d) ? 1 : 0) -
    (/전경|배치된|놓인|놓여|정돈된 모습|정리된 모습|가리키|짚/.test(d) ? 2 : 0);
  // 메이 12/28 「어」(앞부분 2~3번 컷도 행동 장면 먼저): 1~3번 컷 후보를 행동 장면 먼저로. 앞 컷에 올린 장면은 다음 컷에 또 올리지 않는다
  if (ranked.length && !hooks.length) {
    const actions = clips.filter((c) => !c.problem && act(c.desc) >= 2 && c.end - c.start >= 0.8).sort((a, b) => act(b.desc) - act(a.desc) || b.end - b.start - (a.end - a.start));
    const taken = new Set<string>();
    // 메이 12/28 「첫 후킹 영상은 레퍼런스의 행동이나 영상과 같은 컷으로 시작」: 1번 컷은 레퍼 R1 장면 설명과 낱말이 많이 겹치는 행동 장면을 맨 앞으로
    const words = (t: string) => new Set((t.match(/[가-힣A-Za-z]{2,}/g) ?? []).map((w) => w.replace(/(을|를|이|가|은|는|에|에서|으로|로|와|과|의|하는|하며|한다|모습)$/, "")).filter((w) => w.length >= 2));
    const r1 = words(shop.ref.shots[0]?.scene ?? "");
    const likeR1 = (d: string) => [...words(d)].filter((w) => r1.has(w)).length;
    for (let k = 0; k < Math.min(3, ranked.length); k++) {
      const fromAi = ranked[k].filter((id) => !taken.has(id) && act(clips.find((c) => clipKey(c) === id)?.desc ?? "") >= 2);
      if (k === 0 && r1.size) {
        const near = clips
          .filter((c) => !c.problem && c.end - c.start >= 0.6 && likeR1(c.desc) >= 2 && act(c.desc) >= 0)
          .sort((a, b) => likeR1(b.desc) - likeR1(a.desc) || act(b.desc) - act(a.desc))
          .map(clipKey);
        // 제미나이가 R1과 같은 동작으로 고른 것(겹침 2↑)을 먼저, 그다음 낱말이 많이 겹치는 장면
        const aiNear = ranked[0].filter((id) => near.includes(id));
        fromAi.unshift(...[...aiNear, ...near].filter((id) => !fromAi.includes(id)).slice(0, 3));
      }
      // 3번 컷은 자막에 맞아야 해서 그 줄 후보 밖의 행동 장면을 끌어오지 않는다 (메이 12/28)
      const head = [...new Set([...fromAi, ...(k < 2 ? actions.map(clipKey).filter((id) => !taken.has(id)) : [])])].slice(0, 3);
      if (head.length) {
        ranked[k] = [...head, ...ranked[k].filter((id) => !head.includes(id))];
        taken.add(head[0]);
      }
    }
  }
  if (ranked.length && hooks.length) ranked[0] = [...hooks.slice(0, 3), ...ranked[0].filter((id) => !hooks.slice(0, 3).includes(id))];
  // 첫 자막을 나눴으면 둘째 조각도 같은 동작(녹는 장면·레퍼 첫 장면 동작)으로 — 첫 조각과 다른 장면
  if (hookSplit && ranked.length > 1) ranked[1] = [...hooks.slice(1, 5), ...ranked[1].filter((id) => !hooks.slice(1, 5).includes(id))];
  else if (hooks2.length && ranked.length > 1) ranked[1] = [...hooks2.slice(0, 3), ...ranked[1].filter((id) => !hooks2.slice(0, 3).includes(id))];
  // 1번 컷(나눴으면 2번까지)은 레퍼 첫 장면과 같은 동작이 먼저 — 원본 대조로 잡힌 장면이 그 동작이 아니면 덮지 않는다
  // 메이 12/28 「첫 1,2 장면은 레퍼런스와 같은 영상이나 같은 행동으로 — 대사와 상관없이」:
  //  1·2번 컷은 원본 대조(80점↑, 같은 영상 같은 순간)가 있으면 그게 1순위, 없으면 위의 같은 동작 장면.
  //  3번 컷부터는 원본 장면도 그 줄 자막에 맞을 때만(제미나이 후보 3개 안) — 레퍼 시간 자리만 보고 덮으면
  //  대본 속도가 레퍼와 달라 「폰 뒤에 달아」에 두께 장면이 들어갔다 (메이 12/28 「애초에 잘 배치했어야」).
  const OPEN_CUTS = 2;
  ranked.forEach((r, i) => {
    const o = originalPick[i];
    if (o && i >= OPEN_CUTS && !aiTop[i]?.includes(clipKey(o))) originalPick[i] = null;
    else if (o) ranked[i] = [clipKey(o), ...r.filter((id) => id !== clipKey(o))];
  });
  const planned = assignCuts(units, clips, ranked, { lookalike: (id) => lookGroup.get(id), openCuts: OPEN_CUTS });
  const warnings = planned.warnings;
  // 원본 장면이 뽑힌 컷은 레퍼가 쓴 바로 그 순간부터(장면 경계 안에서) · 반전도 레퍼대로
  const cuts = planned.cuts.map((c, i) => {
    const o = originalPick[i];
    if (!o || clipKey(o) !== clipKey(c)) return c;
    const need = (c.end - c.start) * c.rate;
    const clip = clips.find((x) => clipKey(x) === clipKey(c))!;
    const clipStart = Math.max(clip.start, Math.min(o.srcT - need / 2, clip.end - need));
    return { ...c, clipStart: Math.round(clipStart * 100) / 100, flip: o.flip || undefined };
  });
  return updateProject(projectId, (p) => ({
    ...p,
    shop: {
      ...shopOf(p),
      cuts: cuts.map((c) => ({ ...c, text: c.text.slice(0, 200) })),
      checks: [...warnings, ...checkCuts(cuts)].slice(0, 40),
      draftNo: shopOf(p).draftNo + 1,
      confirmed: false,
      cutReview: undefined,
      step: "edit",
    },
  }));
}

/** 원본 대조 결과 저장 (브라우저가 잰 레퍼 1초마다 [점수, 소스 초, 반전]) */
export async function saveMatch(projectId: string, sourceId: string, hits: Array<[number, number, number]>): Promise<Project> {
  const clean = hits.slice(0, 400).map((h) => [Math.max(0, Math.min(100, Number(h[0]) || 0)), Math.max(0, Number(h[1]) || 0), h[2] ? 1 : 0] as [number, number, number]);
  const { best } = originalVerdict(clean);
  return updateProject(projectId, (p) => patchSource(p, sourceId, { refHits: clean, refMatch: Math.round(best) }));
}

/** 컷 하나 장면 바꾸기 (화면의 문장별 장면 바꾸기) */
/** 소스 장면마다 튀는 시각 저장 (브라우저가 프레임마다 잼) — 컷 짜기가 튀는 곳 사이 조각만 쓴다. */
export async function saveSourceJumps(projectId: string, sourceId: string, scenes: Array<{ id: string; jumps: number[]; still?: boolean }>): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    return {
      ...p,
      shop: {
        ...shop,
        sources: shop.sources.map((s) =>
          s.id !== sourceId
            ? s
            : {
                ...s,
                jumpScanned: true,
                // 잰 장면만 바꾼다 (나중에 글자 장면만 더 잴 때 앞서 잰 장면을 지우지 않게) · 잰 장면은 튐이 없어도 [] 로 남겨 「잼」 표시
                scenes: s.scenes.map((c) => {
                  const got = scenes.find((x) => x.id === c.id);
                  if (!got) return c;
                  const j = got.jumps.filter((t) => Number.isFinite(t) && t > c.start && t < c.end).slice(0, 80);
                  return { ...c, jumps: j.map((t) => Math.round(t * 100) / 100), still: got.still || undefined };
                }),
              },
        ),
      },
    };
  });
}

/** 튀는 곳 피하기: 브라우저가 컷마다 장면 안에서 찾은 튀는 시각 → 컷 구간을 튀지 않는 조각으로 옮긴다. */
export async function fixJumps(projectId: string, list: Array<{ index: number; jumps: number[] }>, keepScenes = false): Promise<Project> {
  void keepScenes; // 예전 「전체 점검만 장면 유지」 — 이제 어디서든 장면을 바꾸지 않는다
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const notes: string[] = [];
    // 앞 컷을 바꾼 결과를 보고 다음 컷을 고른다(이웃 같은 영상·같은 장면 두 번 막기)
    const cuts = [...shop.cuts];
    cuts.forEach((c, i) => {
      cuts[i] = fixOne(c, i);
    });
    function fixOne(c: (typeof cuts)[number], i: number): (typeof cuts)[number] {
      // 한 장면으로 이어 쓴 컷 묶음은 건너뛴다(묶음 전체 구간은 「✂ 쓰는 구간」에서)
      if (c.joinPrev || cuts[i + 1]?.joinPrev) return c;
      const hit = list.find((x) => x.index === i);
      const scene = shop.sources.find((s) => s.id === c.sourceId)?.scenes.find((x) => x.id === baseClipId(c.clipId));
      if (!hit || !scene) return c;
      // 방금 잰 튐 + 장면 나눌 때 이미 찾아 둔 튐을 같이 본다 (메이 12/28 「튀는 구간은 못 잡으면서」: 장면에 적힌 튐이 있는데 새로 재서 놓치면 그냥 넘어갔다)
      const known = [...hit.jumps, ...(scene.jumps ?? [])].filter((t) => Number.isFinite(t));
      const all = [...new Set(known.map((t) => Math.round(t * 100) / 100))].sort((a, b) => a - b).slice(0, 80);
      if (!all.length) return c;
      // 메이 12/28 「일부러 길게 두 장면 넣는 경우도 있으니 알림 안 해도 돼」: 장면 밖까지 쓰는 컷은 손대지 않는다
      const bounds = clipBounds(scene, c.clipId);
      if (c.clipStart < bounds.start - 0.02 || c.clipStart + (c.end - c.start) * c.rate > bounds.end + 0.02) return c;
      const r = avoidJumps(c, bounds, all.filter((t) => t > bounds.start + 0.01));
      // 메이 12/28 「왜 마음대로 장면을 바꿔? 튀는 구간 있어도 장면은 바꾸면 안 되는 거지」: 점검은 어디서든 장면을 바꾸지 않는다 — 같은 장면 안에서 옮기거나 알리기만
      if (!r.ok) {
        // 튀지 않게 옮길 수 없으면 그대로 둔다 — 알림 없음 (메이 12/28 「이건 일부러 길게 두 컷 넣는 경우도 있으니 알림 안 해도 되겠네」)
        return c;
      }
      if (!r.moved) return c;
      notes.push(`${i + 1}번 컷: 화면이 바뀌는 부분을 빼고 잘라냈어요.`);
      return { ...r.cut, erasedFile: undefined, erasedSec: undefined };
    }
    // 이번에 안 본 컷의 튐 알림은 남겨 둔다(컷 하나 바꾼 뒤 검사하면 다른 컷 알림이 지워지던 것)
    const checked = new Set(list.map((x) => x.index + 1));
    const kept = (shop.checks ?? []).filter((x) => /튀/.test(x) && !checked.has(Number(x.match(/^(\d+)번/)?.[1])));
    const base = checkCuts(cuts).filter((x) => !/튀/.test(x));
    return { ...p, shop: { ...shop, cuts, checks: [...base, ...kept, ...notes].slice(0, 40), jumpChecked: shop.draftNo } };
  });
}

/**
 * 이어진 장면 바꾸기 (메이 12/28 「2·3번이 같은 영상으로 보이는데」): 다른 계정 파일이어도 원래 한 촬영에서 바로 이어지는 두 컷은
 * 같은 영상을 이어 붙인 것과 같다 → 뒤 컷을 다른 장면으로 바꾼다. 찾기는 브라우저(무료)가 하고 목록만 받는다.
 * 바꿀 장면은 지금 장면 설명과 낱말이 많이 겹치는 것(뜻이 비슷하게) · 이웃과 다른 영상 · 길이 충분 · 안 쓴 장면.
 */
export async function fixContinuous(projectId: string, list: number[]): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const cuts = [...shop.cuts];
    const notes: string[] = [];
    const words = (d: string) => new Set(d.split(/[^가-힣a-zA-Z0-9]+/).filter((w) => w.length >= 2));
    for (const i of [...new Set(list)].sort((a, b) => a - b)) {
      const c = cuts[i];
      if (!c || i === 0) continue;
      const need = c.end - c.start;
      const used = new Set(cuts.map((x) => clipKey(x)));
      // 이어진 상대(앞 컷)와 같은 촬영일 수 있는 영상도 피한다: 앞 컷 영상 + 이 컷 영상 둘 다 빼고 고른다
      const avoid = new Set([cuts[i - 1]?.sourceId, cuts[i + 1]?.sourceId, c.sourceId]);
      const now = words(usableClips(shop).find((x) => x.sourceId === c.sourceId && x.clipId === c.clipId)?.desc ?? "");
      const overlap = (d: string) => [...words(d)].filter((w) => now.has(w)).length;
      const alt = usableClips(shop)
        .filter(
          (x) =>
            !x.problem &&
            !used.has(clipKey(x)) &&
            !avoid.has(x.sourceId) &&
            (x.end - x.start) / need >= MIN_SLOW_RATE,
        )
        .sort((a, b) => overlap(b.desc) - overlap(a.desc) || b.end - b.start - (a.end - a.start))[0];
      if (!alt) {
        notes.push(`${i}·${i + 1}번 컷이 원래 한 영상에서 이어진 장면이에요 — ${i + 1}번을 다른 장면으로 바꿔 주세요`);
        continue;
      }
      const rate = Math.min(1, Math.max(MIN_SLOW_RATE, (alt.end - alt.start) / need));
      cuts[i] = { ...c, sourceId: alt.sourceId, clipId: alt.clipId, clipStart: alt.start, clipEnd: alt.end, rate, erasedFile: undefined, erasedSec: undefined, flip: undefined };
      notes.push(`${i}·${i + 1}번 컷이 원래 한 영상에서 이어진 장면이라 ${i + 1}번을 다른 장면으로 바꿨어요`);
    }
    const base = checkCuts(cuts);
    return { ...p, shop: { ...shop, cuts, checks: [...base, ...shop.checks.filter((x) => /튀/.test(x)), ...notes].slice(0, 40), confirmed: false } };
  });
}

/**
 * 안 맞는 컷 검사 (메이 12/28 「한 장으로 모아 보고 확인한 걸 웹에서도 스스로」):
 * 컷마다 화면 한 장 + 자막을 AI에게 보여 주고, 자막과 안 맞는 컷 + 바꿀 장면(쓸 수 있는 장면 중)을 고르게 한다.
 * 추천은 길이(0.8배까지 늘려 채움)·앞뒤 컷과 같은 영상 아님을 확인한 것만 남긴다.
 */
export async function reviewCuts(projectId: string, settings: Settings, frames: string[]): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  if (!shop.cuts.length) throw new BadRequestError("컷을 먼저 짜 주세요.");
  const clips = usableClips(shop);
  // 직접 고른 구간(조각 아님)도 원래 장면 설명으로 보여 준다
  const desc = (c: { sourceId: string; clipId: string }) =>
    clips.find((x) => x.sourceId === c.sourceId && x.clipId === c.clipId)?.desc ??
    shop.sources.find((x) => x.id === c.sourceId)?.scenes.find((x) => x.id === baseClipId(c.clipId))?.desc ??
    "";
  const parts: Array<{ text: string } | { jpeg: string }> = [];
  shop.cuts.forEach((c, i) => {
    parts.push({ text: `컷 ${i + 1} · 자막 "${c.text}" · ${(c.end - c.start).toFixed(1)}초 · 장면 설명: ${desc(c) || c.clipId}` });
    if (frames[i]) parts.push({ jpeg: frames[i] });
  });
  const list = clips.map((c, k) => `${k + 1}. ${(c.end - c.start).toFixed(1)}초 · ${c.desc}`).join("\n");
  const raw = await askImages(
    settings.geminiKey,
    parts,
    `쇼핑 숏폼 컷 검사야. 컷마다 화면 한 장과 그 컷의 자막이 있어. 제품: ${shop.ref.info.product}
자막이 말하는 것과 화면이 안 맞는 컷만 골라(예: 자막은 "물에 헹구면"인데 화면은 커버를 끼우는 중, 자막은 "돌길"인데 화면은 손에 든 제품).
대충 어울리면 고르지 마. 첫 컷은 후킹이라 제품이 크게 보이면 괜찮아.
고른 컷마다 아래 "쓸 수 있는 장면"에서 자막에 맞는 장면 번호를 잘 맞는 순서로 3개까지 추천해(없으면 빈 목록).
쓸 수 있는 장면:
${list}
JSON 하나만: { "bad": [ { "cut": 컷번호, "why": "안 맞는 이유 한 줄(한국어, 40자 안)", "picks": [장면번호, …] } ] }`,
  );
  const bad = (Array.isArray(raw.bad) ? raw.bad : []) as Array<Record<string, unknown>>;
  const review: NonNullable<Shop["cutReview"]> = [];
  // 붙어 있는 컷 두 개가 같이 안 맞으면(예: 6 헹구기·7 돌길) 둘 다 바뀌니까, 옆 컷 같은 영상 검사는 바뀔 컷끼리는 빼고 본다
  const flagged = new Set(bad.map((b) => Number(b.cut) - 1));
  const taken = new Map<number, string>();
  for (const b of [...bad].sort((x, y) => Number(x.cut) - Number(y.cut))) {
    const index = Number(b.cut) - 1;
    const cut = shop.cuts[index];
    if (!cut || review.some((r) => r.index === index)) continue;
    const need = cut.end - cut.start;
    const nums = (Array.isArray(b.picks) ? b.picks : [b.pick]).map(Number);
    // 추천 중 길이(0.8배까지 늘려 채움)·앞뒤 컷과 다른 영상·지금 장면 아님을 지키는 첫 장면
    const pick = nums
      .map((n) => clips[n - 1])
      .find(
        (c) =>
          c &&
          (c.end - c.start) / need >= MIN_SLOW_RATE - 0.001 &&
          [index - 1, index + 1].every((k) => (taken.get(k) ?? (flagged.has(k) ? "" : shop.cuts[k]?.sourceId)) !== c.sourceId) &&
          !(c.sourceId === cut.sourceId && c.clipId === cut.clipId),
      );
    if (pick) taken.set(index, pick.sourceId);
    // 맞는 장면은 있는데 모두 이 자막보다 짧으면 그렇게 알려 준다(12/28 캐리어 6·7번: 헹구기 1.1초·돌길 1.2초 < 자막 1.8초)
    const shortOnly = !pick && nums.some((n) => clips[n - 1] && (clips[n - 1].end - clips[n - 1].start) / need < MIN_SLOW_RATE);
    review.push({
      index,
      why: `${str(b.why, 120) || "자막과 화면이 안 맞아요"}${shortOnly ? " · 맞는 장면은 있지만 이 자막보다 짧아요" : ""}`.slice(0, 160),
      ...(pick ? { suggest: `${pick.sourceId}:${pick.clipId}`, suggestDesc: pick.desc.slice(0, 200) } : {}),
    });
  }
  return updateProject(projectId, (p) => ({ ...p, shop: { ...shopOf(p), cutReview: review.sort((a, b) => a.index - b.index) } }));
}

/** 컷의 「여기부터·여기까지만 쓰기」 (메이 12/28): 같은 영상 안에서 쓰는 구간만 바꾼다. 지운(Vmake) 파일은 다시 지워야 한다. */
/**
 * 이어 쓴 컷 묶음 맞추기 (메이 12/28 「영상을 한 번에 길이 조정 가능하게, 따로따로 하면 중간이 중복되면?」):
 * 묶음 첫 컷의 장면·쓰는 구간(clipStart~clipEnd = 묶음 전체)·반전·확대를 뒤 컷들이 그대로 이어 쓴다. 속도는 묶음 하나로.
 */
type ShopCut = NonNullable<Project["shop"]>["cuts"][number];
export function relinkCuts(cuts: ShopCut[]): ShopCut[] {
  const out = cuts.map((c, i) => (i === 0 && c.joinPrev ? { ...c, joinPrev: undefined } : c));
  for (let h = 0; h < out.length; ) {
    let e = h + 1;
    while (e < out.length && out[e].joinPrev) e += 1;
    if (e - h > 1) {
      const head = out[h];
      const need = out.slice(h, e).reduce((t, c) => t + (c.end - c.start), 0);
      // 쓰는 구간을 직접 길게 고른 묶음(첫 컷 속도 > 1)은 빠르게 틀어 다 넣는다 (메이 12/29)
      const rate = Math.min((head.rate ?? 1) > 1.001 ? MAX_PICK_RATE : 1, Math.max(MIN_SLOW_RATE, (head.clipEnd - head.clipStart) / need));
      let at = head.clipStart;
      for (let k = h; k < e; k += 1) {
        const c = out[k];
        const changed = k > h && (c.sourceId !== head.sourceId || c.clipId !== head.clipId || Math.abs(c.clipStart - at) > 0.005);
        out[k] = {
          ...c,
          sourceId: head.sourceId,
          clipId: head.clipId,
          clipStart: Math.round(at * 1000) / 1000,
          clipEnd: head.clipEnd,
          rate,
          flip: head.flip,
          zoom: head.zoom,
          panX: head.panX,
          panY: head.panY,
          ...(changed ? { erasedFile: undefined, erasedSec: undefined } : {}),
        };
        at += (c.end - c.start) * rate;
      }
    }
    h = e;
  }
  return out;
}
/** 묶음(첫 컷 h부터 이어진 컷들)의 자막 길이 합 */
export function chainNeed(cuts: ShopCut[], h: number): number {
  let e = h + 1;
  while (e < cuts.length && cuts[e].joinPrev) e += 1;
  return cuts.slice(h, e).reduce((t, c) => t + (c.end - c.start), 0);
}
/** 묶음 첫 컷 번호 */
export function chainHead(cuts: ShopCut[], index: number): number {
  let h = index;
  while (h > 0 && cuts[h]?.joinPrev) h -= 1;
  return h;
}

/** 쓰는 구간을 컷보다 길게 고르면 이 배속까지 빠르게 틀어 다 보여 준다 */
const MAX_PICK_RATE = 3;

export async function setCutRange(projectId: string, index: number, clipStart: number, clipEnd: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    if (!shop.cuts[index]) throw new BadRequestError("컷을 찾지 못했어요.");
    index = chainHead(shop.cuts, index);
    const cut = shop.cuts[index];
    const src = shop.sources.find((s) => s.id === cut.sourceId);
    const max = src?.durationSec ?? clipEnd;
    const start = Math.max(0, Math.min(clipStart, max));
    const end = Math.max(start, Math.min(clipEnd, max));
    if (end - start < 0.3) throw new BadRequestError("쓰는 구간이 너무 짧아요. 0.3초 넘게 골라 주세요.");
    const need = chainNeed(shop.cuts, index);
    // 메이 12/29 「원래 길이보다 더 길게 선택하면 배속해서 지정한 구간을 다 넣어줘야 하는데 기본 속도로만 돼」: 1배에서 막혀 있었다 → 3배까지 빠르게
    const rate = Math.min(MAX_PICK_RATE, Math.max(MIN_SLOW_RATE, (end - start) / need));
    const cuts = relinkCuts(shop.cuts.map((c, i) => (i === index ? { ...c, clipStart: start, clipEnd: end, rate, erasedFile: undefined, erasedSec: undefined } : c)));
    return { ...p, shop: { ...shop, cuts, checks: checkCuts(cuts), confirmed: false } };
  });
}

/**
 * 장면 나누기 (메이 12/28 「나눌 때는 브루처럼 엔터 치면 나눠지게」): at 초에서 장면을 둘로 나눈다.
 * 뒤쪽은 새 장면 id. 그 장면을 쓰던 컷은 쓰던 구간이 어느 쪽에 더 걸치는지 보고 그쪽을 가리킨다.
 */
export async function splitScene(projectId: string, sourceId: string, clipId: string, at: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const src = shop.sources.find((x) => x.id === sourceId);
    if (!src) throw new BadRequestError("영상을 찾지 못했어요.");
    const a = src.scenes.find((c) => c.id === baseClipId(clipId));
    if (!a) throw new BadRequestError("장면을 찾지 못했어요.");
    const t = Math.round(at * 100) / 100;
    if (!(t > a.start + 0.1 && t < a.end - 0.1)) throw new BadRequestError("장면 처음·끝에서 0.1초 넘게 떨어진 곳에서 나눠 주세요.");
    let n = src.scenes.length + 1;
    while (src.scenes.some((c) => c.id === `s${n}`)) n += 1;
    const head = { ...a, end: t, jumps: a.jumps?.filter((j) => j < t) };
    const tail = { ...a, id: `s${n}`, start: t, jumps: a.jumps?.filter((j) => j > t) };
    const scenes = src.scenes.flatMap((c) => (c.id === a.id ? [head, tail] : [c])).sort((x, y) => x.start - y.start);
    const cuts = shop.cuts.map((c) => {
      if (c.sourceId !== sourceId || baseClipId(c.clipId) !== a.id) return c;
      const mid = (c.clipStart + c.clipEnd) / 2;
      return { ...c, clipId: mid >= t ? tail.id : head.id };
    });
    return { ...p, shop: { ...shop, sources: shop.sources.map((x) => (x.id === sourceId ? { ...x, scenes } : x)), cuts, checks: checkCuts(cuts) } };
  });
}

/**
 * 장면 합치기 (메이 12/28 「한 컷에 길게 쓸 때도 있는데 너무 잘게 나눠져 있어서」):
 * 그 장면과 바로 다음 장면을 하나로 합친다. 길게 쓰려는 것이라 튀는 곳 조각 나누기도 없앤다.
 * 두 장면을 쓰던 컷은 합친 장면을 그대로 가리키게 바꾼다(쓰던 구간은 그대로).
 */
export async function mergeScene(projectId: string, sourceId: string, clipId: string): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const src = shop.sources.find((x) => x.id === sourceId);
    if (!src) throw new BadRequestError("영상을 찾지 못했어요.");
    const scenes = [...src.scenes].sort((a, b) => a.start - b.start);
    const k = scenes.findIndex((c) => c.id === baseClipId(clipId));
    if (k < 0 || k >= scenes.length - 1) throw new BadRequestError("합칠 다음 장면이 없어요.");
    const a = scenes[k];
    const b = scenes[k + 1];
    const merged = {
      ...a,
      end: Math.max(a.end, b.end),
      desc: [a.desc, b.desc].filter(Boolean).join(" / ").slice(0, 200),
      jumps: undefined,
      hasText: a.hasText || b.hasText || undefined,
      korean: a.korean || b.korean || undefined,
      textBoxes: a.textBoxes || b.textBoxes ? [...(a.textBoxes ?? []), ...(b.textBoxes ?? [])].slice(0, 6) : undefined,
      still: (a.still && b.still) || undefined,
      off: (a.off && b.off) || undefined,
      excluded: a.excluded && b.excluded ? a.excluded : undefined,
    };
    const nextScenes = scenes.flatMap((c, j) => (j === k ? [merged] : j === k + 1 ? [] : [c]));
    const ids = new Set([a.id, b.id]);
    const cuts = shop.cuts.map((c) => (c.sourceId === sourceId && ids.has(baseClipId(c.clipId)) ? { ...c, clipId: a.id } : c));
    return {
      ...p,
      shop: { ...shop, sources: shop.sources.map((x) => (x.id === sourceId ? { ...x, scenes: nextScenes } : x)), cuts, checks: checkCuts(cuts) },
    };
  });
}

/**
 * 컷 합치기 (메이 12/28 「칸 사이에 마우스 올리면 더하기 버튼」): index 컷과 다음 컷을 한 장면으로 길게.
 * 같은 나레이션 문단 안에서만 합친다(영상 만들 때 문단마다 컷을 나눠 쓰기 때문).
 * 장면이 모자라면 원본 영상에서 뒤(모자라면 앞)로 늘린다.
 */
export async function mergeCut(projectId: string, index: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const a = shop.cuts[index];
    const b = shop.cuts[index + 1];
    if (!a || !b) throw new BadRequestError("합칠 다음 컷이 없어요.");
    const src = shop.sources.find((x) => x.id === a.sourceId);
    if (a.sceneId !== b.sceneId) {
      // 나레이션 문단이 바뀌는 곳: 영상은 문단마다 컷을 따로 쓰므로 줄은 둘로 두고, 한 장면 묶음으로 만든다
      // (메이 12/28 「영상을 한 번에 길이 조정 가능하게」) — 장면·쓰는 구간·반전·확대는 묶음 첫 컷 하나로 정한다
      const marked = shop.cuts.map((c, k) => (k === index + 1 ? { ...c, joinPrev: true } : c));
      const h = chainHead(marked, index);
      const head = marked[h];
      const total = src?.durationSec ?? head.clipEnd;
      const need = chainNeed(marked, h);
      let clipStart = head.clipStart;
      let clipEnd = Math.max(head.clipEnd, head.clipStart + need * MIN_SLOW_RATE);
      if (clipEnd > total) {
        clipStart = Math.max(0, clipStart - (clipEnd - total));
        clipEnd = total;
      }
      if ((clipEnd - clipStart) / need < MIN_SLOW_RATE - 0.01) throw new BadRequestError("앞 장면 원본 영상이 짧아서 두 컷을 한 장면으로 이을 수 없어요.");
      marked[h] = { ...head, clipStart: Math.round(clipStart * 100) / 100, clipEnd: Math.round(Math.min(total, Math.max(clipEnd, clipStart + need)) * 100) / 100, erasedFile: undefined, erasedSec: undefined };
      const cuts = relinkCuts(marked);
      return { ...p, shop: { ...shop, cuts, checks: checkCuts(cuts), confirmed: false, cutReview: [] } };
    }
    const need = b.end - a.start;
    const total = src?.durationSec ?? a.clipEnd;
    let clipStart = a.clipStart;
    let clipEnd = Math.max(a.clipEnd, a.clipStart + need);
    if (clipEnd > total) {
      clipStart = Math.max(0, clipStart - (clipEnd - total));
      clipEnd = total;
    }
    const rate = Math.min(1, Math.max(MIN_SLOW_RATE, (clipEnd - clipStart) / need));
    const merged = {
      ...a,
      end: b.end,
      text: `${a.text} ${b.text}`.slice(0, 200),
      clipStart: Math.round(clipStart * 100) / 100,
      clipEnd: Math.round(clipEnd * 100) / 100,
      rate,
      erasedFile: undefined,
      erasedSec: undefined,
    };
    const cuts = relinkCuts(shop.cuts.flatMap((c, i) => (i === index ? [merged] : i === index + 1 ? [] : [c])));
    return { ...p, shop: { ...shop, cuts, checks: checkCuts(cuts), confirmed: false, cutReview: [] } };
  });
}

/**
 * 컷 나누기 (메이 12/28 「나눌 때는 브루처럼 엔터 치면 나눠지게」): 컷 글자에서 at 글자 자리에 가장 가까운 자막 줄 경계에서 둘로.
 * 앞·뒤 컷은 같은 장면을 이어서 쓴다(뒤 컷은 앞 컷이 쓴 만큼 뒤에서 시작). 장면은 뒤에 "이 장면 바꾸기"로 바꾸면 된다.
 */
export async function splitCut(projectId: string, index: number, at: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const c = shop.cuts[index];
    if (!c) throw new BadRequestError("컷을 찾지 못했어요.");
    const lines = subtitleLines(p).filter((l) => l.sceneId === c.sceneId && l.start >= c.start - 0.01 && l.start < c.end - 0.01);
    if (lines.length < 2) throw new BadRequestError("자막 한 줄짜리 컷이라 더 나눌 수 없어요.");
    // 줄 경계마다 글자 자리 → at 에 가장 가까운 경계
    let pos = 0;
    const bounds = lines.slice(1).map((l, k) => {
      pos += lines[k].text.length + 1;
      return { line: l, pos };
    });
    const cut = bounds.reduce((best, x) => (Math.abs(x.pos - at) < Math.abs(best.pos - at) ? x : best));
    const head = lines.filter((l) => l.start < cut.line.start - 0.01);
    const tail = lines.filter((l) => l.start >= cut.line.start - 0.01);
    const used = (cut.line.start - c.start) * c.rate;
    const first = { ...c, end: cut.line.start, text: head.map((l) => l.text).join(" "), clipEnd: Math.round(Math.min(c.clipEnd, c.clipStart + used) * 100) / 100, erasedFile: undefined, erasedSec: undefined };
    const second = { ...c, chunk: cut.line.chunk, start: cut.line.start, text: tail.map((l) => l.text).join(" "), clipStart: first.clipEnd, erasedFile: undefined, erasedSec: undefined };
    if (second.clipEnd - second.clipStart < 0.2) {
      // 앞 컷이 장면을 다 써 버렸으면 뒤 컷은 같은 장면 처음부터 (나중에 바꾸면 됨)
      second.clipStart = c.clipStart;
    }
    second.rate = Math.min(1, Math.max(MIN_SLOW_RATE, (second.clipEnd - second.clipStart) / (second.end - second.start)));
    const cuts = relinkCuts(shop.cuts.flatMap((x, i) => (i === index ? [first, { ...second, joinPrev: undefined }] : [x])));
    return { ...p, shop: { ...shop, cuts, checks: checkCuts(cuts), confirmed: false, cutReview: [] } };
  });
}

/** 컷 확대·위치 (메이 12/28): 화면을 가득 채우게 위치는 확대 범위 안으로 맞춘다. 글자 지운 영상은 그대로 쓴다(같은 화면). */
export async function setCutFrame(projectId: string, index: number, zoom: number, panX: number, panY: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    if (!shop.cuts[index]) throw new BadRequestError("컷을 찾지 못했어요.");
    index = chainHead(shop.cuts, index);
    // 메이 12/29 「위아래 꽉 채우기」: 16:9 가로 화면이 든 세로 영상은 약 3.2배가 필요해서 3 → 3.6
    const z = Math.min(3.6, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
    const lim = Math.min(1, (z - 1) / 2);
    const clamp = (v: number) => Math.round(Math.min(lim, Math.max(-lim, Number.isFinite(v) ? v : 0)) * 1000) / 1000;
    const cuts = shop.cuts.map((c, i) =>
      i === index ? (z <= 1.001 ? { ...c, zoom: undefined, panX: undefined, panY: undefined } : { ...c, zoom: Math.round(z * 100) / 100, panX: clamp(panX), panY: clamp(panY) }) : c,
    );
    return { ...p, shop: { ...shop, cuts: relinkCuts(cuts) } };
  });
}

/**
 * 컷 순서 바꾸기 (메이 12/28 「컷을 드래그로 순서 바꿀 수 있었으면」): 자막·시간은 제자리에 두고,
 * 장면(영상 조각)만 from 자리에서 to 자리로 옮긴다. 사이 장면은 한 칸씩 밀린다. 길이가 달라지면 속도만 다시 맞춘다.
 */
export async function moveCut(projectId: string, from: number, to: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    const n = shop.cuts.length;
    if (!(from >= 0 && from < n && to >= 0 && to < n) || from === to) throw new BadRequestError("옮길 컷을 찾지 못했어요.");
    const clips = shop.cuts.map((c) => ({ sourceId: c.sourceId, clipId: c.clipId, clipStart: c.clipStart, clipEnd: c.clipEnd, flip: c.flip, erasedFile: c.erasedFile, erasedSec: c.erasedSec }));
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const [moved] = clips.splice(from, 1);
    clips.splice(to, 0, moved);
    const cuts = shop.cuts.map((c, i) => {
      const k = clips[i];
      // 순서를 옮긴 곳은 한 장면 묶음을 푼다
      if (i >= lo && i <= hi + 1 && c.joinPrev) c = { ...c, joinPrev: undefined };
      if (k.sourceId === c.sourceId && k.clipId === c.clipId && k.clipStart === c.clipStart) return c;
      const need = c.end - c.start;
      const rate = Math.min(1, Math.max(MIN_SLOW_RATE, (k.clipEnd - k.clipStart) / need));
      // 지운 영상은 원래 컷 길이로 잘라 둔 것이라 자리가 바뀌면 다시 지워야 한다
      return { ...c, sourceId: k.sourceId, clipId: k.clipId, clipStart: k.clipStart, clipEnd: k.clipEnd, flip: k.flip, rate, erasedFile: undefined, erasedSec: undefined };
    });
    return { ...p, shop: { ...shop, cuts, checks: checkCuts(cuts), confirmed: false, cutReview: [] } };
  });
}

export async function setCut(projectId: string, index: number, clipKey: string, flip?: boolean): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    if (!shop.cuts[index]) throw new BadRequestError("컷을 찾지 못했어요.");
    index = chainHead(shop.cuts, index);
    const [sourceId, clipId] = clipKey.split(":");
    const src = shop.sources.find((s) => s.id === sourceId);
    const scene = src?.scenes.find((c) => c.id === baseClipId(clipId));
    const clip = scene ? { ...scene, ...clipBounds(scene, clipId) } : undefined;
    if (!src || !clip) throw new BadRequestError("장면을 찾지 못했어요.");
    const need = chainNeed(shop.cuts, index);
    // 메이 12/28 「모자라도 장면 밖으로 쓰면 안 돼 — 자막이랑 영상 싱크가 안 맞잖아」: 고른 장면(조각) 안에서만 쓴다.
    // 짧으면 0.7배까지 느리게, 그래도 모자라면 끝에서 잠깐 멈추고 그 컷에 알린다.
    const short = (clip.end - clip.start) / need < ACTION_MIN_RATE;
    const rate = Math.min(1, Math.max(ACTION_MIN_RATE, (clip.end - clip.start) / need));
    const cuts = shop.cuts.map((c, i) =>
      i === index ? { ...c, sourceId, clipId, clipStart: clip.start, clipEnd: clip.end, rate, erasedFile: undefined, erasedSec: undefined, ...(flip !== undefined ? { flip } : {}), prev: snapshot(c) } : c,
    );
    const linked = relinkCuts(cuts);
    const note = short ? [`${index + 1}번 컷: 장면이 너무 짧아서 끝에서 멈춰 보여요. 다른 장면으로 바꿔 주세요.`] : [];
    return { ...p, shop: { ...shop, cuts: linked, checks: [...checkCuts(linked), ...(shop.checks ?? []).filter((x) => /튀/.test(x) && !x.startsWith(`${index + 1}번`)), ...note], confirmed: false, cutReview: shop.cutReview?.filter((r) => r.index !== index) } };
  });
}

/** 제미나이가 고른 장면 → 장면 목록. 번호 대신 장면 설명을 그대로 보낼 때도 있다(12/28 양치컵 1번 컷 「AI로 바꾸기 안 됨」) */
function pickNums<C extends { desc: string }>(raw: Record<string, unknown>, list: C[]): C[] {
  const arr = Array.isArray(raw.picks) ? raw.picks : Array.isArray(raw.list) ? raw.list : [];
  const out: C[] = [];
  for (const x of arr) {
    const t = String(x ?? "").trim();
    const n = /^\D{0,3}\d+\D{0,3}$/.test(t) ? Number(t.replace(/\D/g, "")) : NaN;
    const c = Number.isFinite(n) ? list[n - 1] : list.find((y) => y.desc.trim() === t) ?? list.find((y) => t.length >= 8 && (y.desc.includes(t) || t.includes(y.desc.trim())));
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/** 지금 장면을 「바로 전 장면」으로 적어 둔다 (되돌리기용) */
function snapshot(c: ShopCut): NonNullable<ShopCut["prev"]> {
  return {
    sourceId: c.sourceId,
    clipId: c.clipId,
    clipStart: c.clipStart,
    clipEnd: c.clipEnd,
    rate: c.rate,
    ...(c.flip !== undefined ? { flip: c.flip } : {}),
    ...(c.zoom !== undefined ? { zoom: c.zoom } : {}),
    ...(c.panX !== undefined ? { panX: c.panX } : {}),
    ...(c.panY !== undefined ? { panY: c.panY } : {}),
    ...(c.erasedFile ? { erasedFile: c.erasedFile, erasedSec: c.erasedSec } : {}),
  };
}

/** 되돌리기 (메이 12/28): 바로 전 장면으로. 한 번 더 누르면 다시 앞으로(두 장면을 서로 바꾼다). */
export async function undoCut(projectId: string, index: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    const head = chainHead(sh.cuts, index);
    const c = sh.cuts[head];
    if (!c?.prev) throw new BadRequestError("되돌릴 이전 장면이 없어요.");
    const back = c.prev;
    const cuts = sh.cuts.map((x, i) =>
      i === head
        ? { ...x, zoom: undefined, panX: undefined, panY: undefined, flip: undefined, erasedFile: undefined, erasedSec: undefined, ...back, prev: snapshot(x) }
        : x,
    );
    const linked = relinkCuts(cuts);
    return { ...p, shop: { ...sh, cuts: linked, checks: checkCuts(linked), confirmed: false } };
  });
}

/**
 * AI로 장면 바꾸기 (메이 12/28 「장면 바꾸기 말고 ai가 알아서 장면 바꿔 넣어주는 버튼」, 약 1원):
 * 이 컷 자막 · 같은 자리 레퍼 장면 · 앞뒤 컷 장면을 보고, 다른 컷이 안 쓰는 장면 중 가장 맞는 걸 골라 넣는다.
 */
export async function aiPickCut(projectId: string, settings: Settings, index: number): Promise<Project> {
  const project = await getProject(projectId);
  const shop = shopOf(project);
  const head = chainHead(shop.cuts, index);
  const cut = shop.cuts[head];
  if (!cut) throw new BadRequestError("컷을 찾지 못했어요.");
  const need = chainNeed(shop.cuts, head);
  const usedKeys = new Set(shop.cuts.filter((_, i) => i !== head).map((c) => `${c.sourceId}:${baseClipId(c.clipId)}`));
  const nearSrc = [shop.cuts[head - 1], shop.cuts[head + 1]].filter(Boolean).map((c) => c!.sourceId);
  const sceneKey = (c: { sourceId: string; clipId: string }) => `${c.sourceId}:${baseClipId(c.clipId)}`;
  const fitting = usableClips(shop).filter(
    (c) => !c.problem && !usedKeys.has(sceneKey(c)) && sceneKey(c) !== sceneKey(cut) && (c.end - c.start) / need >= ACTION_MIN_RATE,
  );
  // 이미 넣어 본 장면(지금·바로 전 포함)은 빼고 고른다 — 다 넣어 봤으면 처음부터 다시
  const tried = new Set([...(cut.aiTried ?? []), sceneKey(cut), ...(cut.prev ? [sceneKey(cut.prev)] : [])]);
  const fresh = fitting.filter((c) => !tried.has(sceneKey(c)));
  const restart = !fresh.length;
  const clips = restart ? fitting : fresh;
  if (!clips.length)
    throw new BadRequestError(
      `이 컷(${need.toFixed(1)}초) 길이에 맞으면서 다른 컷이 안 쓴 장면이 더 없어요. 컷을 둘로 나누면 짧은 장면도 쓸 수 있어요. 아니면 영상을 더 담거나 "이 장면 바꾸기"에서 직접 골라 주세요.`,
    );
  const desc = (c: { sourceId: string; clipId: string }) =>
    shop.sources.find((x) => x.id === c.sourceId)?.scenes.find((x) => x.id === baseClipId(c.clipId))?.desc ?? "";
  const total = shop.cuts.at(-1)?.end ?? 1;
  const refDur = shop.ref.durationSec ?? 0;
  const t = refDur ? (((cut.start + cut.end) / 2) / total) * refDur : 0;
  const ref = shop.ref.shots.find((r) => {
    const [a, b] = r.t.split(/[–-]/).map(Number);
    return t >= a && t < b;
  }) ?? shop.ref.shots.at(-1);
  const raw = await askText(
    settings.geminiKey,
    `쇼핑 숏폼 편집. 컷 하나의 화면을 더 맞는 장면으로 바꾸려고 해. 제품: ${shop.ref.info.product}
컷 ${head + 1}번 자막: "${shop.cuts.slice(head).filter((c, k) => k === 0 || c.joinPrev).map((c) => c.text).join(" ")}" (${need.toFixed(1)}초)
같은 자리 레퍼 장면: ${ref ? `[${ref.role}] ${ref.scene}` : "없음"}
지금 장면(바꿀 것): ${desc(cut)}
앞 컷 장면: ${shop.cuts[head - 1] ? desc(shop.cuts[head - 1]!) : "없음"} / 뒤 컷 장면: ${shop.cuts[head + 1] ? desc(shop.cuts[head + 1]!) : "없음"}
${head === 0 ? "1번 컷(후킹)이라 레퍼 첫 장면과 같은 행동, 손이 제품을 쓰는 장면이어야 해.\n" : ""}레퍼가 그 자리에 보여 준 화면과 같은 종류(동작·구도)를 먼저, 그다음 자막 뜻에 맞는 장면. 지금 장면과 비슷한 건 고르지 마. 손과 제품 위주.
고를 수 있는 장면:
${clips.map((c, k) => `${k + 1}. ${(c.end - c.start).toFixed(1)}초 · ${c.desc}`).join("\n")}
JSON 하나만, 장면 번호(숫자)만: { "picks": [잘 맞는 순서로 장면 번호 3개, 예 4, 9, 2] }`,
  );
  const ranked = pickNums(raw, clips);
  const pick = ranked.find((c) => !nearSrc.includes(c.sourceId)) ?? ranked[0];
  if (!pick) throw new BadRequestError("AI가 맞는 장면을 고르지 못했어요. 한 번 더 누르거나 \"이 장면 바꾸기\"에서 직접 골라 주세요.");
  // 장면 안에서만(옆 장면이 섞이지 않게), 모자라면 조금 느리게
  return updateProject(projectId, (p) => {
    const sh = shopOf(p);
    const len = pick.end - pick.start;
    const rate = Math.min(1, Math.max(ACTION_MIN_RATE, len / need));
    const slack = len - need * rate;
    const clipStart = Math.round((pick.start + Math.max(0, Math.min(slack, len * 0.1))) * 100) / 100;
    const cuts = sh.cuts.map((c, i) =>
      i === head ? { ...c, sourceId: pick.sourceId, clipId: pick.clipId, clipStart, clipEnd: pick.end, rate, erasedFile: undefined, erasedSec: undefined, prev: snapshot(c), aiTried: [...(restart ? [] : [...tried]), sceneKey(pick)].slice(-60) } : c,
    );
    const linked = relinkCuts(cuts);
    return { ...p, shop: { ...sh, cuts: linked, checks: checkCuts(linked), confirmed: false, cutReview: sh.cutReview?.filter((r) => r.index !== head) } };
  });
}

/** 한 장면 묶음 풀기 (🔗 끊기): 뒤 컷은 지금 쓰던 구간 그대로 따로 고칠 수 있게 된다 */
export async function unjoinCut(projectId: string, index: number): Promise<Project> {
  return updateProject(projectId, (p) => {
    const shop = shopOf(p);
    if (!shop.cuts[index]?.joinPrev) throw new BadRequestError("묶인 컷이 아니에요.");
    const cuts = shop.cuts.map((c, i) => (i === index ? { ...c, joinPrev: undefined } : c));
    return { ...p, shop: { ...shop, cuts: relinkCuts(cuts), checks: checkCuts(cuts) } };
  });
}
// 12/28 다시 읽기 4
// 12/28 이름 후보 6개
// 12/28 이어진 3초
// 12/28 행동 첫 컷
// 12/28 행동 1~3
// 12/28 r
// 12/28 늘려서
