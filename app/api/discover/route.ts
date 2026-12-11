import { NextRequest, NextResponse } from "next/server";
import { parseQuery } from "@/lib/discoverQuery";
import { runIndexQuery } from "@/lib/discoverIndex";
import type { SearchResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const ids = (v: string | null, max: number) =>
  (v ?? "")
    .split(",")
    .filter((x) => /^\d{1,9}$/.test(x))
    .slice(0, max);

/**
 * Filtered Discover: GET /api/discover?players=&weight=&time=&tags=&sort=&q=&limit=
 *   &exclude=1,2,3   games to leave out ("hide games I already own or played")
 *   &taste=1,2,3     games the user loves, to rank "Best Match"
 * Answers come from the Supabase game_meta index. Without exclude/taste the answer is the same for
 * everyone, so it is cached for 10 minutes.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = parseQuery(sp);
  const limit = Math.min(96, Math.max(12, Number(sp.get("limit")) || 24));
  const taste = ids(sp.get("taste"), 8);
  const exclude = ids(sp.get("exclude"), 400);

  const result = await runIndexQuery({
    q: q.q,
    sort: q.sort,
    players: q.players,
    weight: q.weight,
    time: q.time,
    tags: q.tags,
    exclude,
    taste,
    limit,
  });
  const body: SearchResponse = {
    games: result.games,
    source: "index",
    indexed: result.indexed,
    hasMore: result.hasMore,
    sortApplied: true,
  };
  return NextResponse.json(body, {
    headers: {
      "Cache-Control": taste.length || exclude.length ? "private, no-store" : "public, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
