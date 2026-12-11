import type { Game } from "./types";
import { validImageUrl } from "./images";
import { resolveImageIds } from "./bggImages";

/**
 * Cover images for generated link-preview cards.
 *
 * The image renderer fetches any <img src="https://..."> itself and fails the WHOLE image if one
 * download errors. So covers are downloaded here first, with a timeout and a size cap, and handed
 * over as data URIs; any cover that can't be fetched becomes null and the card draws a typographic
 * placeholder instead. Nothing in here throws.
 */

const FETCH_TIMEOUT_MS = 3500;
const MAX_BYTES = 1_400_000; // skip huge originals; the smaller thumbnail is tried next
const LOOKUP_TIMEOUT_MS = 4000;

async function fetchAsDataUri(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!/^image\/(jpeg|png)/.test(type)) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    return `data:${type.split(";")[0]};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Cover URLs worth trying for a game, best first: BGG's <image>, then its <thumbnail>. */
function candidates(game: Game): string[] {
  return [validImageUrl(game.image), validImageUrl(game.thumbnail)].filter((u): u is string => Boolean(u));
}

/**
 * One data URI (or null) per game, in order. Games with no cover URL of their own are looked up
 * in the Supabase `game_images` cache (and BGG, when a token is set) first.
 */
export async function loadCovers(games: Game[]): Promise<Array<string | null>> {
  const urls = games.map(candidates);

  const missing = games.map((g, i) => (urls[i].length === 0 && /^\d+$/.test(g.id) ? g.id : null)).filter((x): x is string => x !== null);
  if (missing.length > 0) {
    try {
      const found = await Promise.race([
        resolveImageIds(missing),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS)),
      ]);
      if (found) {
        games.forEach((g, i) => {
          const url = validImageUrl(found.images[g.id]);
          if (urls[i].length === 0 && url) urls[i] = [url];
        });
      }
    } catch {
      /* fall through to placeholders */
    }
  }

  return Promise.all(
    urls.map(async (list) => {
      for (const url of list) {
        const data = await fetchAsDataUri(url);
        if (data) return data;
      }
      return null;
    }),
  );
}
