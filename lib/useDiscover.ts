"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Game, SearchResponse, Shelf, ShelfEntry } from "./types";
import { rememberCovers } from "./imageCache";
import {
  DEFAULT_QUERY,
  needsIndex,
  parseQuery,
  queryToParams,
  type DiscoverQuery,
} from "./discoverQuery";

const DEBOUNCE_MS = 350;
const PAGE = 24;

/** A game the user already has a history with: owned, rated or played (a wishlist alone doesn't count). */
export const isKnownGame = (e: ShelfEntry | undefined) => Boolean(e && (e.owned || e.rating > 0 || e.playedOn));

/** Games the user loves, best first. Used to rank "Best Match" and for "Because you loved...". */
export function lovedGames(shelf: Shelf, max = 6): ShelfEntry[] {
  const entries = Object.values(shelf).filter((e) => /^\d+$/.test(e.game.id));
  const rated = entries.filter((e) => e.rating >= 4).sort((a, b) => b.rating - a.rating || b.updatedAt - a.updatedAt);
  if (rated.length > 0) return rated.slice(0, max);
  return entries.filter((e) => e.owned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.min(max, 4));
}

function requestKey(dq: DiscoverQuery, limit: number, hide: boolean, taste: string, known = 0): string {
  const mode = needsIndex(dq) ? "index" : "feed";
  return [
    mode,
    dq.q.trim(),
    dq.sort,
    dq.players ?? "",
    dq.weight ?? "",
    dq.time ?? "",
    dq.tags.join(","),
    hide ? `1:${known}` : 0, // with "hide" on, owning or rating another game refills the page
    limit,
    dq.sort === "match" ? taste : "",
  ].join("|");
}

/**
 * State + fetching for Discover. Lives in the page so it survives tab switches.
 *
 * - Filters live in the URL (?players=2&weight=light&tags=co-op...), so a filtered view can be
 *   bookmarked or shared. The server renders the default view; a link with filters swaps in the
 *   filtered results right after load.
 * - Plain browsing (search text, sort, player count) keeps using the catalogue feed. Anything that
 *   needs weight, mechanics or "trending" is answered by /api/discover from the game_meta index.
 * - `initial` is the feed the server already rendered for the default view: shown immediately, no
 *   request. If it was only a quick local stand-in (`provisional`), the live version is fetched
 *   and swapped in quietly.
 */
export function useDiscover(initial: SearchResponse | null, shelf: Shelf, signedIn: boolean) {
  const [dq, setDq] = useState<DiscoverQuery>(DEFAULT_QUERY);
  const [limit, setLimit] = useState(PAGE);
  const [games, setGames] = useState<Game[]>(initial?.games ?? []);
  const [source, setSource] = useState<SearchResponse["source"]>(initial?.source ?? "local");
  const [note, setNote] = useState<string | undefined>(initial?.source === "mock" ? initial.note : undefined);
  const [hotAvailable, setHotAvailable] = useState(Boolean(initial?.hotAvailable));
  const [sortApplied, setSortApplied] = useState(initial?.sortApplied !== false);
  const [hasMore, setHasMore] = useState(false);
  const [indexed, setIndexed] = useState<number | null>(null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);

  const dqRef = useRef(dq);
  dqRef.current = dq;
  const hide = dq.hideKnown && signedIn;
  const tasteIds = useMemo(() => lovedGames(shelf).map((e) => e.game.id).join(","), [shelf]);
  const knownCount = useMemo(() => Object.values(shelf).filter(isKnownGame).length, [shelf]);
  const latest = useRef({ shelf, tasteIds });
  latest.current = { shelf, tasteIds };

  const shownKey = useRef<string | null>(initial ? requestKey(DEFAULT_QUERY, PAGE, false, "") : null);
  const upgradePending = useRef(Boolean(initial?.provisional));
  const lastQuery = useRef("");
  const urlReady = useRef(false);
  const lastView = useRef<DiscoverQuery["view"]>("featured");

  // Covers that came with the server-rendered feed are known to every other screen.
  useEffect(() => {
    if (initial) rememberCovers(initial.games);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Read filters from the URL once on load, and again on back/forward.
  useEffect(() => {
    const read = () => {
      const parsed = parseQuery(new URLSearchParams(window.location.search));
      const now = dqRef.current;
      // Closing a game popup (Back) is also a popstate: if the filters in the URL are what is already
      // on screen, leave everything alone (no reset to page 1, no refetch, scroll position kept).
      if (parsed.view === now.view && queryToParams(parsed).toString() === queryToParams(now).toString()) return;
      setDq(parsed);
      setLimit(PAGE);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  // ...and keep the URL in step with the filters afterwards (without adding history entries).
  useEffect(() => {
    if (!urlReady.current) {
      urlReady.current = true; // the first run happens before the URL has been read into state
      return;
    }
    const viewChanged = dq.view !== lastView.current;
    lastView.current = dq.view;
    const params = queryToParams(dq);
    // An open game popup (?game= / ?log=) and the current tab (?view=) live in the URL too; filter changes must not drop them.
    const here = new URLSearchParams(window.location.search);
    for (const k of ["game", "log", "view"]) if (here.get(k)) params.set(k, here.get(k)!);
    const qs = params.toString().replace(/%2C/gi, ","); // keep ?tags=a,b readable
    if (qs === window.location.search.replace(/^\?/, "").replace(/%2C/gi, ",")) return;
    // Switching between Featured and All Games is a navigation (Back returns to the other tab);
    // tweaking filters or typing just rewrites the current entry.
    const url = qs ? `?${qs}` : window.location.pathname;
    if (viewChanged) window.history.pushState(window.history.state, "", url);
    else window.history.replaceState(window.history.state, "", url);
  }, [dq]);

  useEffect(() => {
    // The shelves need no feed: skip the request until the grid is actually shown.
    if (dq.view === "featured") {
      setLoading(false);
      return;
    }
    const key = requestKey(dq, limit, hide, tasteIds, knownCount);
    const isUpgrade = shownKey.current === key && upgradePending.current;
    if (shownKey.current === key && !isUpgrade) {
      setLoading(false); // back to what's already on screen
      return;
    }

    // Only typing needs a debounce; tapping a chip or a sort option is a single deliberate action.
    const typing = dq.q !== lastQuery.current;
    lastQuery.current = dq.q;

    const controller = new AbortController();
    if (!isUpgrade) setLoading(true); // an upgrade swaps in quietly
    const t = setTimeout(
      async () => {
        const useIndex = needsIndex(dq);
        const params = new URLSearchParams();
        params.set("limit", String(limit));
        if (dq.q.trim()) params.set("q", dq.q.trim());
        if (dq.sort !== "popular") params.set("sort", dq.sort);
        if (dq.players) params.set("players", String(dq.players));
        if (useIndex) {
          if (dq.weight) params.set("weight", dq.weight);
          if (dq.time) params.set("time", dq.time);
          if (dq.tags.length) params.set("tags", dq.tags.join(","));
          if (dq.sort === "match" && latest.current.tasteIds) params.set("taste", latest.current.tasteIds);
        }
        if (hide) {
          // Left out on the server, before the page is cut, so every page comes back full (24, 48...).
          // The same list is sent on every "Load more", so the pages line up without gaps or repeats.
          const known = Object.values(latest.current.shelf)
            .filter(isKnownGame)
            .map((e) => e.game.id)
            .filter((id) => /^\d+$/.test(id))
            .sort((a, b) => Number(a) - Number(b));
          if (known.length) params.set("exclude", known.slice(0, 500).join(","));
        }
        try {
          const res = await fetch(`${useIndex ? "/api/discover" : "/api/bgg/search"}?${params}`, {
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`Search failed (${res.status})`);
          const data = (await res.json()) as SearchResponse;
          rememberCovers(data.games); // covers in these results become available to every other screen
          setGames(data.games);
          setSource(data.source);
          setHotAvailable(Boolean(data.hotAvailable));
          setSortApplied(data.sortApplied !== false);
          setNote(data.source === "mock" ? data.note : undefined);
          setHasMore(Boolean(data.hasMore));
          setIndexed(data.source === "index" ? (data.indexed ?? 0) : null);
          setError(null);
          setLoading(false);
          shownKey.current = key;
          upgradePending.current = false;
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
          if (!isUpgrade) setError((e as Error).message); // a failed quiet upgrade just keeps what's shown
          setLoading(false);
          if (isUpgrade) upgradePending.current = false; // don't retry in a loop
        }
      },
      typing ? DEBOUNCE_MS : 0,
    );
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [dq, limit, hide, tasteIds, knownCount]);


  /** Change some filters at once; the page of results starts over. */
  const update = useCallback((patch: Partial<DiscoverQuery>) => {
    // Touching any search or filter control moves you from the shelves to the grid.
    setDq((d) => ({ ...d, view: "all", ...patch }));
    setLimit(PAGE);
  }, []);

  const toggleTag = useCallback((id: string) => {
    setDq((d) => ({ ...d, view: "all", tags: d.tags.includes(id) ? d.tags.filter((t) => t !== id) : [...d.tags, id] }));
    setLimit(PAGE);
  }, []);

  /** Clear filters (the search text stays) but remain on the grid. */
  const reset = useCallback(() => {
    setDq((d) => ({ ...DEFAULT_QUERY, view: "all", q: d.q }));
    setLimit(PAGE);
  }, []);

  /** Featured clears every filter and the search; All Games keeps whatever is set. */
  const setView = useCallback((view: DiscoverQuery["view"]) => {
    setDq((d) => (view === "featured" ? DEFAULT_QUERY : { ...d, view: "all" }));
    setLimit(PAGE);
  }, []);

  // "Hide games I already own or played": applied live too, so ticking a card's Own button hides it at once.
  const visible = useMemo(() => (hide ? games.filter((g) => !isKnownGame(shelf[g.id])) : games), [hide, games, shelf]);

  return {
    dq,
    update,
    toggleTag,
    reset,
    setView,
    query: dq.q,
    setQuery: (q: string) => update({ q }),
    games: visible,
    source,
    note,
    hotAvailable,
    sortApplied,
    hasMore,
    loadMore: () => setLimit((l) => Math.min(96, l + PAGE)),
    indexed,
    loading,
    error,
    signedIn,
  };
}

export type Discover = ReturnType<typeof useDiscover>;
