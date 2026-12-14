import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { imageMime, layoutMatch, MIN_LAYOUT_MATCH } from "@/lib/server/season-guard";

async function pic(draw: (x: number, y: number) => number): Promise<Buffer> {
  const w = 90, h = 160;
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.fill(draw(x, y), (y * w + x) * 3, (y * w + x) * 3 + 3);
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}

describe("season guard (메이 12/14 한옥 → 다른 별장)", () => {
  it("keeps a same-layout picture, rejects an unrelated one", async () => {
    const photo = await pic((x, y) => (y < 60 ? 220 : x < 45 ? 60 : 140)); // sky / dark left / mid right
    const snowy = await pic((x, y) => (y < 60 ? 235 : x < 45 ? 90 : 190)); // same layout, brighter
    const other = await pic((x, y) => (y > 100 ? 230 : x > 45 ? 50 : 160)); // different layout
    expect(await layoutMatch(photo, snowy)).toBeGreaterThan(MIN_LAYOUT_MATCH);
    expect(await layoutMatch(photo, other)).toBeLessThan(MIN_LAYOUT_MATCH);
  });
  it("names the real image type", async () => {
    expect(imageMime(await pic(() => 100))).toBe("image/jpeg");
    expect(imageMime(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).png().toBuffer())).toBe("image/png");
  });
});
