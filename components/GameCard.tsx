"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Check, Clock, PenLine, Star, Users } from "lucide-react";
import type { Game, ShelfEntry } from "@/lib/types";
import { useGameImage } from "@/lib/useGameImage";
import { forgetCachedImage } from "@/lib/imageCache";

export interface CardHandlers {
  onToggleOwned: (g: Game) => void;
  onToggleWishlist: (g: Game) => void;
  onLog: (g: Game) => void;
  /** Open the quick-view details popup (opened by the cover and the title) */
  onDetails: (g: Game) => void;
}

interface Props extends CardHandlers {
  game: Game;
  entry?: ShelfEntry;
  /** Eager-load this card's cover (first row on screen) */
  priority?: boolean;
}

export function playerLabel(g: Game): string {
  if (!g.maxPlayers) return "";
  return g.minPlayers === g.maxPlayers ? `${g.minPlayers}p` : `${g.minPlayers}–${g.maxPlayers}p`;
}

/**
 * A game's cover, with its fallbacks:
 *  1. the cover image: a plain <img> (no image optimizer, so no per-image quota) showing BGG's
 *     <image> cover (sharp at card size), or its <thumbnail> when there is no <image>
 *  2. the styled title card, if the image can't load
 * The image is layered above a shimmer and the title card, so it shows as soon as it paints,
 * including in server-rendered HTML before any JavaScript runs.
 */
export function Poster({
  game,
  className = "",
  clearOverlay = false,
  priority = false,
}: {
  game: Game;
  className?: string;
  /** Leave room for card overlay buttons above the placeholder title. */
  clearOverlay?: boolean;
  /** Load eagerly at high priority (first row of cards on screen). Everything else lazy-loads. */
  priority?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { src, resolving } = useGameImage(game, ref);

  // Track state per URL, so a new URL starts clean without a reset effect.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const loaded = src !== null && loadedSrc === src;
  const showImage = src !== null && brokenSrc !== src;

  // Lazy images don't download until they are near the screen, so "still not loaded" only means
  // something once the card is near it. (Cards in a sideways-scrolling shelf, or far down a long
  // grid, used to hit the timeout below before they ever had a chance to load.)
  const [near, setNear] = useState(priority);
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return setNear(true);
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  // An image that neither loads nor errors would leave a grey shimmer forever: give up after 8s
  // of trying (counted from when it came near the screen) and show the styled title card instead.
  useEffect(() => {
    if (!showImage || loaded || !near) return;
    const t = setTimeout(() => setBrokenSrc(src), 8000);
    return () => clearTimeout(t);
  }, [showImage, loaded, src, near]);

  // Server-rendered images may finish loading before React attaches onLoad; catch that here.
  const claimIfComplete = useCallback(
    (el: HTMLImageElement | null) => {
      if (el && el.complete && el.naturalWidth > 0) setLoadedSrc(src);
    },
    [src],
  );

  const failed = () => {
    setBrokenSrc(src);
    forgetCachedImage(game.id); // don't keep serving a dead URL from the shared cover store
  };
  const h = game.hue ?? (Number(game.id) % 360 || 200);

  return (
    <div
      ref={ref}
      className={`relative overflow-hidden ${className}`}
      style={{
        background: `linear-gradient(145deg, hsl(${h} 45% 28%), hsl(${(h + 40) % 360} 50% 12%))`,
      }}
    >
      {/* Styled title card: the fallback when there is no cover */}
      <span
        className={`absolute inset-x-0 top-0 p-2 text-lg font-bold leading-tight text-white/90 drop-shadow transition-opacity duration-500 ${
          clearOverlay ? "pt-12" : ""
        } ${showImage && loaded ? "opacity-0" : "opacity-100"}`}
      >
        {game.name}
      </span>

      {/* Shimmer while the cover is being looked up or downloaded (under the image, so the image covers it as it paints) */}
      {(resolving || (showImage && !loaded)) && <div className="shimmer absolute inset-0" aria-hidden />}

      {showImage && (
        // A plain <img> on purpose: covers are small BGG thumbnails, so the Next image optimizer
        // (and its monthly source-image quota) isn't needed. onError falls back to the title card.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={claimIfComplete}
          src={src}
          alt={game.name}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onLoad={() => setLoadedSrc(src)}
          onError={failed}
        />
      )}
    </div>
  );
}

export default function GameCard({
  game,
  entry,
  onToggleOwned,
  onToggleWishlist,
  onLog,
  onDetails,
  priority = false,
}: Props) {
  const btn =
    "inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold transition active:scale-95";

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface transition duration-200 hover:-translate-y-0.5 hover:border-emerald/50 hover:shadow-xl hover:shadow-black/40">
      <div className="relative aspect-[3/4] w-full overflow-hidden">
        {/* The cover opens the details popup. The Wishlist button below is a sibling, not a child,
            so pressing it never reaches this button. */}
        <button
          type="button"
          onClick={() => onDetails(game)}
          aria-label={`View details: ${game.name}`}
          className="absolute inset-0 block h-full w-full cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald"
        >
          <Poster
            game={game}
            clearOverlay
            priority={priority}
            className="h-full w-full transition duration-300 group-hover:scale-105"
          />
        </button>

        {/* Wishlist: always-visible round button on the poster */}
        <button
          type="button"
          onClick={() => onToggleWishlist(game)}
          aria-pressed={Boolean(entry?.wishlist)}
          aria-label={`${entry?.wishlist ? "Remove from wishlist" : "Add to wishlist"}: ${game.name}`}
          title="Wishlist"
          className={`absolute left-2 top-2 z-10 rounded-full border p-1.5 backdrop-blur-sm transition active:scale-90 ${
            entry?.wishlist
              ? "border-amber bg-amber text-bg"
              : "border-white/25 bg-black/60 text-white hover:border-amber hover:text-amber"
          }`}
        >
          <Bookmark size={14} fill={entry?.wishlist ? "currentColor" : "none"} />
        </button>

        {entry && entry.rating > 0 && (
          <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-xs font-semibold text-emerald">
            <Star size={11} fill="currentColor" /> {entry.rating.toFixed(1)}
          </span>
        )}

        {(game.maxPlayers > 0 || game.playingTime > 0) && (
          <div
            title={game.estimated ? "Estimated from category — live data replaces this with a BGG token" : undefined}
            className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-1 text-[11px] font-medium text-white/90 backdrop-blur-sm"
          >
            {game.maxPlayers > 0 && (
              <>
                <Users size={11} /> {playerLabel(game)}
              </>
            )}
            {game.maxPlayers > 0 && game.playingTime > 0 && <span className="text-white/40">•</span>}
            {game.playingTime > 0 && (
              <>
                <Clock size={11} /> {game.playingTime}m
              </>
            )}
          </div>
        )}
      </div>

      <div className="px-3 pt-2.5">
        <h3 className="text-sm font-semibold text-white">
          <button
            type="button"
            onClick={() => onDetails(game)}
            title={game.name}
            className="block w-full cursor-pointer truncate text-left transition hover:text-emerald hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald"
          >
            {game.name}
          </button>
        </h3>
        <p className="mt-0.5 flex items-center justify-between text-xs text-muted">
          <span>{game.yearPublished ?? "—"}</span>
          {game.rating && (
            <span className="inline-flex items-center gap-1 text-emerald">
              <Star size={11} fill="currentColor" /> {game.rating.toFixed(1)}
            </span>
          )}
        </p>
      </div>

      {/* Always-visible one-tap actions (no hover needed). */}
      <div className="mt-auto flex gap-1.5 p-2.5 pt-2">
        <button
          type="button"
          onClick={() => onToggleOwned(game)}
          aria-pressed={Boolean(entry?.owned)}
          aria-label={`${entry?.owned ? "Remove from owned" : "Mark owned"}: ${game.name}`}
          className={`${btn} flex-1 ${
            entry?.owned
              ? "border-emerald bg-emerald text-bg"
              : "border-line text-white/80 hover:border-emerald hover:text-emerald"
          }`}
        >
          <Check size={13} strokeWidth={3} /> Own
        </button>
        <button
          type="button"
          onClick={() => onLog(game)}
          aria-label={`Log or rate: ${game.name}`}
          className={`${btn} flex-1 border-line text-white/80 hover:border-emerald hover:text-emerald`}
        >
          <PenLine size={13} /> Log/Rate
        </button>
      </div>
    </article>
  );
}
