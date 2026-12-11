import type { Game } from "./types";
import { validImageUrl } from "./images";
import { resolveImageIds } from "./bggImages";
import { getThings } from "./bgg";

/**
 * Cover images for generated link-preview cards.
 *
 * The image renderer fetches any <img src="https://..."> itself and fails the WHOLE image if one
 * download errors. So covers are downloaded here first, with a timeout and a size cap, and handed
 * over as data URIs; any cover that still can't be fetched becomes null and the card draws a
 * typographic placeholder instead. Nothing in here throws.
 *
 * The renderer can only decode PNG and JPEG (not WebP). BGG's URLs are signed, so a URL's
 * "filters:format(...)" part can't be rewritten; a cover in an unsupported format is skipped and
 * the next candidate (e.g. the thumbnail) is used.
 */

const UA = "Mozilla/5.0 (compatible; Tabletopd/1.0)";
const FETCH_TIMEOUT_MS = 6000;
// Big box scans exist (a 2.4 MB PNG cover is normal); they are only drawn at 180x240, but we still
// have to download them. Anything bigger than this falls back to the small thumbnail instead.
const MAX_BYTES = 4_000_000;
const LOOKUP_TIMEOUT_MS = 4000;

async function fetchAsDataUri(url: string, timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_BYTES): Promise<string | null> {
  const short = url.slice(0, 90);
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": UA, Accept: "image/jpeg,image/png;q=0.9,*/*;q=0.5" },
    });
    if (!res.ok) {
      console.warn(`[og] cover HTTP ${res.status}: ${short}`);
      return null;
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "image/jpeg" && type !== "image/png") {
      console.warn(`[og] cover is ${type || "an unknown type"}, which the renderer can't use: ${short}`);
      return null;
    }
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
      console.warn(`[og] cover is ${declared} bytes, over the ${maxBytes} cap: ${short}`);
      return null;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch (e) {
    console.warn(`[og] cover fetch failed (${e instanceof Error ? e.message : e}): ${short}`);
    return null;
  }
}

/**
 * A profile picture (already a small 256x256 JPEG) as a data URI, or null. Short timeout and a small
 * size cap: a missing or slow avatar must never hold up or break the preview card.
 */
export async function loadAvatar(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  return fetchAsDataUri(url, 3000, 400_000);
}

async function firstThatLoads(urls: string[]): Promise<string | null> {
  for (const url of urls) {
    const data = await fetchAsDataUri(url);
    if (data) return data;
  }
  return null;
}

/** Cover URLs worth trying for a game, best first: BGG's <image>, then its <thumbnail>. */
function candidates(game: Game): string[] {
  return [validImageUrl(game.image), validImageUrl(game.thumbnail)].filter((u): u is string => Boolean(u));
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

/**
 * One data URI (or null) per game, in order.
 *  1. Games with no cover URL of their own are looked up in the Supabase `game_images` cache
 *     (and BGG, when a token is set).
 *  2. Each cover is downloaded and embedded.
 *  3. Games whose covers all failed (too big, wrong format, unreachable) get one more chance with
 *     the thumbnail/image straight from BGG's official API, in a single batched request.
 */
export async function loadCovers(games: Game[]): Promise<Array<string | null>> {
  const urls = games.map(candidates);

  const missing = games
    .map((g, i) => (urls[i].length === 0 && /^\d+$/.test(g.id) ? g.id : null))
    .filter((x): x is string => x !== null);
  if (missing.length > 0) {
    try {
      const found = await withTimeout(resolveImageIds(missing), LOOKUP_TIMEOUT_MS);
      if (found) {
        games.forEach((g, i) => {
          const url = validImageUrl(found.images[g.id]);
          if (urls[i].length === 0 && url) urls[i] = [url];
        });
      }
    } catch {
      /* fall through to the next steps */
    }
  }

  const covers = await Promise.all(urls.map(firstThatLoads));

  // Second chance for the ones that failed.
  const retry = games
    .map((g, i) => (covers[i] === null && /^\d+$/.test(g.id) ? i : -1))
    .filter((i) => i >= 0);
  if (retry.length > 0 && process.env.BGG_API_TOKEN) {
    try {
      const result = await withTimeout(getThings(retry.map((i) => games[i].id)), LOOKUP_TIMEOUT_MS + 2000);
      if (result) {
        await Promise.all(
          retry.map(async (i) => {
            const thing = result.things.get(games[i].id);
            if (!thing) return;
            // Smallest first this time: a thumbnail is what's left when the full cover was too big.
            const tried = new Set(urls[i]);
            const next = [validImageUrl(thing.thumbnail), validImageUrl(thing.image)].filter(
              (u): u is string => Boolean(u) && !tried.has(u!),
            );
            covers[i] = await firstThatLoads(next);
          }),
        );
      }
    } catch {
      /* placeholders it is */
    }
  }
  return covers;
}
