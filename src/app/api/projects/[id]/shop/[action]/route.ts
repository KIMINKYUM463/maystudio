import { startUhd } from "@/lib/server/shop/uhd";
import { BadRequestError, readJsonBody, route } from "@/lib/server/http";
import { getSettings } from "@/lib/server/store";
import * as shop from "@/lib/server/shop/service";
import { eraseText } from "@/lib/server/shop/erase";
import { SHOP_PLATFORMS, type ShopPlatform } from "@/lib/shop/types";

export const maxDuration = 1800; // 12/28 다시 읽기 2

type Ctx = { params: Promise<{ id: string; action: string }> };

const nums = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map(Number)
    .filter((t) => Number.isFinite(t) && t > 0)
    .sort((a, b) => a - b)
    .slice(0, 80);

/**
 * 쇼핑숏폼 단계 (메이 12/27): ref · analyze · search · add-link · add-file · download · split · match · scripts · pick-script · cuts · set-cut
 * 돈이 드는 것(TikHub·Gemini)은 화면이 먼저 금액을 보여 주고 누를 때만 온다.
 */
export const POST = route(async (request: Request, { params }: Ctx) => {
  const { id, action } = await params;
  const settings = await getSettings();
  const form = /multipart\/form-data/.test(request.headers.get("content-type") ?? "") ? await request.formData() : null;
  const body = form ? {} : ((await readJsonBody(request)) as Record<string, unknown>);
  let project;
  switch (action) {
    case "ref": {
      const file = form?.get("file");
      project = await shop.fetchRef(id, settings, file instanceof File ? { file } : { url: String(body.url ?? "") });
      break;
    }
    case "analyze":
      project = await shop.analyzeRef(id, settings, nums(body.cuts), Number(body.duration) || 0);
      break;
    case "search": {
      const queries = (Array.isArray(body.queries) ? body.queries : [])
        .map((q: { platform?: string; query?: string }) => ({ platform: q.platform as ShopPlatform, query: String(q.query ?? "").trim().slice(0, 80) }))
        .filter((q) => SHOP_PLATFORMS.includes(q.platform) && q.query);
      project = await shop.searchSources(id, settings, queries, body.problem === true);
      break;
    }
    case "add-link":
      project = await shop.addSourceByUrl(id, settings, String(body.url ?? ""));
      break;
    case "add-file": {
      const file = form?.get("file");
      if (!(file instanceof File)) throw new BadRequestError("영상 파일을 골라 주세요.");
      project = await shop.addSourceFile(id, file);
      break;
    }
    case "download":
      project = await shop.downloadSource(id, settings, String(body.sourceId ?? ""), undefined, body.pick !== false);
      break;
    case "split":
      {
        // 브라우저가 뽑은 조각 사진 (조각마다 jpeg base64 3장까지)
        const pieces = (Array.isArray(body.pieces) ? body.pieces : [])
          .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number"))
          .slice(0, 40);
        const frames = (Array.isArray(body.frames) ? body.frames : [])
          .slice(0, 40)
          .map((f) => (Array.isArray(f) ? f.filter((x): x is string => typeof x === "string" && x.length < 200_000).slice(0, 3) : []));
        project = await shop.splitSource(id, settings, String(body.sourceId ?? ""), nums(body.cuts), Number(body.duration) || 0, pieces.length && frames.length === pieces.length ? { pieces, frames } : undefined);
      }
      break;
    case "match":
      project = await shop.saveMatch(id, String(body.sourceId ?? ""), Array.isArray(body.hits) ? (body.hits as [number, number, number][]) : []);
      break;
    case "scripts":
      project = await shop.writeScripts(id, settings);
      break;
    case "pick-script":
      project = await shop.pickScript(id, settings, Number(body.index), typeof body.text === "string" ? body.text : undefined);
      break;
    case "cuts":
      project = await shop.planCuts(id, settings);
      break;
    case "source-jumps":
      project = await shop.saveSourceJumps(
        id,
        String(body.sourceId ?? ""),
        Array.isArray(body.scenes) ? body.scenes.slice(0, 60).map((x: { id?: unknown; jumps?: unknown; still?: unknown }) => ({ id: String(x.id ?? ""), jumps: Array.isArray(x.jumps) ? x.jumps.map(Number) : [], still: x.still === true })) : [],
      );
      break;
    case "jumps":
      project = await shop.fixJumps(id, Array.isArray(body.list) ? body.list.slice(0, 40).map((x: { index?: unknown; jumps?: unknown }) => ({ index: Number(x.index), jumps: Array.isArray(x.jumps) ? x.jumps.map(Number) : [] })) : [], body.keepScenes === true);
      break;
    case "problem-keywords":
      project = await shop.makeProblemKeywords(id, settings);
      break;
    case "screen-covers": {
      const ids = Array.isArray(body.sourceIds) ? body.sourceIds.filter((x): x is string => typeof x === "string") : [];
      project = await shop.screenCovers(id, settings, ids);
      break;
    }
    case "clear-found":
      project = await shop.clearFound(id);
      break;
    case "name-keywords":
      project = await shop.nameKeywords(id, settings);
      break;
    case "color-keywords":
      project = await shop.colorKeywords(id, settings);
      break;
    case "translate-keywords":
      project = await shop.translateKeywords(id, settings);
      break;
    case "erase":
      // Vmake 글자 지우기 (유료 — 화면이 컷 수·초를 먼저 보여 주고 누를 때만)
      project = await eraseText(id, settings);
      break;
    case "continuous":
      project = await shop.fixContinuous(id, Array.isArray(body.list) ? body.list.slice(0, 60).map(Number).filter(Number.isInteger) : []);
      break;
    case "review-cuts":
      project = await shop.reviewCuts(id, settings, Array.isArray(body.frames) ? body.frames.map((f) => (typeof f === "string" ? f : "")).slice(0, 60) : []);
      break;
    case "cut-range":
      project = await shop.setCutRange(id, Number(body.index), Number(body.clipStart), Number(body.clipEnd));
      break;
    case "unjoin-cut":
      project = await shop.unjoinCut(id, Number(body.index));
      break;
    case "cut-frame":
      project = await shop.setCutFrame(id, Number(body.index), Number(body.zoom), Number(body.panX), Number(body.panY));
      break;
    case "merge-cut":
      project = await shop.mergeCut(id, Number(body.index));
      break;
    case "split-cut":
      project = await shop.splitCut(id, Number(body.index), Number(body.at));
      break;
    case "split-scene":
      project = await shop.splitScene(id, String(body.sourceId), String(body.clipId), Number(body.at));
      break;
    case "merge-scene":
      project = await shop.mergeScene(id, String(body.sourceId), String(body.clipId));
      break;
    case "move-cut":
      project = await shop.moveCut(id, Number(body.from), Number(body.to));
      break;
    case "uhd":
      project = await startUhd(id);
      break;
    case "undo-cut":
      project = await shop.undoCut(id, Number(body.index));
      break;
    case "ai-pick-cut":
      project = await shop.aiPickCut(id, settings, Number(body.index));
      break;
    case "set-cut":
      project = await shop.setCut(id, Number(body.index), String(body.clip ?? ""), typeof body.flip === "boolean" ? body.flip : undefined);
      break;
    default:
      throw new BadRequestError("없는 단계예요.");
  }
  return Response.json({ project });
});
// 12/28 다시 읽기 (translate-keywords)
// 12/28 clear-found
