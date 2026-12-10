"use client";

import { useEffect, useRef, useState } from "react";
import type { Game, SearchResponse, SortId } from "./types";
import { NO_FILTER, type GameFilter } from "./filters";
import { rememberCovers } from "./imageCache";

const DEBOUNCE_MS = 350;

const keyOf = (query: string, sort: SortId, filter: GameFilter) =>
  `${query.trim()}|${sort}|${filter.players ?? ""}|${filter.maxTime ?? ""}`;
const DEFAULT_KEY = keyOf("", "popular", NO_FILTER);

/**
 * State + fetching for the Discover feed. Lives in the page so it survives tab switches.
 *
 * `initial` is the feed the server already rendered for the default view: it is shown immediately
 * with no request and no debounce. If the server only had a quick local stand-in (`provisional`),
 * the live version is fetched right away and swapped in quietly, without a loading state.
 */
export function useDiscover(initial: SearchResponse | null = null) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortId>("popular");
  const [filter, setFilter] = useState<GameFilter>(NO_FILTER);
  const [games, setGames] = useState<Game[]>(initial?.games ?? []);
  const [source, setSource] = useState<SearchResponse["source"]>(initial?.source ?? "local");
  const [note, setNote] = useState<string | undefined>(initial?.source === "mock" ? initial.note : undefined);
  const [hotAvailable, setHotAvailable] = useState(Boolean(initial?.hotAvailable));
  const [sortApplied, setSortApplied] = useState(initial?.sortApplied !== false);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);

  // The request key the games on screen belong to, and whether a live upgrade is still owed.
  const shownKey = useRef<string | null>(initial ? DEFAULT_KEY : null);
  const upgradePending = useRef(Boolean(initial?.provisional));
  const lastQuery = useRef("");

  // Covers that came with the server-rendered feed are known to every other screen.
  useEffect(() => {
    if (initial) rememberCovers(initial.games);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const key = keyOf(query, sort, filter);
    const isUpgrade = shownKey.current === key && upgradePending.current;
    if (shownKey.current === key && !isUpgrade) {
      setLoading(false); // back to what's already on screen
      return;
    }

    // Only typing needs a debounce; tapping a chip or a sort option is a single deliberate action.
    const typing = query !== lastQuery.current;
    lastQuery.current = query;

    const controller = new AbortController();
    if (!isUpgrade) setLoading(true); // an upgrade swaps in quietly
    const t = setTimeout(
      async () => {
        const params = new URLSearchParams({ q: query.trim(), sort });
        if (filter.players) params.set("players", String(filter.players));
        if (filter.maxTime) params.set("maxTime", String(filter.maxTime));
        try {
          const res = await fetch(`/api/bgg/search?${params}`, { signal: controller.signal });
          if (!res.ok) throw new Error(`Search failed (${res.status})`);
          const data = (await res.json()) as SearchResponse;
          rememberCovers(data.games); // covers in these results become available to every other screen
          setGames(data.games);
          setSource(data.source);
          setHotAvailable(Boolean(data.hotAvailable));
          setSortApplied(data.sortApplied !== false);
          setNote(data.source === "mock" ? data.note : undefined);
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
  }, [query, sort, filter]);

  return {
    query,
    setQuery,
    sort,
    setSort,
    filter,
    setFilter,
    games,
    source,
    note,
    hotAvailable,
    sortApplied,
    loading,
    error,
  };
}

export type Discover = ReturnType<typeof useDiscover>;
