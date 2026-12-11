import { XMLParser } from "fast-xml-parser";
import { after } from "next/server";
import type { Game } from "./types";
import { firstValidImageUrl } from "./images";
import { decodeHtmlEntities } from "./text";
import { parseThingMeta, type MetaRow } from "./bggMeta";
import { saveMeta } from "./gameMeta";

/**
 * Server-side access to BGG's official XML API2. Every request carries the app's
 * BGG_API_TOKEN, has a hard timeout, and /thing lookups are batched (20 ids per
 * request) and remembered in-process so repeat views never re-ask BGG.
 */

export const BGG = "https://boardgamegeek.com/xmlapi2";
const TIMEOUT_MS = 6000;
const RETRIES_ON_202 = 2; // BGG sometimes answers 202 first; try again after a short wait
const RETRY_202_DELAY_MS = 1200;
const THING_BATCH = 15; // BGG's hard limit is 20 ids per /thing call; 15 leaves headroom
const PAUSE_BETWEEN_BATCHES_MS = 250; // and we space calls out so bursts don't get throttled (429)
const THING_TTL_MS = 6 * 60 * 60 * 1000;
const THING_CACHE_MAX = 4000;

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });

export function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GET + parse an XML API2 URL. Throws on a non-2xx response, a timeout, or a 202 that never
 * becomes a real response.
 *
 * BGG answers 202 ("accepted, still preparing") with a body that has no items. Treating that
 * as an empty result would look like "this game has no image", so we wait and retry instead,
 * and never let Next's fetch cache keep a 202 around (cache: "no-store"; our own in-process
 * and Supabase caches handle repeat requests).
 */
export async function bggFetch(url: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/xml" };
  const token = process.env.BGG_API_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.status === 202) {
      if (attempt < RETRIES_ON_202) {
        await sleep(RETRY_202_DELAY_MS);
        continue;
      }
      throw new Error("BGG is still preparing this response (202)");
    }
    if (!res.ok) throw new Error(`BGG responded ${res.status}`);
    return parser.parse(await res.text());
  }
}

/* --------------------------------- things --------------------------------- */

/** The metadata we use from a BGG <item>. */
export interface Thing {
  id: string;
  name: string;
  yearPublished: number | null;
  thumbnail: string | null;
  image: string | null;
  minPlayers: number;
  maxPlayers: number;
  playingTime: number;
  rating: number | null;
}

export function thingToGame(t: Thing): Game {
  return { ...t };
}

interface G {
  __bggThings?: Map<string, { thing: Thing; until: number }>;
  __bggActive?: number;
  __bggWaiters?: Array<() => void>;
}
const g = globalThis as unknown as G;
const cache = (g.__bggThings ??= new Map());
const waiters = (g.__bggWaiters ??= []);

/** One BGG /thing request at a time, across all concurrent requests to this server instance. */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if ((g.__bggActive ?? 0) >= 1) await new Promise<void>((r) => waiters.push(r));
  g.__bggActive = (g.__bggActive ?? 0) + 1;
  try {
    return await fn();
  } finally {
    g.__bggActive = (g.__bggActive ?? 1) - 1;
    waiters.shift()?.();
  }
}

function remember(t: Thing) {
  if (cache.size >= THING_CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(t.id, { thing: t, until: Date.now() + THING_TTL_MS });
}

async function fetchBatch(ids: string[]): Promise<{ things: Thing[]; metas: MetaRow[] }> {
  const data = (await bggFetch(`${BGG}/thing?id=${ids.join(",")}&stats=1`)) as { items?: { item?: unknown } };
  const items = toArray(data.items?.item) as Record<string, any>[];
  // The same response also carries weight, mechanics, categories and the player-count poll.
  // Keep them (Discover's filters run on them) instead of throwing them away.
  const metas = items.map((item) => parseThingMeta(item)).filter((m): m is MetaRow => m !== null);
  const things = items.map((item): Thing => {
    const names = toArray(item.name) as Record<string, any>[];
    const primary = names.find((n) => n["@_type"] === "primary") ?? names[0];
    const avg = num(item.statistics?.ratings?.average?.["@_value"], 0);
    const year = num(item.yearpublished?.["@_value"], 0);
    return {
      id: String(item["@_id"]),
      // BGG double-encodes some titles, e.g. "Andromeda&#039;s Edge"
      name: decodeHtmlEntities(String(primary?.["@_value"] ?? "Unknown")),
      yearPublished: year || null,
      // Newer games can have only one of <image> / <thumbnail>; fill in whichever is missing.
      thumbnail: firstValidImageUrl(item.thumbnail, item.image),
      image: firstValidImageUrl(item.image, item.thumbnail),
      minPlayers: num(item.minplayers?.["@_value"], 1),
      maxPlayers: num(item.maxplayers?.["@_value"], 1),
      playingTime: num(item.playingtime?.["@_value"], 0),
      rating: avg > 0 ? Math.round(avg * 10) / 10 : null,
    };
  });
  return { things, metas };
}

export interface ThingsResult {
  /** Everything we have (cached or just fetched), keyed by id */
  things: Map<string, Thing>;
  /** Only the things fetched from BGG in this call (use these to fill the image cache) */
  fetched: Thing[];
  /** Ids whose batch request failed (timeout, rate limit...); unknown ids are simply absent */
  failed: string[];
}

/** Metadata for many games: cached ones instantly, the rest in batches of 20. Never throws. */
export async function getThings(ids: string[]): Promise<ThingsResult> {
  const unique = [...new Set(ids)];
  const things = new Map<string, Thing>();
  const missing: string[] = [];
  const now = Date.now();
  for (const id of unique) {
    const hit = cache.get(id);
    if (hit && hit.until > now) things.set(id, hit.thing);
    else missing.push(id);
  }

  const fetched: Thing[] = [];
  const failed: string[] = [];
  const metas: MetaRow[] = [];
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += THING_BATCH) batches.push(missing.slice(i, i + THING_BATCH));

  // Sequential, with a short pause after each call (the pause happens while holding the single
  // slot, so it also spaces out calls from different requests).
  for (const batch of batches) {
    await limited(async () => {
      try {
        const result = await fetchBatch(batch);
        metas.push(...result.metas);
        for (const t of result.things) {
          remember(t);
          things.set(t.id, t);
          fetched.push(t);
        }
      } catch (e) {
        console.error(`[bgg] /thing batch of ${batch.length} failed:`, e instanceof Error ? e.message : e);
        failed.push(...batch);
      }
      await sleep(PAUSE_BETWEEN_BATCHES_MS);
    });
  }
  saveMetaInBackground(metas);
  return { things, fetched, failed };
}

/** Metadata rows (weight, mechanics...) for games straight from BGG, in batches. Never throws. */
export async function getMetas(ids: string[]): Promise<MetaRow[]> {
  const unique = [...new Set(ids)].filter((id) => /^\d+$/.test(id));
  const out: MetaRow[] = [];
  for (let i = 0; i < unique.length; i += THING_BATCH) {
    await limited(async () => {
      try {
        out.push(...(await fetchBatch(unique.slice(i, i + THING_BATCH))).metas);
      } catch (e) {
        console.error("[bgg] meta batch failed:", e instanceof Error ? e.message : e);
      }
      await sleep(PAUSE_BETWEEN_BATCHES_MS);
    });
  }
  saveMetaInBackground(out);
  return out;
}

/** Upserts game_meta rows without making the caller wait (and without ever throwing). */
export function saveMetaInBackground(rows: MetaRow[]): void {
  if (rows.length === 0) return;
  const job = () => saveMeta(rows);
  try {
    after(job); // keeps the serverless function alive until the write finishes
  } catch {
    void job(); // outside a request (scripts, tests)
  }
}

/* ------------------------------ game details ------------------------------ */

/** The descriptive fields of a BGG <item> (description, categories, mechanics...). */
export interface ThingDetails {
  /** Full-size cover, for the details popup (cards use the thumbnail) */
  image: string | null;
  description: string | null;
  categories: string[];
  mechanics: string[];
  designers: string[];
  minAge: number | null;
  weight: number | null;
}

const detailsCache = ((globalThis as unknown as { __bggDetails?: Map<string, { d: ThingDetails; until: number }> })
  .__bggDetails ??= new Map());

/** BGG descriptions are HTML-ish text with entity-encoded markup and line breaks; make it plain. */
function cleanDescription(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = decodeHtmlEntities(raw)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return null;
  return text.length > 1200 ? `${text.slice(0, 1200).replace(/\s+\S*$/, "")}…` : text;
}

/**
 * Description, categories, mechanics and more for one game, from BGG's /thing endpoint.
 * Needs BGG_API_TOKEN. Returns null if BGG can't be reached; cached in-process for 6 hours.
 */
export async function getThingDetails(id: string): Promise<ThingDetails | null> {
  const hit = detailsCache.get(id);
  if (hit && hit.until > Date.now()) return hit.d;

  try {
    const data = await limited(async () => {
      const res = (await bggFetch(`${BGG}/thing?id=${encodeURIComponent(id)}&stats=1`)) as {
        items?: { item?: unknown };
      };
      await sleep(PAUSE_BETWEEN_BATCHES_MS);
      return res;
    });
    const item = toArray(data.items?.item)[0] as Record<string, any> | undefined;
    if (!item) return null;

    const meta = parseThingMeta(item);
    if (meta) saveMetaInBackground([meta]);

    const links = toArray(item.link) as Array<Record<string, string>>;
    const names = (type: string) =>
      links.filter((l) => l["@_type"] === type).map((l) => decodeHtmlEntities(String(l["@_value"])));
    const weight = num(item.statistics?.ratings?.averageweight?.["@_value"], 0);
    const minAge = num(item.minage?.["@_value"], 0);

    const details: ThingDetails = {
      image: firstValidImageUrl(item.image, item.thumbnail),
      description: cleanDescription(item.description),
      categories: names("boardgamecategory"),
      mechanics: names("boardgamemechanic"),
      designers: names("boardgamedesigner").filter((d) => d !== "(Uncredited)"),
      minAge: minAge > 0 ? minAge : null,
      weight: weight > 0 ? Math.round(weight * 10) / 10 : null,
    };
    if (detailsCache.size >= 500) detailsCache.delete(detailsCache.keys().next().value as string);
    detailsCache.set(id, { d: details, until: Date.now() + THING_TTL_MS });
    return details;
  } catch (e) {
    console.error(`[bgg] details for ${id} failed:`, e instanceof Error ? e.message : e);
    return null;
  }
}
