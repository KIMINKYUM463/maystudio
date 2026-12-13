import { describe, expect, it } from "vitest";
import { applyRoomChoice, parseProductHtml } from "@/lib/import-parser";
import { mayBookmarklet } from "@/components/editor/PhoneCoupangImport";

// 메이 12/13 「휴대폰에서도 2층 침대 사진이 들어와야」: the phone copy carries one photo per room → every room's photo comes in.
const data = {
  product: {
    productName: "호텔 시험",
    imageGroups: [{ type: "all", name: "전체", images: [{ originImagePath: "//image.coupangcdn.com/image/a/lobby.jpg", description: "로비" }] }],
  },
};
const rooms = {
  phone: true,
  rooms: [
    { name: "A1 (더블베드 1개 + 싱글베드 2개)", price: 198055, photos: ["https://image.coupangcdn.com/image/h/a1.jpg"], detail: "최대 4인" },
    { name: "B 2층 침대", price: 150000, photos: ["https://image.coupangcdn.com/image/h/b.jpg"], detail: "최대 2인" },
  ],
};
const html = `<html><body><script id="travel-detail-product-data" type="application/json">${JSON.stringify(data)}</script>
<script type="application/json" id="may-room-photos">${JSON.stringify(rooms)}</script></body></html>`;

describe("phone room photos", () => {
  it("keeps every room's photo, the chosen room first", () => {
    const result = applyRoomChoice(parseProductHtml(html, "https://trip.coupang.com/tp/products/1"));
    expect(result.roomImages?.map((i) => i.url.split("/").pop())).toEqual(["a1.jpg", "b.jpg"]);
    expect(result.roomImages?.[1].label).toContain("2층 침대");
  });

  it("a computer (helper) copy still keeps only the chosen room", () => {
    const helper = html.replace('"phone":true,', "");
    const result = applyRoomChoice(parseProductHtml(helper, "https://trip.coupang.com/tp/products/1"));
    expect(result.roomImages?.map((i) => i.url.split("/").pop())).toEqual(["a1.jpg"]);
  });

  it("the bookmark only loads the site's copy script", () => {
    const b = mayBookmarklet("https://www.mayaistudio.com");
    expect(b.startsWith("javascript:")).toBe(true);
    expect(b).toContain("https://www.mayaistudio.com/may-copy.js");
    expect(() => new Function(b.slice("javascript:".length))).not.toThrow();
  });
});
