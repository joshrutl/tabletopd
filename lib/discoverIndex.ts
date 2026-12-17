import { unstable_cache } from "next/cache";
import type { Game } from "./types";
import { createAdminClient, createAnonClient } from "./supabase/admin";
import { getMetas } from "./bgg";
import { attachCovers } from "./discoverFeed";
import { resolveImageIds, saveImages } from "./bggImages";
import { validImageUrl } from "./images";
import { TAGS, TIME_BANDS, WEIGHT_BANDS, bandById, type DiscoverSort } from "./discoverQuery";

/**
 * Discover's filters and shelves, answered from the Supabase `game_meta` index (see schema.sql).
 * Nothing here calls BGG except `ensureMeta`, which fills in a handful of games the index lacks.
 */

const COLS =
  "bgg_id, name, year_published, weight, min_players, max_players, playing_time, best_at_players, recommended_at_players, categories, mechanics, rating, users_rated";
const TIMEOUT_MS = 6000;

interface MetaRecord {
  bgg_id: number;
  name: string;
  year_published: number | null;
  weight: number | null;
  min_players: number | null;
  max_players: number | null;
  playing_time: number | null;
  best_at_players: number[] | null;
  recommended_at_players: number[] | null;
  categories: string[] | null;
  mechanics: string[] | null;
  rating: number | null;
  users_rated: number | null;
}

// postgrest-js's builder types are deep generics; the chain below is simple, so keep it loose.
type QB = any;

const client = () => createAdminClient() ?? createAnonClient();

/** A Postgres array literal with every element quoted, so names containing commas survive. */
const pgArray = (values: Array<string | number>) =>
  `{${values.map((v) => (typeof v === "number" ? v : `"${String(v).replace(/(["\\])/g, "\\$1")}"`)).join(",")}}`;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

export function metaToGame(r: MetaRecord): Game {
  return {
    id: String(r.bgg_id),
    name: r.name,
    yearPublished: r.year_published,
    thumbnail: null,
    image: null,
    minPlayers: r.min_players ?? 0,
    maxPlayers: r.max_players ?? 0,
    playingTime: r.playing_time ?? 0,
    rating: r.rating !== null && r.rating !== undefined ? Math.round(Number(r.rating) * 10) / 10 : null,
  };
}

/* ---------------------------------- size ---------------------------------- */

/** Thrown inside a cached function so an empty/failed answer is never stored (unstable_cache keeps return values). */
class NotCacheable extends Error {}

async function countIndex(): Promise<number> {
  const sb = client();
  if (!sb) throw new NotCacheable();
  try {
    const { count } = await sb
      .from("game_meta")
      .select("bgg_id", { count: "exact", head: true })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!count) throw new NotCacheable(); // table missing or empty: ask again next time
    return count;
  } catch {
    throw new NotCacheable();
  }
}
const cachedSize = unstable_cache(countIndex, ["game-meta-size-v2"], { revalidate: 600 });

/** How many games the index knows (cached for 10 minutes once it is non-empty). */
export async function indexSize(): Promise<number> {
  try {
    return await cachedSize();
  } catch {
    return 0;
  }
}

/* --------------------------------- filters -------------------------------- */

export interface IndexParams {
  q: string;
  sort: DiscoverSort;
  players: number | null;
  weight: string | null;
  time: string | null;
  tags: string[];
  /** Games to leave out (the signed-in user's shelf when "hide owned or played" is on). */
  exclude: string[];
  /** Games the user loved, used to rank by "Best Match". Makes the result personal (never cached). */
  taste: string[];
  limit: number;
}

function applyFilters(qb: QB, p: Pick<IndexParams, "q" | "players" | "weight" | "time" | "tags" | "exclude">): QB {
  if (p.q.trim()) qb = qb.ilike("name", `%${escapeLike(p.q.trim())}%`);
  if (p.players) {
    qb = p.players >= 5 ? qb.gte("max_players", 5) : qb.lte("min_players", p.players).gte("max_players", p.players);
  }
  const w = bandById(WEIGHT_BANDS, p.weight);
  if (w) qb = qb.gte("weight", w.min).lt("weight", w.max);
  const t = bandById(TIME_BANDS, p.time);
  if (t) {
    qb = t.minExclusive ? qb.gt("playing_time", t.min) : qb.gte("playing_time", t.min);
    qb = t.maxInclusive ? qb.lte("playing_time", t.max) : qb.lt("playing_time", t.max);
  }
  for (const id of p.tags) {
    const tag = TAGS.find((x) => x.id === id);
    if (!tag) continue;
    const { mechanics, categories } = tag;
    if (mechanics && categories) {
      // Either column may carry it: one OR filter (none of these names contain a comma).
      qb = qb.or(`mechanics.ov.${pgArray(mechanics)},categories.ov.${pgArray(categories)}`);
    } else if (mechanics) qb = qb.overlaps("mechanics", pgArray(mechanics));
    else if (categories) qb = qb.overlaps("categories", pgArray(categories));
  }
  const exclude = p.exclude.filter((id) => /^\d+$/.test(id)).slice(0, 500);
  if (exclude.length > 0) qb = qb.not("bgg_id", "in", `(${exclude.join(",")})`);
  return qb;
}

async function run(qb: QB): Promise<MetaRecord[]> {
  const { data, error } = await qb.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) {
    console.error(`[discover] index query failed: ${error.message}`);
    return [];
  }
  return (data ?? []) as MetaRecord[];
}

/* ------------------------------ taste profile ------------------------------ */

/** Index rows for the given games; any the index lacks are fetched from BGG (which also saves them). */
export async function ensureMeta(ids: string[]): Promise<Map<number, MetaRecord>> {
  const wanted = [...new Set(ids)].filter((id) => /^\d+$/.test(id)).slice(0, 12);
  const out = new Map<number, MetaRecord>();
  const sb = client();
  if (!sb || wanted.length === 0) return out;
  for (const r of await run(sb.from("game_meta").select(COLS).in("bgg_id", wanted.map(Number)))) out.set(r.bgg_id, r);

  const missing = wanted.filter((id) => !out.has(Number(id)));
  if (missing.length > 0 && process.env.BGG_API_TOKEN) {
    const fetched = await Promise.race([getMetas(missing), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
    for (const m of fetched ?? []) out.set(m.bgg_id, m as unknown as MetaRecord);
  }
  return out;
}

interface Taste {
  tags: Map<string, number>;
  weight: number | null;
}

/** `importance` lets some games count more than others (a Top 4 favourite more than a wishlist item). */
function buildTaste(rows: Iterable<MetaRecord>, importance?: Map<number, number>): Taste {
  const tags = new Map<string, number>();
  let weightSum = 0;
  let weightN = 0;
  for (const r of rows) {
    const w = importance?.get(r.bgg_id) ?? 1;
    for (const m of r.mechanics ?? []) tags.set(`m:${m}`, (tags.get(`m:${m}`) ?? 0) + w);
    for (const c of r.categories ?? []) tags.set(`c:${c}`, (tags.get(`c:${c}`) ?? 0) + 0.7 * w);
    if (r.weight) {
      weightSum += Number(r.weight) * w;
      weightN += w;
    }
  }
  return { tags, weight: weightN ? weightSum / weightN : null };
}

function matchScore(r: MetaRecord, taste: Taste): number {
  let shared = 0;
  for (const m of r.mechanics ?? []) shared += taste.tags.get(`m:${m}`) ?? 0;
  for (const c of r.categories ?? []) shared += taste.tags.get(`c:${c}`) ?? 0;
  const size = (r.mechanics?.length ?? 0) + (r.categories?.length ?? 0) + 1;
  const tagScore = shared / Math.sqrt(size);
  const weightScore = taste.weight && r.weight ? 1.5 * (1 - Math.min(1, Math.abs(Number(r.weight) - taste.weight) / 2)) : 0;
  return tagScore + weightScore + (Number(r.rating ?? 6) - 6) * 0.4;
}

/* --------------------------------- queries --------------------------------- */

export interface IndexResult {
  games: Game[];
  hasMore: boolean;
  indexed: number;
}

const POOL = 300;

function playerTier(r: MetaRecord, players: number | null): number {
  if (!players) return 0;
  const hit = (list: number[] | null) => (list ?? []).some((n) => (players >= 5 ? n >= 5 : n === players));
  return hit(r.best_at_players) ? 0 : hit(r.recommended_at_players) ? 1 : 2;
}

/**
 * Trending always ends with a tail of recent, well-rated games (ranked below every game with real
 * activity). The people on Tabletopd have usually already shelved the games they were active on, and
 * those are hidden from their own Discover, so without the tail the row would shrink to a few cards.
 */
const BACKFILL_EXTRA = 40;

/**
 * game_id -> trending score. The score comes from the `game_trending` view: all-time shelf entries
 * and ratings, with the last 14 / 30 days counting 3x / 1.5x. While fewer than 12 games have any
 * activity, recent (2023+) games rated 7.5+ fill the rest, ranked below every real one (score 0).
 */
async function trendingIds(): Promise<Map<number, number>> {
  const sb = client();
  const out = new Map<number, number>();
  if (!sb) return out;
  try {
    const q = (cols: string, order: string) =>
      sb.from("game_trending").select(cols).order(order, { ascending: false }).limit(150).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    let { data, error } = await q("bgg_id, score", "score");
    if (error) {
      // The view hasn't been updated to the weighted version yet: fall back to its entry count.
      ({ data, error } = await q("bgg_id, adds", "adds"));
    }
    if (!error) {
      for (const r of (data ?? []) as unknown as Array<{ bgg_id: number; score?: number | string; adds?: number }>) {
        out.set(r.bgg_id, Number(r.score ?? r.adds) || 0);
      }
    }
  } catch {
    /* no trending data */
  }
  {
    const real = out.size;
    const fill = await run(
      sb
        .from("game_meta")
        .select("bgg_id")
        .gte("year_published", 2023)
        .gte("rating", 7.5)
        .gte("users_rated", 300)
        .order("users_rated", { ascending: false, nullsFirst: false })
        .limit(BACKFILL_EXTRA * 2),
    );
    for (const r of fill) {
      if (out.size >= real + BACKFILL_EXTRA) break;
      if (!out.has(r.bgg_id)) out.set(r.bgg_id, 0);
    }
  }
  return out;
}

export async function queryIndex(p: IndexParams): Promise<IndexResult> {
  const sb = client();
  const indexed = await indexSize();
  if (!sb) return { games: [], hasMore: false, indexed };

  const base = () => applyFilters(sb.from("game_meta").select(COLS), p);
  let rows: MetaRecord[] = [];
  const want = p.limit + 1; // one extra row tells us whether there is more

  switch (p.sort) {
    case "trending": {
      const trending = await trendingIds();
      if (trending.size > 0) {
        const hot = await run(base().in("bgg_id", [...trending.keys()]));
        hot.sort((a, b) => (trending.get(b.bgg_id) ?? 0) - (trending.get(a.bgg_id) ?? 0) || (b.users_rated ?? 0) - (a.users_rated ?? 0));
        rows = hot;
      }
      if (rows.length < want) {
        // Top up with what's popular, so a quiet week doesn't leave the page empty.
        const have = new Set(rows.map((r) => r.bgg_id));
        const more = await run(base().order("users_rated", { ascending: false, nullsFirst: false }).limit(want + have.size));
        rows = [...rows, ...more.filter((r) => !have.has(r.bgg_id))];
      }
      break;
    }
    case "match": {
      const metas = p.taste.length > 0 ? await ensureMeta(p.taste) : new Map<number, MetaRecord>();
      const pool = await run(base().gte("users_rated", 300).order("rating", { ascending: false, nullsFirst: false }).limit(POOL));
      if (metas.size > 0) {
        const taste = buildTaste(metas.values());
        const known = new Set(metas.keys());
        rows = pool
          .filter((r) => !known.has(r.bgg_id))
          .map((r) => ({ r, s: matchScore(r, taste) }))
          .sort((a, b) => b.s - a.s)
          .map((x) => x.r);
      } else {
        rows = pool; // nothing to personalise from yet: best rated
      }
      break;
    }
    case "quick":
      rows = await run(
        base()
          .gte("users_rated", 800)
          .gte("playing_time", 5)
          .order("playing_time", { ascending: true })
          .order("rating", { ascending: false, nullsFirst: false })
          .limit(POOL),
      );
      break;
    case "highest":
      rows = await run(base().gte("users_rated", 300).order("rating", { ascending: false, nullsFirst: false }).limit(p.players ? POOL : want));
      break;
    case "newest":
      rows = await run(base().gte("users_rated", 100).order("year_published", { ascending: false, nullsFirst: false }).limit(want));
      break;
    default: // popular, rated, hot: the most-played first
      rows = await run(base().order("users_rated", { ascending: false, nullsFirst: false }).limit(p.players ? POOL : want));
  }

  // "Prioritize games that play best at this count": best first, then recommended, then the rest,
  // each group keeping the order chosen above. (Quickest-to-play stays purely by time.)
  if (p.players && p.sort !== "quick") {
    rows = rows
      .map((r, i) => ({ r, i, t: playerTier(r, p.players) }))
      .sort((a, b) => a.t - b.t || a.i - b.i)
      .map((x) => x.r);
  }

  const hasMore = rows.length > p.limit;
  const games = await attachCovers(rows.slice(0, p.limit).map(metaToGame));
  return { games, hasMore, indexed };
}

/** Cached for 10 minutes unless the answer depends on one user's shelf or taste. */
const cachedQuery = unstable_cache(
  async (p: IndexParams) => {
    const r = await queryIndex(p);
    if (r.indexed === 0) throw new NotCacheable();
    return r;
  },
  ["discover-index-v3"],
  { revalidate: 600 },
);
export async function runIndexQuery(p: IndexParams): Promise<IndexResult> {
  if (p.taste.length > 0 || p.exclude.length > 0) return queryIndex(p);
  try {
    return await cachedQuery(p);
  } catch {
    return queryIndex(p);
  }
}

/**
 * Covers for shelf games: the Supabase `game_images` cache first (the same source the profile pages
 * and the grid use), then BGG's /thing endpoint for whatever is still missing, in batches. New
 * covers are saved back to the cache. Slow or failed lookups just leave a card without a cover,
 * and the browser then looks it up the same way All Games does.
 */
async function withCovers(games: Game[], budgetMs: number): Promise<Game[]> {
  const cached = await attachCovers(games);
  const missing = cached.filter((g) => !validImageUrl(g.thumbnail) && !validImageUrl(g.image)).map((g) => g.id);
  // `next build` must not depend on BGG being reachable; the page refreshes itself after deploy.
  if (missing.length === 0 || !process.env.BGG_API_TOKEN || process.env.NEXT_PHASE === "phase-production-build") return cached;
  try {
    const found = await Promise.race([
      resolveImageIds(missing),
      new Promise<null>((r) => setTimeout(() => r(null), budgetMs)),
    ]);
    if (!found) return cached;
    if (Object.keys(found.fresh).length > 0) await saveImages(found.fresh);
    return cached.map((g) => {
      const url = validImageUrl(found.images[g.id]);
      return url && !validImageUrl(g.thumbnail) ? { ...g, thumbnail: url } : g;
    });
  } catch {
    return cached;
  }
}

/* --------------------------------- shelves --------------------------------- */

export interface ShelfRow {
  id: string;
  title: string;
  subtitle: string;
  games: Game[];
}

// A few more than a row shows: games you already own are dropped in the browser, and so are
// games that appeared in a higher row.
const SHELF_SIZE = 24;
/** Trending is longer than the other rows: it is the one most likely to be thinned out by "hide what I know". */
const TRENDING_SHELF_SIZE = 60;
const MIN_SHELF = 4;

/** Shelves that are the same for everybody. Cached for 30 minutes (and only when there is something to show). */
async function buildCurated(): Promise<{ shelves: ShelfRow[]; indexed: number }> {
  const sb = client();
  const indexed = await indexSize();
  if (!sb || indexed === 0) return { shelves: [], indexed };
  const sel = () => sb.from("game_meta").select(COLS);
  const byRating = (qb: QB, limit = SHELF_SIZE) => qb.order("rating", { ascending: false, nullsFirst: false }).limit(limit);

  const trending = await trendingIds();
  const defs: Array<{ id: string; title: string; subtitle: string; rows: Promise<MetaRecord[]> }> = [
    {
      id: "trending",
      title: "Trending on Tabletopd",
      subtitle: "Loved on Tabletopd, fresh activity first",
      rows:
        trending.size >= MIN_SHELF
          ? run(sel().in("bgg_id", [...trending.keys()])).then((r) =>
              r.sort((a, b) => (trending.get(b.bgg_id) ?? 0) - (trending.get(a.bgg_id) ?? 0) || (b.users_rated ?? 0) - (a.users_rated ?? 0))
                .slice(0, TRENDING_SHELF_SIZE),
            )
          : Promise.resolve([]),
    },
    {
      id: "two-players",
      title: "Great at 2 Players",
      subtitle: "Quick, approachable head-to-heads",
      // Best at exactly two, light-to-medium, an hour or less. Ranked by rating weighted by how many
      // people rated it, so well-known duelers (7 Wonders Duel, Patchwork, Jaipur, Splendor Duel)
      // come before obscure high scorers. A longer list than the other rows, since it gets thinned
      // out by "hide what I know".
      rows: run(
        sel()
          .contains("best_at_players", pgArray([2]))
          .gte("users_rated", 5000)
          .gte("weight", 1)
          .lte("weight", 2.5)
          .lte("playing_time", 60)
          .gte("rating", 7.2)
          .order("users_rated", { ascending: false, nullsFirst: false })
          .limit(80),
      ).then((r) =>
        r
          .sort((x, y) => Number(y.rating) * Math.log10(y.users_rated ?? 1) - Number(x.rating) * Math.log10(x.users_rated ?? 1))
          .slice(0, 40),
      ),
    },
    {
      id: "light-relaxing",
      title: "Light & Relaxing Strategy",
      subtitle: "Easy to teach, calm to play",
      rows: run(
        byRating(
          sel()
            .gte("weight", 1)
            .lte("weight", 2)
            .gte("rating", 7)
            .gte("users_rated", 2000)
            .lte("playing_time", 75)
            .not("categories", "ov", pgArray(["Party Game", "Wargame", "Fighting", "Horror", "Bluffing", "Negotiation"])),
        ),
      ),
    },
    {
      id: "under-30",
      title: "Under 30 Minutes",
      subtitle: "Big fun, small time slot",
      rows: run(byRating(sel().gte("playing_time", 10).lt("playing_time", 30).gte("rating", 7).gte("users_rated", 2000))),
    },
  ];

  const shelves: ShelfRow[] = [];
  const all = await Promise.all(defs.map((d) => d.rows));
  const covered = await withCovers(all.flat().map(metaToGame), 15_000);
  const byId = new Map(covered.map((g) => [g.id, g]));
  defs.forEach((d, i) => {
    const games = all[i].map((r) => byId.get(String(r.bgg_id)) ?? metaToGame(r));
    if (games.length >= MIN_SHELF) shelves.push({ id: d.id, title: d.title, subtitle: d.subtitle, games });
  });
  return { shelves, indexed };
}

const cachedCurated = unstable_cache(
  async () => {
    const r = await buildCurated();
    if (r.shelves.length === 0) throw new NotCacheable();
    return r;
  },
  ["discover-curated-v7"],
  { revalidate: 1800 },
);
export async function curatedShelves(): Promise<{ shelves: ShelfRow[]; indexed: number }> {
  try {
    return await cachedCurated();
  } catch {
    return buildCurated();
  }
}

/** "Because you loved X": games sharing the most mechanics and categories, of similar weight. */
export async function similarTo(id: string, exclude: string[]): Promise<{ title: string; games: Game[] } | null> {
  const sb = client();
  if (!sb || !/^\d+$/.test(id)) return null;
  const metas = await ensureMeta([id]);
  const src = metas.get(Number(id));
  if (!src) return null;
  const mechanics = src.mechanics ?? [];
  const categories = src.categories ?? [];
  if (mechanics.length + categories.length === 0) return null;

  const skip = exclude.filter((x) => /^\d+$/.test(x)).slice(0, 400);
  // Two simple queries (shares a mechanic / shares a category), merged: avoids packing quoted names into an or() filter.
  const query = (column: "mechanics" | "categories", values: string[]) => {
    if (values.length === 0) return Promise.resolve<MetaRecord[]>([]);
    let qb = sel(sb).gte("users_rated", 500).neq("bgg_id", src.bgg_id).overlaps(column, pgArray(values));
    if (skip.length) qb = qb.not("bgg_id", "in", `(${skip.join(",")})`);
    return run(qb.order("rating", { ascending: false, nullsFirst: false }).limit(200));
  };
  const [byMechanic, byCategory] = await Promise.all([query("mechanics", mechanics), query("categories", categories)]);
  const pool = [...new Map([...byMechanic, ...byCategory].map((r) => [r.bgg_id, r])).values()];

  const taste = buildTaste([src]);
  const ranked = pool
    .map((r) => ({ r, s: matchScore(r, taste) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, SHELF_SIZE)
    .map((x) => x.r);
  if (ranked.length < MIN_SHELF) return null;
  return { title: src.name, games: await withCovers(ranked.map(metaToGame), 6000) };
}

const sel = (sb: NonNullable<ReturnType<typeof client>>): QB => sb.from("game_meta").select(COLS);

/* ------------------------------- picked for you ------------------------------ */

export interface PickedInput {
  /** Games the user rated 4 stars or more, with the rating */
  loved: Array<{ id: string; rating: number }>;
  top4: string[];
  wishlist: string[];
  /** The rest of the shelf (other owned or played games, middling ratings), each with a small weight */
  other?: Array<{ id: string; weight: number }>;
  /** Games they own, played or rated: never recommended */
  exclude: string[];
}

const nameList = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;

/**
 * "Picked for you": the mechanics, categories and typical complexity of everything the user loves
 * (4-star+ ratings, Top 4 favourites, wishlist), matched against the index. Favourites count most.
 */
export async function pickedForYou(input: PickedInput): Promise<{ subtitle: string; games: Game[] } | null> {
  const sb = client();
  if (!sb) return null;
  const ok = (id: string) => /^\d{1,9}$/.test(id);

  const importance = new Map<number, number>(); // bgg id -> how much this game shapes the taste
  const add = (id: string, w: number) => ok(id) && importance.set(Number(id), (importance.get(Number(id)) ?? 0) + w);
  for (const l of input.loved.slice(0, 60)) add(l.id, 1 + Math.max(0, Math.min(1, l.rating - 4)) * 0.5);
  for (const id of input.top4.slice(0, 4)) add(id, 2);
  for (const id of input.wishlist.slice(0, 40)) add(id, 0.8);
  for (const o of (input.other ?? []).slice(0, 200)) add(o.id, o.weight); // the rest of the shelf, at a lower weight
  if (importance.size < 2) return null;

  // Index rows for these games; a few missing ones (not in the index yet) are fetched from BGG.
  const seeds = new Map<number, MetaRecord>();
  const ids = [...importance.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    for (const r of await run(sb.from("game_meta").select(COLS).in("bgg_id", ids.slice(i, i + 100)))) seeds.set(r.bgg_id, r);
  }
  const missing = ids.filter((id) => !seeds.has(id)).slice(0, 20);
  if (missing.length > 0 && process.env.BGG_API_TOKEN) {
    const fetched = await Promise.race([getMetas(missing.map(String)), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
    for (const m of fetched ?? []) seeds.set(m.bgg_id, m as unknown as MetaRecord);
  }
  if (seeds.size < 2) return null;

  const taste = buildTaste(seeds.values(), importance);
  const top = (prefix: "m:" | "c:", n: number) =>
    [...taste.tags].filter(([k]) => k.startsWith(prefix)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k.slice(2));
  const topMechanics = top("m:", 8);
  const topCategories = top("c:", 5);
  if (topMechanics.length + topCategories.length === 0) return null;

  const skip = new Set([...input.exclude.filter(ok).map(Number), ...importance.keys()]); // owned/played, and the seeds themselves
  const skipList = [...skip].slice(0, 500);
  // Complexity is a hard limit, not just a nudge: a shelf that says "around 1.8" must not lead with a
  // 3.1. Candidates must be within `band` of the user's typical complexity (widened if that leaves too few).
  const pool = (column: "mechanics" | "categories", values: string[], band: number) => {
    if (values.length === 0) return Promise.resolve<MetaRecord[]>([]);
    let qb = sb.from("game_meta").select(COLS).gte("users_rated", 500).overlaps(column, pgArray(values));
    if (taste.weight) qb = qb.gte("weight", Math.max(1, taste.weight - band)).lte("weight", taste.weight + band);
    if (skipList.length) qb = qb.not("bgg_id", "in", `(${skipList.join(",")})`);
    return run(qb.order("rating", { ascending: false, nullsFirst: false }).limit(250));
  };
  let candidates: MetaRecord[] = [];
  for (const band of taste.weight ? [0.7, 1.1, 1.6] : [0]) {
    const [byMechanic, byCategory] = await Promise.all([
      pool("mechanics", topMechanics, band),
      pool("categories", topCategories, band),
    ]);
    candidates = [...new Map([...byMechanic, ...byCategory].map((r) => [r.bgg_id, r])).values()].filter((r) => !skip.has(r.bgg_id));
    if (candidates.length >= SHELF_SIZE * 2) break;
  }

  const ranked = candidates
    .map((r) => ({ r, s: matchScore(r, taste) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, SHELF_SIZE)
    .map((x) => x.r);
  if (ranked.length < MIN_SHELF) return null;

  const weightNote = taste.weight ? ` · around ${taste.weight.toFixed(1)} complexity` : "";
  return {
    subtitle: `Leans toward ${nameList([...topMechanics.slice(0, 2), ...topCategories.slice(0, 1)])}${weightNote}`,
    games: await withCovers(ranked.map(metaToGame), 6000),
  };
}
