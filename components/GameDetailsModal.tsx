"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Check, Clock, PenLine, Star, Users, X } from "lucide-react";
import type { Game, ShelfEntry } from "@/lib/types";
import type { GameDetails } from "@/lib/gameDetails";
import { Poster, playerLabel } from "./GameCard";

interface Props {
  game: Game;
  /** The user's shelf entry for this game, so Own / Wishlist stay in sync with the list behind */
  entry?: ShelfEntry;
  onClose: () => void;
  onToggleOwned: (g: Game) => void;
  onToggleWishlist: (g: Game) => void;
  /** Opens Log & Rate (the popup closes first) */
  onLog: (g: Game) => void;
}

// Details already fetched this session, so reopening a game is instant.
const detailsCache = new Map<string, GameDetails>();

function Chips({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-muted">{label}</h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t) => (
          <span key={t} className="rounded-full border border-line bg-bg/60 px-2.5 py-1 text-xs text-white/85">
            {t}
          </span>
        ))}
      </div>
    </section>
  );
}

const weightLabel = (w: number) => (w < 2 ? "Light" : w < 3 ? "Medium-light" : w < 4 ? "Medium-heavy" : "Heavy");

/** Quick-view popup: a bottom sheet on phones, a centred dialog on wider screens. */
export default function GameDetailsModal({ game, entry, onClose, onToggleOwned, onToggleWishlist, onLog }: Props) {
  const [details, setDetails] = useState<GameDetails | null>(() => detailsCache.get(game.id) ?? null);
  const [loading, setLoading] = useState(() => !detailsCache.has(game.id));
  const [expanded, setExpanded] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Keep the latest onClose without re-running the effect below (the parent passes a new function
  // every render, and re-running it would steal focus and re-lock scrolling mid-use).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Escape closes; background scrolling is locked while open and the trigger regains focus after.
  // The page itself isn't moved (no position:fixed trick), so closing returns to the exact same spot.
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      trigger?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    setExpanded(false);
    const cached = detailsCache.get(game.id);
    if (cached) {
      setDetails(cached);
      setLoading(false);
      return;
    }
    if (!/^\d+$/.test(game.id)) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetails(null);
    setLoading(true);
    fetch(`/api/bgg/game?id=${game.id}`, { signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<GameDetails>) : null))
      .then((d) => {
        if (d) {
          detailsCache.set(game.id, d);
          setDetails(d);
        }
        setLoading(false);
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setLoading(false);
      });
    return () => controller.abort();
  }, [game.id]);

  const types = details?.types ?? [];
  const hasLongText = (details?.description?.length ?? 0) > 320;
  const btn =
    "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-semibold transition active:scale-95";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
      // Close on click (not mousedown/touchstart): the tap that dismisses the popup must not also
      // land on the card underneath it.
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${game.name} details`}
        className="sheet-enter relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl sm:rounded-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 rounded-full bg-black/50 p-1.5 text-white/80 backdrop-blur-sm transition hover:bg-line hover:text-white"
        >
          <X size={18} />
        </button>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* Header: cover, title, key facts */}
          <header className="flex gap-4 p-5 pr-12">
            {/* The popup is the one place that uses the full-size image (everything else uses thumbnails). */}
            <Poster
              game={{ ...game, image: details?.image ?? game.image }}
              quality="full"
              sizes="128px"
              priority
              className="h-40 w-28 flex-none rounded-lg border border-line"
            />
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-tight text-white">{game.name}</h2>
              <p className="mt-0.5 text-sm text-muted">{game.yearPublished ?? "Year unknown"}</p>

              <div className="mt-3 flex flex-wrap gap-1.5 text-xs font-medium text-white/90">
                {game.maxPlayers > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-bg/70 px-2 py-1">
                    <Users size={12} />{" "}
                    {game.maxPlayers === 1 ? "1 player" : `${playerLabel(game).replace(/p$/, "")} players`}
                  </span>
                )}
                {game.playingTime > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-bg/70 px-2 py-1">
                    <Clock size={12} /> {game.playingTime} min
                  </span>
                )}
                {game.rating && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-bg/70 px-2 py-1 text-emerald">
                    <Star size={12} fill="currentColor" /> {game.rating.toFixed(1)}
                  </span>
                )}
              </div>
              {game.estimated && (
                <p className="mt-1.5 text-[11px] text-muted">Players and time are estimates for this game.</p>
              )}
            </div>
          </header>

          <div className="space-y-4 px-5 pb-5">
            {/* Own / Wishlist: same shelf state as the cards behind the popup */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onToggleOwned(game)}
                aria-pressed={Boolean(entry?.owned)}
                className={`${btn} ${
                  entry?.owned
                    ? "border-emerald bg-emerald text-bg"
                    : "border-line text-white/80 hover:border-emerald hover:text-emerald"
                }`}
              >
                <Check size={15} strokeWidth={3} /> {entry?.owned ? "Owned" : "Own"}
              </button>
              <button
                type="button"
                onClick={() => onToggleWishlist(game)}
                aria-pressed={Boolean(entry?.wishlist)}
                className={`${btn} ${
                  entry?.wishlist
                    ? "border-amber bg-amber text-bg"
                    : "border-line text-white/80 hover:border-amber hover:text-amber"
                }`}
              >
                <Bookmark size={15} fill={entry?.wishlist ? "currentColor" : "none"} />{" "}
                {entry?.wishlist ? "Wishlisted" : "Wishlist"}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLog(game);
                }}
                className={`${btn} border-line text-white/80 hover:border-emerald hover:text-emerald`}
              >
                <PenLine size={15} /> Log/Rate
              </button>
            </div>

            {loading && (
              <div className="space-y-2" aria-hidden>
                <div className="shimmer h-4 w-1/3 rounded" />
                <div className="shimmer h-4 w-full rounded" />
                <div className="shimmer h-4 w-5/6 rounded" />
              </div>
            )}

            {details && (
              <>
                <Chips label="Game type" items={types} />
                <Chips label="Categories & themes" items={details.categories} />
                <Chips label="Mechanics" items={details.mechanics} />

                {details.description && (
                  <section>
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-muted">About</h3>
                    <p
                      className={`whitespace-pre-line text-sm leading-relaxed text-white/80 ${
                        expanded ? "" : "line-clamp-6"
                      }`}
                    >
                      {details.description}
                    </p>
                    {hasLongText && (
                      <button
                        onClick={() => setExpanded((v) => !v)}
                        className="mt-1 text-xs font-semibold text-emerald hover:underline"
                      >
                        {expanded ? "Show less" : "Read more"}
                      </button>
                    )}
                  </section>
                )}

                {/* Smaller facts */}
                <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                  {details.rank && (
                    <div className="rounded-lg border border-line px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wider text-muted">BGG rank</dt>
                      <dd className="font-semibold text-white">#{details.rank.toLocaleString()}</dd>
                    </div>
                  )}
                  {details.usersRated && (
                    <div className="rounded-lg border border-line px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wider text-muted">Ratings</dt>
                      <dd className="font-semibold text-white">{details.usersRated.toLocaleString()}</dd>
                    </div>
                  )}
                  {details.weight && (
                    <div className="rounded-lg border border-line px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wider text-muted">Complexity</dt>
                      <dd className="font-semibold text-white">
                        {details.weight.toFixed(1)} <span className="font-normal text-muted">{weightLabel(details.weight)}</span>
                      </dd>
                    </div>
                  )}
                  {details.minAge && (
                    <div className="rounded-lg border border-line px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wider text-muted">Age</dt>
                      <dd className="font-semibold text-white">{details.minAge}+</dd>
                    </div>
                  )}
                </dl>

                {details.designers.length > 0 && (
                  <p className="text-xs text-muted">
                    Designed by <span className="text-white/80">{details.designers.slice(0, 3).join(", ")}</span>
                  </p>
                )}

                {details.source === "local" && !details.description && (
                  <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted">
                    Description, categories and mechanics appear here once BoardGameGeek data is connected.
                  </p>
                )}
              </>
            )}

            {!loading && !details && (
              <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted">
                More details aren&apos;t available for this game right now.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
