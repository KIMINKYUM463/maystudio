import { assertPublicHttpUrl, parseProductHtml, type ImportedImage, type ImportResult } from "../import-parser";
import type { Asset } from "../types";
import { saveImageAsset } from "./assets";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
  "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6",
};

// 웹사이트판은 이 코드가 브라우저 안에서 돈다: 쿠팡이 직접 요청을 막아서 확장 프로그램을 거친다.
const IN_BROWSER = typeof window !== "undefined";

/** The page HTML the 메이 Flow 도우미 read in the user's browser (rooms and prices rendered). */
export function parseHelperPage(rawUrl: string, html: string): ImportResult {
  const url = assertPublicHttpUrl(rawUrl);
  if (process.env.NODE_ENV !== "production") {
    // dev only: keep the last page the helper brought, to debug site changes
    void import("node:fs/promises").then((fs) => fs.writeFile("data/last-helper-page.html", html).catch(() => {}));
  }
  return parseProductHtml(slimHtml(html).slice(0, 3_000_000), url.toString());
}

/** 큰 페이지에서 읽을 필요 없는 것(인라인 이미지 data:·style·svg·주석)을 덜어 낸다 — 상품 정보·사진 주소는 그대로. */
function slimHtml(html: string): string {
  if (html.length <= 3_000_000) return html;
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{200,}/gi, "data:,");
}

export async function fetchProductPage(rawUrl: string): Promise<ImportResult> {
  const url = assertPublicHttpUrl(rawUrl);
  if (IN_BROWSER) {
    const { extFetchPage } = await import("../client/ext-fetch");
    const page = await extFetchPage(url.toString());
    return parseProductHtml(page.html.slice(0, 3_000_000), assertPublicHttpUrl(page.url).toString());
  }
  const res = await fetch(url, { headers: BROWSER_HEADERS, redirect: "follow", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`페이지를 불러오지 못했습니다 (${res.status}). 정보를 직접 입력해 주세요.`);
  assertPublicHttpUrl(res.url || url.toString());
  const html = (await res.text()).slice(0, 3_000_000);
  return parseProductHtml(html, res.url || url.toString());
}

const DOWNLOAD_CONCURRENCY = 4;

/** Why photos did not come in: a failed download used to be skipped silently, so 「사진 0장」 had no reason (메이 12/13). */
export type DownloadFailures = { count: number; reason: string };

async function downloadImage(projectId: string, image: ImportedImage, fails?: DownloadFailures): Promise<Asset | null> {
  try {
    const url = assertPublicHttpUrl(image.url);
    if (IN_BROWSER) {
      const { extFetchImage } = await import("../client/ext-fetch");
      return await saveImageAsset(projectId, Buffer.from(await extFetchImage(url.toString())), image.label);
    }
    const res = await fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`사진 서버가 거절했어요 (${res.status})`);
    return await saveImageAsset(projectId, Buffer.from(await res.arrayBuffer()), image.label);
  } catch (error) {
    // Skip images that fail to download or decode so one bad URL doesn't abort the import — but remember why.
    if (fails) {
      fails.count++;
      fails.reason ||= error instanceof Error ? error.message : String(error);
    }
    return null;
  }
}

/** Downloads up to `limit` images in page order, a few at a time. */
export async function downloadImages(projectId: string, images: ImportedImage[], limit: number, fails?: DownloadFailures): Promise<Asset[]> {
  const assets: Asset[] = [];
  let next = 0;
  while (next < images.length && assets.length < limit) {
    // Never start more downloads than slots left, so no file is saved and then dropped.
    const size = Math.min(DOWNLOAD_CONCURRENCY, limit - assets.length);
    const batch = await Promise.all(images.slice(next, next + size).map((img) => downloadImage(projectId, img, fails)));
    next += size;
    assets.push(...batch.filter((a): a is Asset => a !== null));
  }
  return assets;
}
