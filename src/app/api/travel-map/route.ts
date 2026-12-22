import "@/lib/server/map-site-key";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getMapHot, getMapHotels } from "@/lib/server/stay-map-live";
import REF_SHOTS from "@/lib/data/stay-ref-shots.json";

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
  // 숙소 지도 tab: a stay opened in the map can be picked for the project (메이 2026-12-11 — picking 인스케이프 양양 in the map
  // filled nothing, so the script was written from an empty stay). The studio page fills the product from the message.
  // 오늘 터진 릴스: 그 릴스 자체의 장면표가 있을 때만 「이 숙소로 만들기」 (메이 12/22 — 12/21엔 다른 릴스가 레퍼런스로 들어가서 뺐다)
  html = html.replace("</body>", `<script>window.__MAY_REF_CODES=${JSON.stringify(Object.keys(REF_SHOTS))};</script>${PICK_SCRIPT}</body>`);
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

const PICK_SCRIPT = `<style>.may-pick{margin-left:auto;}.may-pick-hot{margin-left:6px;}.may-pick{border:0;border-radius:999px;background:#2563eb;color:#fff;font-weight:700;font-size:12px;padding:5px 12px;cursor:pointer}</style><script>
(function(){
  if (window.parent === window) return;
  function add(){
    document.querySelectorAll("#list li .meta").forEach(function(meta){
      if (meta.querySelector(".may-pick")) return;
      var nm = meta.closest("li") && meta.closest("li").querySelector(".nm");
      if (!nm || !meta.querySelector("a.cp")) return; // 쿠팡 링크 없는 숙소는 만들 수 없다
      var b = document.createElement("button");
      b.type = "button"; b.className = "may-pick"; b.textContent = "이 숙소로 만들기";
      b.addEventListener("click", function(e){ e.stopPropagation(); e.preventDefault();
        var cp = meta.querySelector("a.cp");
        window.parent.postMessage({ source: "may-map", type: "pick-stay", name: nm.textContent.trim(), url: cp ? cp.href : "" }, location.origin);
      });
      meta.insertBefore(b, meta.firstChild);
    });
    // 오늘 터진 릴스: 숙소가 확인됐고(쿠팡 링크) 그 릴스의 장면표가 있는 것만 — 레퍼런스로 그 릴스를 쓴다
    var refs = window.__MAY_REF_CODES || [];
    document.querySelectorAll("#hotList li a.cp[data-n]").forEach(function(cp){
      var box = cp.parentNode;
      if (box.querySelector(".may-pick")) return;
      var reel = box.querySelector('a[href*="/reel/"]');
      var m = reel && reel.getAttribute("href").match(/\\/reel\\/([^/]+)/);
      if (!m || refs.indexOf(m[1]) < 0) return;
      var b = document.createElement("button");
      b.type = "button"; b.className = "may-pick may-pick-hot"; b.textContent = "이 숙소로 만들기";
      b.addEventListener("click", function(e){ e.stopPropagation(); e.preventDefault();
        window.parent.postMessage({ source: "may-map", type: "pick-stay", name: cp.getAttribute("data-n"), url: cp.href, code: m[1] }, location.origin);
      });
      box.appendChild(b);
    });
  }
  new MutationObserver(add).observe(document.body, { childList: true, subtree: true });
  add();
})();
</script>`;
