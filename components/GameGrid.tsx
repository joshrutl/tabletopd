"use client";

import type { Game, Shelf } from "@/lib/types";
import GameCard, { type CardHandlers } from "./GameCard";

interface Props extends CardHandlers {
  games: Game[];
  shelf: Shelf;
  /** How many of the first cards to load eagerly (the first row on screen). The rest lazy-load. */
  prioritizeFirst?: number;
}

export default function GameGrid({ games, shelf, prioritizeFirst = 0, ...handlers }: Props) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {games.map((g, i) => (
        <GameCard key={g.id} game={g} entry={shelf[g.id]} priority={i < prioritizeFirst} {...handlers} />
      ))}
    </div>
  );
}
