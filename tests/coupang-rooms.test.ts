import { describe, expect, it } from "vitest";
import { load } from "cheerio";
import { coupangRooms, shortAddress, withCoupangRooms } from "@/lib/import-parser";

// Shape of the room list Coupang renders after load (호텔 드립앤드롭 명동, 2026-12-21, 성인 2) — classes as seen in Chrome.
const HTML = `<ul class="lodging-room-result"><li class="lodging-room"><table class="room-item"><thead><tr>
<th class="room-header__item-name">B (싱글베드 4개)</th></tr></thead><tbody>
<tr><td><div class="room-summary"><ul class="room-main-facilities"><li class="facility"><div class="facility-item"><span class="facility-text">최대 4인</span></div></li>
<li class="facility"><div class="facility-item"><span class="facility-text">싱글침대 4개</span></div></li></ul></div></td>
<td><div class="price-value"><div class="price-value__amount">169,068</div></div></td></tr>
<tr><td></td><td><div class="price-value"><div class="price-value__amount">190,208</div></div></td></tr>
</tbody></table></li></ul>`;

describe("coupang rooms", () => {
  it("reads room, capacity, beds and the cheapest price", () => {
    expect(coupangRooms(load(HTML))).toEqual([{ name: "B (싱글베드 4개)", maxPeople: 4, beds: "싱글침대 4개", price: 169068 }]);
  });
  it("fills 판매가 with the per-person price and adds room facts", () => {
    const r = withCoupangRooms({ product: { features: ["무료 Wi-Fi"], notes: "베스트 리뷰" }, images: [] }, coupangRooms(load(HTML)));
    expect(r.product.priceText).toBe("1박 169,068원~ · 4인이면 1인 42,267원");
    expect(r.product.features?.[0]).toBe("최대 4인 객실 · 싱글침대 4개");
    expect(r.product.notes?.startsWith("객실: B (싱글베드 4개)")).toBe(true);
  });
  it("no room list (plain server fetch) changes nothing", () => {
    const base = { product: { priceText: "" }, images: [] };
    expect(withCoupangRooms(base, coupangRooms(load("<div></div>")))).toBe(base);
  });
  it("English address is not cut into 'Seoul (7F,'", () => {
    expect(shortAddress("Seoul (7F, 8F) 44, Myeongdong 3-gil, Jung-gu")).toBe("서울");
    expect(shortAddress("서울특별시 중구 명동3길 44")).toBe("서울 중구");
  });
});
