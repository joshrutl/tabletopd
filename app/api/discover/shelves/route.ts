import { NextResponse } from "next/server";
import { curatedShelves } from "@/lib/discoverIndex";

export const dynamic = "force-dynamic";

/** The shelves that are the same for everyone (Trending, Great at 2 Players, ...). Cached on the server. */
export async function GET() {
  const { shelves, indexed } = await curatedShelves();
  return NextResponse.json(
    { shelves, indexed },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=1800" } },
  );
}
