import { NextRequest, NextResponse } from "next/server";
import { getThings, thingToGame } from "@/lib/bgg";

export const dynamic = "force-dynamic";

/**
 * One game's basic card data: GET /api/bgg/thing?id=266192
 * Used to reopen a game popup from a shared or bookmarked link (?game=266192).
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^\d{1,9}$/.test(id) || !process.env.BGG_API_TOKEN) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const { things } = await getThings([id]);
  const thing = things.get(id);
  if (!thing) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(thingToGame(thing), { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
}
