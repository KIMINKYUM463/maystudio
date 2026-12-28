import type { Metadata } from "next";
import { ShopFinder } from "@/components/shop/ShopFinder";

export const metadata: Metadata = { title: "메이의 쇼핑 인스타 파인더 · MayAIStudio" };

export default function ShopFinderPage() {
  return <ShopFinder />;
}
