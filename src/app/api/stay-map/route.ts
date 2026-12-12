import "@/lib/server/map-site-key";
import { route } from "@/lib/server/http";
import { getMapStays } from "@/lib/server/stay-map-live";

/** The fresh stay ranking for the editor (falls back to the bundled copy). */
export const GET = route(async () => Response.json({ stays: await getMapStays() }));
