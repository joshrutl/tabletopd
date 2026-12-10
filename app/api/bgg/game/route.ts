import { NextRequest, NextResponse } from "next/server";
import { getThingDetails } from "@/lib/bgg";
import { getCsvInfo } from "@/lib/csvIndex";
import type { GameDetails } from "@/lib/gameDetails";

export const dynamic = "force-dynamic";

/**
 * Details for the game popup: GET /api/bgg/game?id=266192
 *
 * The local rankings file always contributes rank, rating count and game types. With a
 * BGG_API_TOKEN the official XML API adds description, categories, mechanics, designers,
 * minimum age and complexity. Without a token no network request is made.
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^\d{1,9}$/.test(raw)) {
    return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 });
  }

  const csv = getCsvInfo(raw);
  const live = process.env.BGG_API_TOKEN ? await getThingDetails(raw) : null;

  const body: GameDetails = {
    id: raw,
    rank: csv?.rank ?? null,
    usersRated: csv?.usersRated || null,
    geekRating: csv?.geekRating ? Math.round(csv.geekRating * 10) / 10 : null,
    types: csv?.types ?? [],
    image: live?.image ?? null,
    description: live?.description ?? null,
    categories: live?.categories ?? [],
    mechanics: live?.mechanics ?? [],
    designers: live?.designers ?? [],
    minAge: live?.minAge ?? null,
    weight: live?.weight ?? null,
    source: live ? "bgg" : "local",
  };

  return NextResponse.json(body, {
    headers: {
      // A failed BGG lookup shouldn't be cached for long; a good answer can be.
      "Cache-Control":
        process.env.BGG_API_TOKEN && !live ? "public, max-age=30" : "public, max-age=3600, s-maxage=86400",
    },
  });
}
