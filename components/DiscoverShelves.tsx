"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Game, Shelf } from "@/lib/types";
import { lovedGames, isKnownGame } from "@/lib/useDiscover";
import { rememberCovers } from "@/lib/imageCache";
import { createClient } from "@/lib/supabase/client";
import { fetchFollowing } from "@/lib/follows";
import { cleanGame } from "@/lib/text";
import { editionKey, familyKey } from "@/lib/gameFamily";
import GameCard, { type CardHandlers } from "./GameCard";

export interface ShelfRow {
  id: string;
  title: string;
  subtitle: string;
  games: Game[];
}

interface CuratedResponse {
  shelves: ShelfRow[];
  indexed: number;
}

/** Curated rows come from the server (same for everyone). Already in the page HTML when the server had them. */
function useCurated(initial: ShelfRow[]): { rows: ShelfRow[]; loaded: boolean } {
  const [rows, setRows] = useState<ShelfRow[]>(initial);
  const [loaded, setLoaded] = useState(initial.length > 0);
  useEffect(() => {
    if (initial.length > 0) return;
    let live = true;
    fetch("/api/discover/shelves")
      .then((r) => (r.ok ? (r.json() as Promise<CuratedResponse>) : null))
      .then((data) => {
        if (!live) return;
        if (data) {
          data.shelves.forEach((s) => rememberCovers(s.games));
          setRows(data.shelves);
        }
        setLoaded(true);
      })
      .catch(() => live && setLoaded(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    initial.forEach((s) => rememberCovers(s.games));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { rows, loaded };
}

/**
 * "Picked for you": your whole shelf boiled down to mechanics, categories and complexity. Loved games
 * (4★+, Top 4, wishlist) count most; the rest of the shelf (other owned or played games, middling
 * ratings) counts for less. Games you rated under 3 are left out.
 */
function usePickedForYou(shelf: Shelf, topFourIds: string[]): ShelfRow | null {
  const input = useMemo(() => {
    const entries = Object.values(shelf).filter((e) => /^\d+$/.test(e.game.id));
    return {
      loved: entries.filter((e) => e.rating >= 4).map((e) => ({ id: e.game.id, rating: e.rating })),
      top4: topFourIds.filter((id) => /^\d+$/.test(id)),
      wishlist: entries.filter((e) => e.wishlist && !isKnownGame(e)).map((e) => e.game.id),
      other: entries.flatMap((e) => {
        if (e.rating >= 4) return []; // already counted as loved
        if (e.rating >= 3) return [{ id: e.game.id, weight: 0.4 }];
        if (e.rating > 0) return []; // disliked
        return e.owned || isKnownGame(e) ? [{ id: e.game.id, weight: 0.5 }] : [];
      }),
      exclude: entries.filter(isKnownGame).map((e) => e.game.id),
    };
  }, [shelf, topFourIds]);
  // Refetch only when the taste (not every little shelf edit) changes.
  const signature = [
    input.loved.map((l) => l.id + l.rating).sort(),
    input.top4,
    [...input.wishlist].sort(),
    input.other.map((o) => o.id + o.weight).sort(),
  ].join("|");
  const [row, setRow] = useState<ShelfRow | null>(null);

  useEffect(() => {
    if (input.loved.length + input.top4.length + input.wishlist.length + input.other.length < 2) {
      setRow(null);
      return;
    }
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetch("/api/discover/picked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      })
        .then((r) => (r.ok ? (r.json() as Promise<{ subtitle: string; games: Game[] }>) : null))
        .then((data) => {
          if (!data || data.games.length === 0) return setRow(null);
          rememberCovers(data.games);
          setRow({ id: "picked", title: "Picked For You", subtitle: data.subtitle, games: data.games });
        })
        .catch(() => {});
    }, 600); // let a burst of shelf edits settle
    return () => {
      clearTimeout(t);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return row;
}

const CYCLE_KEY = "tabletopd_loved_cycle";
let cycleStep: number | null = null;
/** 0, 1, 2, ... one step per visit (page load), remembered on this device, so each visit starts from a different loved game. */
function nextCycleStep(): number {
  if (cycleStep !== null) return cycleStep;
  let n = 0;
  try {
    n = Number(localStorage.getItem(CYCLE_KEY)) || 0;
    localStorage.setItem(CYCLE_KEY, String(n + 1));
  } catch {
    n = Math.floor(Math.random() * 1000);
  }
  cycleStep = n;
  return n;
}

/**
 * "Because you loved <one of your loved games>": the same mechanics and categories, similar weight.
 * Rotates through your best-loved games (4★+, highest first, up to 8): a different one each visit,
 * and the next one if a game has too few similar games to make a row.
 */
function useBecauseYouLoved(shelf: Shelf): ShelfRow | null {
  const loved = useMemo(() => lovedGames(shelf, 8).map((e) => e.game.id), [shelf]);
  const lovedKey = loved.join(",");
  const [row, setRow] = useState<ShelfRow | null>(null);

  useEffect(() => {
    if (loved.length === 0) {
      setRow(null);
      return;
    }
    let live = true;
    const known = Object.values(shelf).filter(isKnownGame).map((e) => e.game.id).slice(0, 300);
    const start = nextCycleStep() % loved.length;
    (async () => {
      for (let i = 0; i < loved.length; i++) {
        const id = loved[(start + i) % loved.length];
        try {
          const r = await fetch(`/api/discover/similar?id=${id}&exclude=${known.join(",")}`);
          const data = r.ok ? ((await r.json()) as { title: string; games: Game[] }) : null;
          if (!live) return;
          if (data && data.games.length > 0) {
            rememberCovers(data.games);
            setRow({ id: "loved", title: `Because You Loved ${data.title}`, subtitle: "Shares its mechanics and feel", games: data.games });
            return;
          }
        } catch {
          if (!live) return;
        }
      }
      if (live) setRow(null);
    })();
    return () => {
      live = false;
    };
    // Only the list of loved games decides the row; other shelf edits shouldn't refetch it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lovedKey]);

  return loved.length > 0 ? row : null;
}

/** Games rated 4+ by the people you follow, most-loved first (needs an account and some follows). */
function usePopularWithFriends(userId: string | null, shelf: Shelf): ShelfRow | null {
  const [rows, setRows] = useState<Array<{ game: Game; friends: number; avg: number }>>([]);
  const [followCount, setFollowCount] = useState(0);

  useEffect(() => {
    if (!userId) {
      setRows([]);
      return;
    }
    let live = true;
    (async () => {
      const sb = createClient();
      if (!sb) return;
      const following = await fetchFollowing(userId);
      if (!live) return;
      setFollowCount(following.length);
      if (following.length === 0) return setRows([]);
      const { data } = await sb
        .from("user_games")
        .select("user_id, game_data, rating")
        .in("user_id", following.map((p) => p.id))
        .gte("rating", 4)
        .order("updated_at", { ascending: false })
        .limit(400);
      if (!live) return;
      const byGame = new Map<string, { game: Game; users: Set<string>; sum: number }>();
      for (const r of data ?? []) {
        const game = cleanGame(r.game_data as Game);
        if (!game?.id) continue;
        const e = byGame.get(game.id) ?? { game, users: new Set<string>(), sum: 0 };
        if (!e.users.has(r.user_id as string)) {
          e.users.add(r.user_id as string);
          e.sum += Number(r.rating) || 0;
        }
        byGame.set(game.id, e);
      }
      setRows(
        [...byGame.values()]
          .map((e) => ({ game: e.game, friends: e.users.size, avg: e.sum / e.users.size }))
          .sort((a, b) => b.friends - a.friends || b.avg - a.avg),
      );
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [userId]);

  return useMemo(() => {
    const games = rows.filter((r) => !isKnownGame(shelf[r.game.id])).slice(0, 14);
    if (games.length < 3) return null;
    rememberCovers(games.map((r) => r.game));
    return {
      id: "friends",
      title: "Popular With Friends",
      subtitle: `Rated 4★+ by the ${followCount === 1 ? "person" : "people"} you follow`,
      games: games.map((r) => r.game),
    };
  }, [rows, shelf, followCount]);
}

function Row({ row, shelf, handlers }: { row: ShelfRow; shelf: Shelf; handlers: CardHandlers }) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const page = (dir: 1 | -1) => scroller?.scrollBy({ left: dir * scroller.clientWidth * 0.85, behavior: "smooth" });

  return (
    <section className="mb-8" aria-label={row.title}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold text-white">{row.title}</h2>
          <p className="truncate text-xs text-muted">{row.subtitle}</p>
        </div>
        <div className="hidden flex-none gap-1 sm:flex">
          <button onClick={() => page(-1)} aria-label="Scroll left" className="rounded-full border border-line p-1.5 text-muted transition hover:border-muted hover:text-white">
            <ChevronLeft size={16} />
          </button>
          <button onClick={() => page(1)} aria-label="Scroll right" className="rounded-full border border-line p-1.5 text-muted transition hover:border-muted hover:text-white">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div
        ref={setScroller}
        className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {row.games.map((g) => (
          <div key={g.id} className="w-36 flex-none snap-start sm:w-40">
            <GameCard game={g} entry={shelf[g.id]} {...handlers} />
          </div>
        ))}
      </div>
    </section>
  );
}

const ROW_SIZE = 14;
const MIN_ROW = 4;

function RowSkeleton() {
  return (
    <div className="mb-8" aria-hidden>
      <div className="mb-3 h-5 w-48 animate-pulse rounded bg-surface" />
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="aspect-[3/4] w-36 flex-none animate-pulse rounded-xl bg-surface sm:w-40" />
        ))}
      </div>
    </div>
  );
}

/** The "Featured" tab: personal and curated rows, then a way into the full grid. */
export default function DiscoverShelves({
  shelf,
  userId,
  topFourIds,
  initial,
  onBrowseAll,
  ...handlers
}: CardHandlers & {
  shelf: Shelf;
  userId: string | null;
  topFourIds: string[];
  initial: ShelfRow[];
  onBrowseAll: () => void;
}) {
  const curated = useCurated(initial);
  const picked = usePickedForYou(shelf, topFourIds);
  const loved = useBecauseYouLoved(shelf);
  const friends = usePopularWithFriends(userId, shelf);

  // Personal rows first, then the trending row, then the moods. Games you already own, rated or
  // played are left out (except in Trending, which shows what is hot whether or not you have it).
  // A game only appears in the first row that has it, and so does its whole family: one card for
  // Ticket to Ride, not its anniversary, big-box and map editions.
  const rows = useMemo(() => {
    const seen = new Set<string>(); // ids and family keys
    // Editions of a game you already know are the same game to you.
    const knownEditions = new Set(
      Object.values(shelf)
        .filter(isKnownGame)
        .map((e) => editionKey(e.game.name)),
    );
    const out: ShelfRow[] = [];
    for (const row of [picked, loved, friends, ...curated.rows]) {
      if (!row) continue;
      const trending = row.id === "trending";
      const inRow = new Set<string>();
      const games = row.games
        .filter((g) => {
          const fam = familyKey(g.name);
          if (seen.has(g.id) || seen.has(fam) || inRow.has(fam)) return false;
          if (!trending && (isKnownGame(shelf[g.id]) || knownEditions.has(editionKey(g.name)))) return false;
          inRow.add(fam);
          return true;
        })
        .slice(0, ROW_SIZE);
      if (games.length < MIN_ROW) continue; // too thin to be a row; its games stay available to later rows
      games.forEach((g) => {
        seen.add(g.id);
        seen.add(familyKey(g.name));
      });
      out.push({ ...row, games });
    }
    return out;
  }, [picked, loved, friends, curated.rows, shelf]);
  return (
    <div>
      {rows.length === 0 && !curated.loaded && (
        <>
          <RowSkeleton />
          <RowSkeleton />
        </>
      )}
      {rows.length === 0 && curated.loaded && (
        <p className="py-12 text-center text-sm text-muted">Nothing featured yet. Browse the full catalogue instead.</p>
      )}
      {rows.map((r) => (
        <Row key={r.id} row={r} shelf={shelf} handlers={handlers} />
      ))}
      <div className="flex justify-center pb-2 pt-1">
        <button
          onClick={onBrowseAll}
          className="rounded-full border border-line px-5 py-2 text-sm font-medium text-muted transition hover:border-emerald hover:text-emerald"
        >
          Browse All Games →
        </button>
      </div>
    </div>
  );
}
