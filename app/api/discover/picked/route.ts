import { NextRequest, NextResponse } from "next/server";
import { pickedForYou } from "@/lib/discoverIndex";

export const dynamic = "force-dynamic";

const ids = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^\d{1,9}$/.test(x)).slice(0, max) : [];

/**
 * "Picked for you": POST /api/discover/picked
 *   { loved: [{id, rating}], top4: [id], wishlist: [id], other: [{id, weight}], exclude: [id] }
 * The lists are the user's own games (sent from the browser, so nothing here reads their account).
 * A POST because the lists can be long.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    /* empty body: no picks */
  }
  const loved = (Array.isArray(body.loved) ? body.loved : [])
    .filter((l): l is { id: string; rating: number } => typeof l?.id === "string" && /^\d{1,9}$/.test(l.id) && Number(l.rating) >= 4)
    .map((l) => ({ id: l.id, rating: Number(l.rating) }))
    .slice(0, 60);
  const other = (Array.isArray(body.other) ? body.other : [])
    .filter((o): o is { id: string; weight: number } => typeof o?.id === "string" && /^\d{1,9}$/.test(o.id) && Number(o.weight) > 0)
    .map((o) => ({ id: o.id, weight: Math.min(1, Number(o.weight)) }))
    .slice(0, 200);
  const result = await pickedForYou({
    loved,
    other,
    top4: ids(body.top4, 4),
    wishlist: ids(body.wishlist, 40),
    exclude: ids(body.exclude, 500),
  });
  return NextResponse.json(result ?? { subtitle: "", games: [] }, { headers: { "Cache-Control": "private, no-store" } });
}
