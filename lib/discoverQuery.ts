import type { SortId } from "./types";

/**
 * The Discover filters as one plain object, plus the URL (de)serialization that makes a filtered
 * view shareable and bookmarkable. Safe to import from both server and client code.
 *
 * Example URL:  /?players=2&weight=light-medium&time=30-60&tags=co-op,tile-placement&sort=trending
 */

export type IndexSort = "trending" | "match" | "quick";
export type DiscoverSort = SortId | IndexSort;

/** Player-count chips. 5 means "5 or more". */
export const PLAYER_CHOICES = [2, 3, 4, 5] as const;
export const playerLabel = (n: number) => (n >= 5 ? "5P+" : `${n}P`);

export interface Band {
  id: string;
  label: string;
  /** inclusive lower bound, exclusive upper bound unless `maxInclusive` */
  min: number;
  max: number;
  maxInclusive?: boolean;
  minExclusive?: boolean;
}

/** BGG "average weight" runs from 1 (light) to 5 (heavy). */
export const WEIGHT_BANDS: Band[] = [
  { id: "light", label: "Light (< 1.8)", min: 1, max: 1.8 },
  { id: "light-medium", label: "Light-Medium (1.8–2.5)", min: 1.8, max: 2.5 },
  { id: "medium", label: "Medium (2.5–3.3)", min: 2.5, max: 3.3 },
  { id: "heavy", label: "Heavy (3.3+)", min: 3.3, max: 5.01 },
];

/** Minutes. Boundary minutes belong to the shorter band, except "Under 30m" which is strict. */
export const TIME_BANDS: Band[] = [
  { id: "under-30", label: "Under 30m", min: 1, max: 30 },
  { id: "30-60", label: "30–60m", min: 30, max: 60, maxInclusive: true },
  { id: "60-90", label: "60–90m", min: 60, max: 90, maxInclusive: true, minExclusive: true },
  { id: "90-plus", label: "90m+", min: 90, max: 10001, minExclusive: true },
];

export interface Tag {
  id: string;
  label: string;
  /** Which game_meta column the BGG names live in. */
  column: "mechanics" | "categories";
  /** Any of these BGG names counts as a match (BGG renames things now and then). */
  values: string[];
}

export const TAGS: Tag[] = [
  { id: "tile-placement", label: "Tile Placement", column: "mechanics", values: ["Tile Placement"] },
  // BGG has no "Engine Building" tag any more (checked against 1,500 games), so this chip would be empty.
  { id: "economic", label: "Economic", column: "categories", values: ["Economic"] },
  {
    id: "card-drafting",
    label: "Card Drafting",
    column: "mechanics",
    values: ["Open Drafting", "Closed Drafting", "Card Drafting", "Drafting"],
  },
  { id: "co-op", label: "Co-op", column: "mechanics", values: ["Cooperative Game"] },
  { id: "push-your-luck", label: "Push Your Luck", column: "mechanics", values: ["Push Your Luck"] },
  {
    id: "worker-placement",
    label: "Worker Placement",
    column: "mechanics",
    values: ["Worker Placement", "Worker Placement, Different Worker Types", "Worker Placement with Dice Workers"],
  },
  { id: "deck-building", label: "Deck Building", column: "mechanics", values: ["Deck, Bag, and Pool Building", "Deck Construction"] },
  { id: "set-collection", label: "Set Collection", column: "mechanics", values: ["Set Collection"] },
  { id: "dice-rolling", label: "Dice Rolling", column: "mechanics", values: ["Dice Rolling"] },
  { id: "area-control", label: "Area Control", column: "mechanics", values: ["Area Majority / Influence"] },
  { id: "hand-management", label: "Hand Management", column: "mechanics", values: ["Hand Management"] },
  { id: "bluffing", label: "Bluffing", column: "categories", values: ["Bluffing"] },
  { id: "party", label: "Party Game", column: "categories", values: ["Party Game"] },
  { id: "abstract", label: "Abstract", column: "categories", values: ["Abstract Strategy"] },
  { id: "animals", label: "Animals", column: "categories", values: ["Animals"] },
  { id: "fantasy", label: "Fantasy", column: "categories", values: ["Fantasy"] },
];

export const SORT_CHOICES: { id: DiscoverSort; label: string }[] = [
  { id: "popular", label: "Popular & Approachable" },
  { id: "trending", label: "Trending on Tabletopd" },
  { id: "highest", label: "Highest Rated" },
  { id: "match", label: "Best Match" },
  { id: "quick", label: "Quickest to Play" },
  { id: "rated", label: "Most Rated" },
  { id: "newest", label: "Newest" },
  { id: "hot", label: "Hot on BGG" },
];

/** "featured" = curated shelves; "all" = the filterable grid. Any search or filter implies "all". */
export type DiscoverView = "featured" | "all";

export interface DiscoverQuery {
  view: DiscoverView;
  q: string;
  sort: DiscoverSort;
  /** 2, 3, 4 or 5 (5 = five or more). null = any. */
  players: number | null;
  weight: string | null;
  time: string | null;
  tags: string[];
  /** Hide games already on the signed-in user's shelf (owned, wishlisted, rated or played). */
  hideKnown: boolean;
}

export const DEFAULT_QUERY: DiscoverQuery = {
  view: "featured",
  q: "",
  sort: "popular",
  players: null,
  weight: null,
  time: null,
  tags: [],
  hideKnown: false,
};

const SORT_IDS = new Set<string>(SORT_CHOICES.map((s) => s.id));
const WEIGHT_IDS = new Set(WEIGHT_BANDS.map((b) => b.id));
const TIME_IDS = new Set(TIME_BANDS.map((b) => b.id));
const TAG_IDS = new Set(TAGS.map((t) => t.id));

/** Whatever the URL says, anything unrecognised is dropped, so a hand-edited link can't break the page. */
export function parseQuery(params: { get(name: string): string | null }): DiscoverQuery {
  const sort = params.get("sort") ?? "";
  const players = Number(params.get("players"));
  const weight = params.get("weight") ?? "";
  const time = params.get("time") ?? "";
  const tags = (params.get("tags") ?? "").split(",").filter((t) => TAG_IDS.has(t));
  const parsed: DiscoverQuery = {
    view: "featured",
    q: (params.get("q") ?? "").slice(0, 100),
    sort: SORT_IDS.has(sort) ? (sort as DiscoverSort) : "popular",
    players: Number.isInteger(players) && players >= 2 && players <= 5 ? players : null,
    weight: WEIGHT_IDS.has(weight) ? weight : null,
    time: TIME_IDS.has(time) ? time : null,
    tags: [...new Set(tags)],
    hideKnown: params.get("hide") === "1",
  };
  // ?tab=all, or any search/filter in the link, opens the grid; a bare link opens the shelves.
  if (params.get("tab") === "all" || isFiltered(parsed)) parsed.view = "all";
  return parsed;
}

/** Only non-default values are written, so the default view keeps a clean URL. */
export function queryToParams(q: DiscoverQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.view === "all" && !isFiltered(q)) p.set("tab", "all"); // filters already imply the grid
  if (q.q.trim()) p.set("q", q.q.trim());
  if (q.sort !== "popular") p.set("sort", q.sort);
  if (q.players) p.set("players", String(q.players));
  if (q.weight) p.set("weight", q.weight);
  if (q.time) p.set("time", q.time);
  if (q.tags.length) p.set("tags", q.tags.join(","));
  if (q.hideKnown) p.set("hide", "1");
  return p;
}

/** True when the question can only be answered from the game_meta index (not the plain catalogue). */
export function needsIndex(q: DiscoverQuery): boolean {
  return Boolean(q.weight || q.time || q.tags.length > 0 || q.sort === "trending" || q.sort === "match" || q.sort === "quick");
}

/** Anything beyond the default view: shelves are hidden while this is true. */
export function isFiltered(q: DiscoverQuery): boolean {
  return Boolean(q.q.trim() || q.sort !== "popular" || q.players || q.weight || q.time || q.tags.length > 0 || q.hideKnown);
}

/** Number of controls changed from their defaults (search text not counted). */
export function activeFilterCount(q: DiscoverQuery): number {
  return (
    (q.sort !== "popular" ? 1 : 0) +
    (q.players ? 1 : 0) +
    (q.weight ? 1 : 0) +
    (q.time ? 1 : 0) +
    q.tags.length +
    (q.hideKnown ? 1 : 0)
  );
}

/** "2-player · Light-Medium · 30–60m · Co-op" for the results heading. */
export function describeQuery(q: DiscoverQuery): string {
  const parts: string[] = [];
  if (q.players) parts.push(q.players >= 5 ? "5+ players" : `${q.players}-player`);
  const w = WEIGHT_BANDS.find((b) => b.id === q.weight);
  if (w) parts.push(w.label.replace(/\s*\(.*\)/, ""));
  const t = TIME_BANDS.find((b) => b.id === q.time);
  if (t) parts.push(t.label);
  for (const id of q.tags) {
    const tag = TAGS.find((x) => x.id === id);
    if (tag) parts.push(tag.label);
  }
  return parts.join(" · ");
}

export const bandById = (bands: Band[], id: string | null) => bands.find((b) => b.id === id) ?? null;
