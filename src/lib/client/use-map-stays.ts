"use client";

import { useEffect, useState } from "react";
import { MAP_STAYS, type MapStay } from "@/lib/stay-map";

let shared: MapStay[] | null = null;
let pending: Promise<MapStay[]> | null = null;

/** The stay ranking: shows the bundled copy at once, then swaps in today's list from the server (/api/stay-map). */
export function useMapStays(): MapStay[] {
  const [stays, setStays] = useState<MapStay[]>(shared ?? MAP_STAYS);
  useEffect(() => {
    if (shared) return;
    pending ??= fetch("/api/stay-map")
      .then((r) => (r.ok ? r.json() : { stays: MAP_STAYS }))
      .then((d: { stays?: MapStay[] }) => (Array.isArray(d.stays) && d.stays.length ? d.stays : MAP_STAYS))
      .catch(() => MAP_STAYS);
    let alive = true;
    void pending.then((list) => {
      shared = list;
      if (alive) setStays(list);
    });
    return () => {
      alive = false;
    };
  }, []);
  return stays;
}
