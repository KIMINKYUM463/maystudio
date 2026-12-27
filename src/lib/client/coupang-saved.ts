import type { CopiedPage } from "@/components/editor/PhoneCoupangImport";

/** 숙소지도에 받아 둔 쿠팡 숙소 자료 (도우미 없는 곳용). 없거나 실패하면 null — 그때는 원래 방법(「메이」 즐겨찾기)으로. */
export async function fetchSavedCoupangPage(link: string): Promise<(CopiedPage & { at: string; rooms: number; roomsDate: string }) | null> {
  try {
    const res = await fetch(`/api/coupang-saved?url=${encodeURIComponent(link)}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { found?: boolean; html?: string; url?: string; at?: string; rooms?: number; roomsDate?: string };
    return data.found && data.html && data.url ? { html: data.html, url: data.url, at: data.at ?? "", rooms: data.rooms ?? 0, roomsDate: data.roomsDate ?? "" } : null;
  } catch {
    return null;
  }
}
