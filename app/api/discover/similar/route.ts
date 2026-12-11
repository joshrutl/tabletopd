import { NextRequest, NextResponse } from "next/server";
import { similarTo } from "@/lib/discoverIndex";

export const dynamic = "force-dynamic";

/** "Because you loved ...": GET /api/discover/similar?id=<bgg id>&exclude=1,2,3 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const exclude = (req.nextUrl.searchParams.get("exclude") ?? "").split(",").filter((x) => /^\d{1,9}$/.test(x));
  const result = await similarTo(id, exclude);
  return NextResponse.json(result ?? { title: "", games: [] }, { headers: { "Cache-Control": "private, no-store" } });
}
