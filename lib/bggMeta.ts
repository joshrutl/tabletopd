/**
 * Turns one parsed BGG <item> (from the XML API2 /thing endpoint) into a `game_meta` row.
 *
 * This file is deliberately dependency-free (no imports at all) so the Next.js app and the
 * warm-up script (scripts/warm-game-meta.ts, run directly by Node) can share the exact same
 * parsing code.
 */

export interface MetaRow {
  bgg_id: number;
  name: string;
  year_published: number | null;
  /** Complexity, 1 (light) to 5 (heavy) */
  weight: number | null;
  min_players: number | null;
  max_players: number | null;
  /** Minutes */
  playing_time: number | null;
  /** Player counts the BGG community votes "Best" for */
  best_at_players: number[];
  /** Player counts voted "Best" or "Recommended" */
  recommended_at_players: number[];
  categories: string[];
  mechanics: string[];
  /** BGG average rating, 0-10 */
  rating: number | null;
  users_rated: number | null;
  min_age: number | null;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** BGG sometimes double-encodes text ("Andromeda&#039;s Edge"). */
function decode(input: string): string {
  const once = (s: string) =>
    s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,6}));/g, (m, dec, hex, name) => {
      if (dec || hex) {
        const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return NAMED[name] ?? m;
    });
  return input.includes("&") ? once(once(input)) : input;
}

function arr<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Best / recommended player counts from BGG's "suggested_numplayers" poll.
 * A count is "Best" when Best has at least as many votes as each other option; "Recommended"
 * when Best + Recommended outnumber Not Recommended. Counts with fewer than 3 votes are ignored,
 * and the open-ended "N+" bucket is skipped.
 */
function playerPoll(item: Record<string, any>): { best: number[]; recommended: number[] } {
  const best: number[] = [];
  const recommended: number[] = [];
  const poll = arr(item.poll).find((p: Record<string, any>) => p?.["@_name"] === "suggested_numplayers");
  for (const r of arr(poll?.results) as Record<string, any>[]) {
    const players = Number(r["@_numplayers"]);
    if (!Number.isInteger(players) || players < 1) continue; // "4+" and friends
    let b = 0;
    let rec = 0;
    let not = 0;
    for (const v of arr(r.result) as Record<string, any>[]) {
      const votes = Number(v["@_numvotes"]) || 0;
      if (v["@_value"] === "Best") b = votes;
      else if (v["@_value"] === "Recommended") rec = votes;
      else if (v["@_value"] === "Not Recommended") not = votes;
    }
    if (b + rec + not < 3) continue;
    if (b > 0 && b >= rec && b >= not) best.push(players);
    if (b + rec > not) recommended.push(players);
  }
  return { best: best.sort((x, y) => x - y), recommended: recommended.sort((x, y) => x - y) };
}

/** `item` is one entry of the parsed `items.item` list (fast-xml-parser, "@_" attribute prefix). */
export function parseThingMeta(item: Record<string, any>): MetaRow | null {
  const id = Number(item?.["@_id"]);
  if (!Number.isInteger(id) || id <= 0) return null;

  const names = arr(item.name) as Record<string, any>[];
  const primary = names.find((n) => n["@_type"] === "primary") ?? names[0];
  const name = decode(String(primary?.["@_value"] ?? "")).trim();
  if (!name) return null;

  const links = arr(item.link) as Record<string, string>[];
  const linkNames = (type: string) =>
    links.filter((l) => l["@_type"] === type).map((l) => decode(String(l["@_value"])));

  const ratings = item.statistics?.ratings;
  const weight = num(ratings?.averageweight?.["@_value"]);
  const average = num(ratings?.average?.["@_value"]);
  const { best, recommended } = playerPoll(item);

  return {
    bgg_id: id,
    name,
    year_published: num(item.yearpublished?.["@_value"]),
    weight: weight && weight >= 1 && weight <= 5 ? Math.round(weight * 100) / 100 : null,
    min_players: num(item.minplayers?.["@_value"]),
    max_players: num(item.maxplayers?.["@_value"]),
    playing_time: num(item.playingtime?.["@_value"]),
    best_at_players: best,
    recommended_at_players: recommended,
    categories: linkNames("boardgamecategory"),
    mechanics: linkNames("boardgamemechanic"),
    rating: average && average <= 10 ? Math.round(average * 100) / 100 : null,
    users_rated: num(ratings?.usersrated?.["@_value"]),
    min_age: num(item.minage?.["@_value"]),
  };
}
