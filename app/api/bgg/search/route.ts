import { NextRequest, NextResponse } from "next/server";
import type { SortId } from "@/lib/types";
import { FEED_RESULTS, MAX_FEED_RESULTS, getFeed } from "@/lib/discoverFeed";

export const dynamic = "force-dynamic";

const SORTS: SortId[] = ["popular", "rated", "highest", "newest", "hot"];

function intParam(req: NextRequest, key: string, min: number, max: number): number | null {
  const n = Number(req.nextUrl.searchParams.get(key));
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/**
 * Discover search: GET /api/bgg/search?q=&sort=&players=&maxTime=
 * All the work (catalogue ranking, BGG enrichment, caching, Supabase covers) lives in
 * lib/discoverFeed.ts, which the home page also uses to render its first screen on the server.
 */
export async function GET(req: NextRequest) {
  const sortParam = req.nextUrl.searchParams.get("sort");
  const feed = await getFeed({
    q: (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100),
    sort: SORTS.includes(sortParam as SortId) ? (sortParam as SortId) : "popular",
    players: intParam(req, "players", 1, 20),
    maxTime: intParam(req, "maxTime", 1, 1000),
    exclude: (req.nextUrl.searchParams.get("exclude") ?? "")
      .split(",")
      .filter((x) => /^\d{1,9}$/.test(x))
      .slice(0, 500),
    limit: Math.min(MAX_FEED_RESULTS, Math.max(FEED_RESULTS, intParam(req, "limit", 1, 1000) ?? FEED_RESULTS)),
  });
  return NextResponse.json(feed);
}
