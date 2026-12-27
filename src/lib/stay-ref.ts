import data from "./data/stay-ref-shots.json";
import { findMapStay } from "./stay-map";
import type { Product } from "./types";

/**
 * 메이 12/14 「레퍼런스랑 비교해 봐, 이렇게 만든 영상 누가 보겠어」: 숙소 지도 1등 릴스를 컷마다 분해한 장면표
 * (rea-video + Claude가 화면을 직접 보고 만듦, travel-shorts/data/stay_ref_shots). 첫 컷 고르기·시간대·무빙이 이걸 따른다.
 */
export type RefShot = { t: string; scene: string; camera: string; light: string; caption: string; action: string };
export type RefReel = {
  name: string;
  timeOfDay: "day" | "dusk" | "night" | "mixed";
  tone: string;
  hookShot: string;
  hookAction: string;
  heroFeature: string;
  shots: RefShot[];
  /** Instagram code of the reel (ref-sheets/<code>.jpg = 컷 모음 한 장). */
  code?: string;
};

const REELS = data as unknown as Record<string, RefReel>;

/** The stay's reference reel breakdown, if the map has one for it. */
export function refReelFor(product: Pick<Product, "name"> & { refReel?: RefReel }): RefReel | undefined {
  // A reel the creator uploaded and had analyzed wins over the map's precomputed table.
  if (product.refReel?.shots.length) return product.refReel;
  const name = product.name.trim();
  const stay = findMapStay(name);
  const code = stay?.topReel.url.replace(/\/+$/, "").split("/").pop();
  if (code && REELS[code]) return { ...REELS[code], code };
  // 메이 12/27 주렁주렁: 실시간 랭킹에만 있는 숙소(지도 목록에 없음)는 위에서 못 찾는다 → 장면표의 숙소 이름으로 찾는다
  if (!name) return undefined;
  const byName = Object.entries(REELS).find(([, r]) => r.name?.trim() === name && r.shots?.length);
  return byName ? { ...byName[1], code: byName[0] } : undefined;
}

/** A hot reel's own breakdown + transcript, for 「이 숙소로 만들기」 in 오늘 터진 릴스 (메이 12/22). */
export function hotRefReel(code: string): { reel: RefReel; tx: string } | undefined {
  const entry = REELS[code] as (RefReel & { tx?: string }) | undefined;
  if (!entry?.shots?.length) return undefined;
  const { tx, ...reel } = entry;
  return { reel: { ...reel, code }, tx: (tx ?? "").slice(0, 1500) };
}

/** dusk/night reels are filmed in blue hour + warm lamps; the season image follows that look. */
export function refLook(reel: RefReel | undefined): "dusk" | "night" | undefined {
  if (!reel) return undefined;
  if (reel.timeOfDay === "dusk" || reel.timeOfDay === "night") return reel.timeOfDay;
  if (reel.timeOfDay === "mixed") {
    const evening = reel.shots.filter((s) => /해 질|노을|저녁|밤|blue|dusk|night/i.test(s.light)).length;
    return evening * 2 >= reel.shots.length ? "dusk" : undefined;
  }
  return undefined;
}

/** Short English-free lines the vision/prompt AIs read (they handle Korean). */
export function refShotLines(reel: RefReel, max = 14): string {
  return reel.shots
    .slice(0, max)
    .map((s, i) => `${i + 1}. ${s.t}s ${s.scene} | camera: ${s.camera}${s.action ? ` | action: ${s.action}` : ""}`)
    .join("\n");
}
