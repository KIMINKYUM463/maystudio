import { describe, expect, it } from "vitest";
import { coupangProductId } from "@/lib/server/coupang-saved";

describe("coupang saved page", () => {
  it("reads the product number from desktop and phone links", () => {
    expect(coupangProductId("https://trip.coupang.com/tp/products/30000002625734?src=1139000&lptag=AF1")).toBe("30000002625734");
    expect(coupangProductId("https://trip.coupang.com/m/tp/products/10000002658990")).toBe("10000002658990");
    expect(coupangProductId("https://www.coupang.com/vp/products/123")).toBeNull();
  });

});
