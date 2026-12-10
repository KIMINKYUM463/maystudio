import { promises as fs } from "node:fs";
import path from "node:path";
import { getMapHot, getMapHotels } from "@/lib/server/stay-map-live";

/** End of the JSON array that starts at `start` (skips brackets inside strings). */
function arrayEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * The 숙소 지도 / 오늘 터진 릴스 tabs: the bundled map page, with its stay list swapped for today's list from 메이의 숙소여행지도
 * (the copy in public/ was from November). Query strings (?embed=1&view=…) are read by the page itself.
 */
export async function GET(): Promise<Response> {
  let html = await fs.readFile(path.join(process.cwd(), "public", "travel-map.html"), "utf8");
  const hotels = await getMapHotels();
  const marker = "let DATA = ";
  const at = html.indexOf(marker);
  if (hotels && at >= 0) {
    const start = at + marker.length;
    const end = arrayEnd(html, start);
    if (end > start) html = html.slice(0, start) + JSON.stringify(hotels) + html.slice(end);
  }
  // 오늘 터진 릴스: the page's own HOT block was from November; swap in today's
  const hot = await getMapHot();
  const hotMarker = "let HOT = ";
  const hotAt = html.indexOf(hotMarker);
  if (hot && hotAt >= 0) {
    const start = hotAt + hotMarker.length;
    const end = arrayEnd(html, start);
    if (end > start) html = html.slice(0, start) + JSON.stringify(hot) + html.slice(end);
    // The studio does not collect reels itself: never let /api/reels/hot replace the map's list
    html = html.replace(/try \{ const r = await fetch\("\/api\/reels\/hot"[^\n]*?catch \(e\) \{\}/, "");
  }
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
