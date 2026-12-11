import { unstable_cache } from "next/cache";
import type { Game, SearchResponse, SortId } from "./types";
import { searchMockGames } from "./mockGames";
import { getCsvIndex, searchCsv } from "./csvIndex";
import { matchesFilter, NO_FILTER, type GameFilter } from "./filters";
import { BGG, bggFetch, getThings, thingToGame, toArray } from "./bgg";
import { imagesFromThings, saveImages } from "./bggImages";
import { createAdminClient, createAnonClient } from "./supabase/admin";
import { validImageUrl } from "./images";

/**
 * The Discover feed, built on the server.
 *
 * - Without a BGG token: the local 25k-game catalogue, ranked and filtered.
 * - With a token: the catalogue picks and ranks the games, then BGG's official XML API fills in
 *   real player counts, playtimes and covers. That live part is slow (batched, rate limited), so
 *   it is cached in Next's data cache for an hour: shared across server instances and visitors,
 *   and never stores a failed or partial answer. Hitting BGG on every visit is what made the
 *   first screen take seconds.
 * - Covers missing from a result are filled in from the Supabase `game_images` table, one quick
 *   query, instead of waiting for each card to look its own cover up.
 */

export interface FeedParams {
  q: string;
  sort: SortId;
  players: number | null;
  maxTime: number | null;
  /** How many games to return (24 per page; "Load more" asks for 48, 72...) */
  limit: number;
  /** Games to leave out ("hide games I already own or played"); removed before the page is cut. */
  exclude: string[];
}

export const FEED_RESULTS = 24;
export const MAX_FEED_RESULTS = 96;
export const DEFAULT_FEED: FeedParams = { q: "", sort: "popular", players: null, maxTime: null, limit: FEED_RESULTS, exclude: [] };

const FILTER_CANDIDATES = 120; // catalogue games considered when a filter is active (more for longer pages)
const FILTER_ROUND = 40; // ...resolved against BGG this many at a time
const LIVE_REVALIDATE_S = 3600;

/** `next build` must not depend on BGG being reachable: it bakes the local feed, then the page refreshes. */
const isBuildPhase = () => process.env.NEXT_PHASE === "phase-production-build";

/* --------------------------------- live (BGG) -------------------------------- */

interface Ctx {
  /** Set when BGG failed for some games, so the result must not be cached as if complete. */
  degraded: boolean;
}

/** Thrown to stop unstable_cache from storing a partial result; getFeed() unwraps it. */
class DegradedFeed extends Error {
  constructor(public result: SearchResponse) {
    super("degraded feed");
  }
}

async function saveCovers(things: Parameters<typeof imagesFromThings>[0]) {
  const rows = imagesFromThings(things);
  if (Object.keys(rows).length > 0) await saveImages(rows); // best effort; logs its own errors
}

/** Overlay live BGG metadata on catalogue games. Games BGG didn't answer for keep their estimates. */
async function enrich(games: Game[], ctx: Ctx): Promise<Game[]> {
  const { things, fetched, failed } = await getThings(games.map((g) => g.id));
  if (failed.length > 0) ctx.degraded = true;
  await saveCovers(fetched);
  return games.map((g) => {
    const t = things.get(g.id);
    if (!t) return g;
    return {
      ...g,
      yearPublished: t.yearPublished ?? g.yearPublished,
      thumbnail: t.thumbnail ?? g.thumbnail,
      image: t.image ?? g.image,
      minPlayers: t.minPlayers,
      maxPlayers: t.maxPlayers,
      playingTime: t.playingTime,
      rating: t.rating ?? g.rating,
      estimated: undefined, // real numbers now
    };
  });
}

async function liveGames(ids: string[], ctx: Ctx): Promise<Game[]> {
  const { things, fetched, failed } = await getThings(ids);
  if (failed.length > 0) ctx.degraded = true;
  await saveCovers(fetched);
  return ids.flatMap((id) => (things.has(id) ? [thingToGame(things.get(id)!)] : []));
}

async function liveHot(limit: number, ctx: Ctx): Promise<Game[]> {
  const data = (await bggFetch(`${BGG}/hot?type=boardgame`)) as { items?: { item?: unknown } };
  const ids = (toArray(data.items?.item) as Record<string, any>[]).map((i) => String(i["@_id"])).slice(0, limit);
  return liveGames(ids, ctx);
}

async function liveNameSearch(q: string, limit: number, ctx: Ctx): Promise<Game[]> {
  const data = (await bggFetch(`${BGG}/search?query=${encodeURIComponent(q)}&type=boardgame`)) as {
    items?: { item?: unknown };
  };
  const ids = (toArray(data.items?.item) as Record<string, any>[]).map((i) => String(i["@_id"])).slice(0, limit);
  return liveGames(ids, ctx);
}

/** Enrich catalogue candidates in rounds and keep the games matching the filter until there are enough. */
async function pickAndEnrich(candidates: Game[], filter: GameFilter, filtering: boolean, limit: number, ctx: Ctx): Promise<Game[]> {
  const picked: Game[] = [];
  const round = filtering ? FILTER_ROUND : limit;
  for (let i = 0; i < candidates.length && picked.length < limit; i += round) {
    const enriched = await enrich(candidates.slice(i, i + round), ctx);
    picked.push(...enriched.filter((g) => matchesFilter(g, filter)));
    if (!filtering) break;
  }
  return picked.slice(0, limit);
}

/** The live feed. Needs BGG_API_TOKEN. Throws on BGG failure; throws DegradedFeed when partial. */
async function buildLiveFeed(p: FeedParams): Promise<SearchResponse> {
  const filter: GameFilter = { players: p.players, maxTime: p.maxTime };
  const filtering = p.players !== null || p.maxTime !== null;
  const exclude = new Set(p.exclude);
  const csv = getCsvIndex();
  const catalogueSort: SortId = p.sort === "hot" ? "popular" : p.sort;
  const ctx: Ctx = { degraded: false };
  let result: SearchResponse;

  if (p.sort === "hot" && !p.q) {
    // "Hot on BGG": the one place BGG's Hotness list is used (explicit choice, no search text)
    const pool = await liveHot(filtering ? 50 : p.limit, ctx);
    result = {
      games: pool.filter((g) => matchesFilter(g, filter) && !exclude.has(g.id)).slice(0, p.limit),
      source: "bgg",
      sortApplied: false,
      hotAvailable: true,
    };
  } else {
    const candidates = csv ? searchCsv(p.q, catalogueSort, filtering ? Math.max(FILTER_CANDIDATES, p.limit * 5) : p.limit, NO_FILTER, exclude) : [];
    if (candidates.length > 0) {
      result = {
        games: await pickAndEnrich(candidates, filter, filtering, p.limit, ctx),
        source: "bgg",
        sortApplied: true,
        hotAvailable: true,
      };
    } else {
      // A name the catalogue doesn't know (or no catalogue at all): BGG's own search / hotness
      const pool = p.q ? await liveNameSearch(p.q, filtering ? 50 : 12, ctx) : await liveHot(filtering ? 50 : p.limit, ctx);
      result = {
        games: pool.filter((g) => matchesFilter(g, filter) && !exclude.has(g.id)).slice(0, p.limit),
        source: "bgg",
        sortApplied: false,
        hotAvailable: true,
      };
    }
  }

  if (ctx.degraded) throw new DegradedFeed({ ...result, provisional: true });
  return result;
}

/** Cached across instances and visitors for an hour; errors and partial results are never stored. */
const cachedLiveFeed = unstable_cache(buildLiveFeed, ["discover-live-feed-v1"], {
  revalidate: LIVE_REVALIDATE_S,
});

/* ----------------------------------- local ----------------------------------- */

function localFeed(p: FeedParams, note?: string): SearchResponse {
  const filter: GameFilter = { players: p.players, maxTime: p.maxTime };
  const hasToken = Boolean(process.env.BGG_API_TOKEN);
  const csv = getCsvIndex();
  const catalogueSort: SortId = p.sort === "hot" ? "popular" : p.sort;
  if (csv) {
    return {
      games: searchCsv(p.q, catalogueSort, p.limit, filter, new Set(p.exclude)),
      source: "local",
      note: note ?? "Searching the local BGG rankings dataset.",
      sortApplied: true,
      hotAvailable: hasToken,
      // With a token the live version exists; the client should swap it in.
      provisional: hasToken,
    };
  }
  return {
    games: searchMockGames(p.q).filter((g) => matchesFilter(g, filter) && !p.exclude.includes(g.id)).slice(0, 12),
    source: "mock",
    note: note ?? "No BGG_API_TOKEN configured; showing sample games.",
    sortApplied: true,
    hotAvailable: hasToken,
    provisional: hasToken,
  };
}

/* ---------------------------------- covers ----------------------------------- */

/** Fill covers missing from a list of games using the Supabase `game_images` table: one quick query. */
export async function attachCovers(games: Game[]): Promise<Game[]> {
  const missing = games.filter((g) => /^\d+$/.test(g.id) && !validImageUrl(g.thumbnail) && !validImageUrl(g.image));
  if (missing.length === 0) return games;
  const sb = createAdminClient() ?? createAnonClient();
  if (!sb) return games;
  try {
    const { data } = await sb
      .from("game_images")
      .select("bgg_id, image_url")
      .in("bgg_id", missing.map((g) => Number(g.id)))
      .abortSignal(AbortSignal.timeout(2500));
    const covers = new Map<string, string>();
    for (const row of data ?? []) {
      const url = validImageUrl(row.image_url);
      if (url) covers.set(String(row.bgg_id), url);
    }
    if (covers.size === 0) return games;
    return games.map((g) => (covers.has(g.id) ? { ...g, thumbnail: covers.get(g.id)! } : g));
  } catch {
    return games; // covers will still load per card
  }
}

async function withStoredCovers(result: SearchResponse): Promise<SearchResponse> {
  return { ...result, games: await attachCovers(result.games) };
}

/* ----------------------------------- public ---------------------------------- */

/** One entry point for the page and the /api/bgg/search route. Never throws. */
export async function getFeed(p: FeedParams): Promise<SearchResponse> {
  const hasToken = Boolean(process.env.BGG_API_TOKEN);
  let result: SearchResponse;

  if (!hasToken || isBuildPhase()) {
    result = localFeed(p);
  } else {
    try {
      // The shared cache is for everyone's identical request; one person's exclusion list gets a direct build
      // (BGG details are cached per game in-process, so repeats are quick).
      result = await (p.exclude.length > 0 ? buildLiveFeed(p) : cachedLiveFeed(p));
    } catch (err) {
      if (err instanceof DegradedFeed) result = err.result;
      else {
        const reason = err instanceof Error ? err.message : "unknown error";
        console.error(`[feed] live feed failed (${reason}); using the local catalogue`);
        result = localFeed(p, `BGG request failed (${reason}); showing the local catalogue.`);
      }
    }
  }
  // A full page from the ranked catalogue means there is probably more to load.
  const hasMore = result.sortApplied !== false && result.source !== "mock" && result.games.length >= p.limit && p.limit < MAX_FEED_RESULTS;
  return withStoredCovers({ ...result, hasMore });
}
