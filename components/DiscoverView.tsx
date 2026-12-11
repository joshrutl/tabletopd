"use client";

import type { Shelf } from "@/lib/types";
import type { Discover } from "@/lib/useDiscover";
import { describeQuery, isFiltered, needsIndex, SORT_CHOICES } from "@/lib/discoverQuery";
import type { CardHandlers } from "./GameCard";
import GameGrid from "./GameGrid";
import GameGridSkeleton from "./GameGridSkeleton";
import DiscoverFilters from "./DiscoverFilters";
import DiscoverShelves, { type ShelfRow } from "./DiscoverShelves";

interface Props extends CardHandlers {
  d: Discover;
  shelf: Shelf;
  userId: string | null;
  /** The user's Top 4 favourites (BGG ids), which weigh most in "Picked For You". */
  topFourIds: string[];
  /** Shelves the server already built, so Featured arrives with cards in the HTML. */
  initialShelves: ShelfRow[];
}

/** The index is still filling up: tell people why a filtered view can look short. */
const THIN_INDEX = 3000;

function Tabs({ d }: { d: Discover }) {
  const tab = (id: "featured" | "all", label: string) => (
    <button
      role="tab"
      aria-selected={d.dq.view === id}
      onClick={() => d.setView(id)}
      className={`flex-1 rounded-full px-5 py-1.5 text-sm font-semibold transition sm:flex-none ${
        d.dq.view === id ? "bg-emerald text-bg" : "text-muted hover:text-white"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div role="tablist" aria-label="Discover view" className="mb-5 flex w-full gap-1 rounded-full border border-line bg-surface p-1 sm:inline-flex sm:w-auto">
      {tab("featured", "Featured")}
      {tab("all", "All Games")}
    </div>
  );
}

export default function DiscoverView({ d, shelf, userId, topFourIds, initialShelves, ...handlers }: Props) {
  const { dq } = d;
  const featured = dq.view === "featured";
  const filtered = isFiltered(dq);
  const searchedOnly = !needsIndex(dq);
  const sortLabel = SORT_CHOICES.find((s) => s.id === dq.sort)?.label ?? "";

  const heading = [dq.q.trim() ? `Results for “${dq.q.trim()}”` : filtered ? sortLabel : "Popular & Approachable", describeQuery(dq)]
    .filter(Boolean)
    .join(" · ");

  return (
    <section>
      <Tabs d={d} />

      {/* Featured: the curated shelves only. Touching any control moves you to All Games. */}
      <DiscoverFilters d={d} compact={featured} />

      {featured ? (
        <DiscoverShelves
          shelf={shelf}
          userId={userId}
          topFourIds={topFourIds}
          initial={initialShelves}
          onBrowseAll={() => d.setView("all")}
          {...handlers}
        />
      ) : (
        <>
          <h1 className="mb-4 text-sm font-semibold uppercase tracking-widest text-muted">{heading}</h1>

          {d.note && (
            <p className="mb-5 rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-amber">
              {d.note} Add a <code className="font-mono">BGG_API_TOKEN</code> to{" "}
              <code className="font-mono">.env.local</code> for live data.
            </p>
          )}
          {d.error && (
            <p className="mb-5 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {d.error}
            </p>
          )}
          {!searchedOnly && d.indexed !== null && d.indexed < THIN_INDEX && !d.loading && (
            <p className="mb-5 rounded-md border border-line bg-surface/60 px-3 py-2 text-sm text-muted">
              These filters search {d.indexed.toLocaleString()} games so far. The list grows as games are browsed and
              as the library is loaded, so some matches may be missing.
            </p>
          )}
          {!d.loading && d.games.length === 0 && !d.error && (
            <p className="py-20 text-center text-muted">
              No games match. Try fewer filters{dq.q.trim() ? " or another search" : ""}.
            </p>
          )}

          {/* Nothing on screen yet: card-shaped skeletons. Otherwise keep the current cards (dimmed)
              while the next set loads, so the page never flashes empty. */}
          {d.loading && d.games.length === 0 ? (
            <GameGridSkeleton count={12} />
          ) : (
            <div
              aria-busy={d.loading}
              className={`transition-opacity duration-200 ${d.loading ? "pointer-events-none opacity-50" : "opacity-100"}`}
            >
              <GameGrid games={d.games} shelf={shelf} prioritizeFirst={6} {...handlers} />
            </div>
          )}

          {d.hasMore && (
            <div className="mt-8 flex justify-center">
              <button
                onClick={d.loadMore}
                disabled={d.loading}
                className="rounded-full border border-line px-6 py-2 text-sm font-medium text-muted transition hover:border-muted hover:text-white disabled:opacity-50"
              >
                {d.loading ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
