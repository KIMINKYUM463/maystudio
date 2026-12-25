import fs from "node:fs/promises";
import path from "node:path";
import EXTRA from "../data/stay-extra-photos.json";
import type { Asset } from "../types";
import { saveImageAsset } from "./assets";

/**
 * 쿠팡에 없는 레퍼런스 핵심 장면 사진(서해금빛열차 족욕 등)을 미리 넣어 둔다 (메이 12/22).
 * 공공누리 제1유형 · CC BY/BY-SA 사진은 출처가 캡션에 자동으로 붙는다. refOnly 사진은 참고만(늘 새로 그림).
 */
/** seller: 쿠팡 판매 페이지(상세 설명)에서 잘라 둔 사진, people: 사진에 사람(광고 모델)이 있다 → 새 이미지에서 다른 사람으로 (메이 12/26 주렁주렁). */
type Extra = { file: string; label: string; credit?: NonNullable<Asset["credit"]>; refOnly?: boolean; seller?: boolean; people?: boolean };

/** 이용 조건이 확인 안 된 사진(refOnly)은 참고만 — 그대로 내보내지 않고 늘 새로 그린다, 출처 줄에도 안 넣는다 (메이 12/22). */
const REF_ONLY_REDRAW_KO =
  "이용 허락이 확인 안 된 사진이라 그대로 쓰면 안 된다. 같은 장소·같은 물건을 다른 각도와 거리에서 새로 찍은 사진처럼 다시 그린다(구도와 물건 배치는 원본과 다르게). 원본에 있던 사람은 넣지 않는다.";
const TABLE = EXTRA as Record<string, Extra[]>;

export function extraPhotosFor(link: string): { id: string; photos: Extra[] } | null {
  const id = link.match(/coupang\.com\/[^?#]*?products\/(\d+)/i)?.[1];
  return id && TABLE[id]?.length ? { id, photos: TABLE[id] } : null;
}

async function readExtra(id: string, file: string): Promise<Buffer | null> {
  if (!/^\d+$/.test(id) || !/^[a-z0-9-]+\.jpg$/.test(file)) return null;
  try {
    return await fs.readFile(path.join(process.cwd(), "public", "stay-extra", id, file));
  } catch {
    // 웹사이트판(브라우저 안에서 실행)은 사이트 주소로 받는다
    if (typeof location === "undefined") return null;
    try {
      const res = await fetch(`/stay-extra/${id}/${file}`);
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    } catch {
      return null;
    }
  }
}

export async function saveExtraPhotos(projectId: string, link: string, max: number): Promise<Asset[]> {
  const hit = extraPhotosFor(link);
  if (!hit || max <= 0) return [];
  const out: Asset[] = [];
  for (const photo of hit.photos.slice(0, max)) {
    const bytes = await readExtra(hit.id, photo.file);
    if (!bytes) continue;
    const asset = await saveImageAsset(projectId, bytes, photo.label);
    out.push(
      photo.refOnly
        ? { ...asset, scenery: false, faceChecked: true, imagePromptKo: REF_ONLY_REDRAW_KO }
        : {
            ...asset,
            credit: photo.credit,
            scenery: false,
            faceChecked: true,
            ...(photo.seller ? { fromSeller: true } : {}),
            ...(photo.people !== undefined ? { hasPeople: photo.people } : {}),
          },
    );
  }
  return out;
}
