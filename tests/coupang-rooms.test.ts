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

describe("priciest room photos (from the helper)", () => {
  it("adds the room's photos, drops their listing copies, and notes size/amenities", async () => {
    const { withPriciestRoom, applyRoomChoice } = await import("@/lib/import-parser");
    const html = `<script id="may-room-photos" type="application/json">${JSON.stringify({
      name: "B (싱글베드 4개)",
      price: 218219,
      photos: ["https://image.coupangcdn.com/image/C00924717/aaa.jpg", "https://image.coupangcdn.com/image/C00924717/bbb.jpeg"],
      detail: "객실 - 18.0㎡(5평) 전기포트, 냉장고",
    })}</script>`;
    const base = { product: { notes: "베스트 리뷰" }, images: [{ url: "https://image.coupangcdn.com/image/C00924717/aaa.jpg", label: "부대시설" }, { url: "https://image.coupangcdn.com/image/x/ccc.jpg", label: "전경" }] };
    const r = applyRoomChoice(withPriciestRoom(base, load(html), "https://trip.coupang.com/tp/products/1"));
    expect(r.roomImages?.map((i) => i.label)).toEqual(["객실: B (싱글베드 4개)", "객실: B (싱글베드 4개)"]);
    expect(r.images.map((i) => i.url.split("/").pop())).toEqual(["ccc.jpg"]);
    expect(r.product.notes?.startsWith("대표 객실: 객실 - 18.0㎡")).toBe(true);
  });
});

describe("room choice", () => {
  it("uses the AI's pick, else the priciest room", async () => {
    const { applyRoomChoice } = await import("@/lib/import-parser");
    const img = (n: string) => [{ url: `https://x.coupangcdn.com/${n}.jpg`, label: `객실: ${n}` }];
    const base = {
      product: { notes: "" },
      images: [],
      roomOptions: [
        { name: "우주선 카라반", price: 150000, detail: "우주선 모양", images: img("ufo") },
        { name: "스위트", price: 300000, detail: "넓은 객실", images: img("suite") },
      ],
    };
    expect(applyRoomChoice(base, 0).roomImages?.[0].label).toBe("객실: ufo");
    expect(applyRoomChoice(base).roomImages?.[0].label).toBe("객실: suite");
  });
});

describe("여기어때 page", () => {
  it("reads facts, price, photos and room types from the Next.js data", async () => {
    const { parseProductHtml } = await import("@/lib/import-parser");
    const info = {
      meta: {
        name: "소노벨 청송", grade: "리조트", address: "경북 청송군 주왕산면 하의리 859", review: { rate: 9.3, count: 1387 },
        newImages: [{ title: "대표 사진", image: "https://image.withstatic.com/22/37/353/a.jpg" }, { title: "외관", image: "https://image.withstatic.com/1/b.jpg" }],
      },
      breadcrumbAddress: { siDo: "경북", siGunGu: "청송" },
      lowestPrice: { lowestPrice: 164000 },
      integratedFacilityInfo: { popularItems: [{ name: "조식" }, { name: "주차장" }, { name: "사우나" }] },
      traffic: { contents: ["청송주왕산관광지 내", "대전사 차량 8분"] },
      details: [{ title: "부대시설 정보", contents: ["<b>솔샘온천</b> 이용 가능"] }],
      manager: { comment: "" },
      rooms: [
        { name: "패밀리(취사/스탠다드/더블)", newImages: [{ image: "https://image.withstatic.com/r1.jpg" }], stay: { price: { salePrice: 164000 }, additional: { basePersonalCount: 4, maxPersonalCount: 6 } } },
        { name: "[SONO Water-ful 2인] 패밀리(취사/스탠다드/더블)", newImages: [{ image: "https://image.withstatic.com/r1.jpg" }], stay: { price: { salePrice: 199000 } } },
        { name: "스위트(취사/스탠다드/온돌)", newImages: [{ image: "https://image.withstatic.com/r2.jpg" }], stay: { price: { salePrice: 250000 }, additional: { maxPersonalCount: 8 } } },
      ],
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { accommodationInfo: info } } })}</script>`;
    const r = parseProductHtml(html, "https://www.yeogi.com/domestic-accommodations/46348");
    expect(r.product).toMatchObject({ name: "소노벨 청송", stayType: "리조트", region: "경북 청송", rating: "4.7", platform: "yeogi", access: "청송주왕산관광지 내" });
    expect(r.product.priceText).toBe("1박 164,000원~ · 6인이면 1인 27,333원");
    expect(r.product.features).toEqual(["조식", "사우나"]);
    expect(r.images).toHaveLength(2);
    expect(r.roomOptions?.map((o) => o.name)).toEqual(["패밀리(취사/스탠다드/더블)", "스위트(취사/스탠다드/온돌)"]);
  });
});
