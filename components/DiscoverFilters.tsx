"use client";

import { useEffect, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { Discover } from "@/lib/useDiscover";
import {
  PLAYER_CHOICES,
  SORT_CHOICES,
  TAGS,
  TIME_BANDS,
  WEIGHT_BANDS,
  activeFilterCount,
  playerLabel,
} from "@/lib/discoverQuery";
import Chip from "./Chip";

const label = "text-xs font-semibold uppercase tracking-widest text-muted";

function SortSelect({ d, className = "" }: { d: Discover; className?: string }) {
  return (
    <label className={`inline-flex items-center gap-2 text-sm text-muted ${className}`}>
      <span className="sr-only md:not-sr-only">Sort</span>
      <select
        value={d.dq.sort}
        onChange={(e) => d.update({ sort: e.target.value as Discover["dq"]["sort"] })}
        aria-label="Sort order"
        className="min-w-0 rounded-full border border-line bg-surface py-1.5 pl-3 pr-7 text-sm text-white focus:border-emerald focus:outline-none"
      >
        {SORT_CHOICES.filter((s) => s.id !== "hot" || d.hotAvailable).map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function PlayerPills({ d }: { d: Discover }) {
  const { players } = d.dq;
  return (
    <>
      <Chip small active={players === null} onClick={() => d.update({ players: null })}>
        Any
      </Chip>
      {PLAYER_CHOICES.map((n) => (
        <Chip key={n} small active={players === n} onClick={() => d.update({ players: players === n ? null : n })}>
          {playerLabel(n)}
        </Chip>
      ))}
    </>
  );
}

function HideKnownToggle({ d }: { d: Discover }) {
  if (!d.signedIn) return null;
  const on = d.dq.hideKnown;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => d.update({ hideKnown: !on })}
      className="inline-flex items-center gap-2.5 text-sm text-muted transition hover:text-white"
    >
      <span className={`relative h-5 w-9 flex-none rounded-full transition ${on ? "bg-emerald" : "bg-line"}`}>
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
      Hide games I already own or played
    </button>
  );
}

/** Every filter control, grouped; used by the desktop bar and by the mobile drawer. */
function Sections({ d }: { d: Discover }) {
  const { weight, time, tags } = d.dq;
  return (
    <div className="space-y-4">
      <div>
        <h3 className={`mb-2 ${label}`}>Players</h3>
        <div className="flex flex-wrap gap-2">
          <PlayerPills d={d} />
        </div>
      </div>
      <div>
        <h3 className={`mb-2 ${label}`}>Complexity</h3>
        <div className="flex flex-wrap gap-2">
          {WEIGHT_BANDS.map((b) => (
            <Chip key={b.id} small active={weight === b.id} onClick={() => d.update({ weight: weight === b.id ? null : b.id })}>
              {b.label}
            </Chip>
          ))}
        </div>
      </div>
      <div>
        <h3 className={`mb-2 ${label}`}>Playtime</h3>
        <div className="flex flex-wrap gap-2">
          {TIME_BANDS.map((b) => (
            <Chip key={b.id} small active={time === b.id} onClick={() => d.update({ time: time === b.id ? null : b.id })}>
              {b.label}
            </Chip>
          ))}
        </div>
      </div>
      <div>
        <h3 className={`mb-2 ${label}`}>Mechanics &amp; categories</h3>
        <div className="flex flex-wrap gap-2">
          {TAGS.map((t) => (
            <Chip key={t.id} small active={tags.includes(t.id)} onClick={() => d.toggleTag(t.id)}>
              {t.label}
            </Chip>
          ))}
        </div>
      </div>
    </div>
  );
}

function Drawer({ d, onClose }: { d: Discover; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Filters"
        className="sheet-enter max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 pb-8 shadow-2xl sm:rounded-2xl sm:pb-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Filters</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-line hover:text-white">
            <X size={18} />
          </button>
        </div>
        <div className="mb-4 flex items-center justify-between gap-3">
          <span className={label}>Sort</span>
          <SortSelect d={d} />
        </div>
        <Sections d={d} />
        {d.signedIn && (
          <div className="mt-5">
            <HideKnownToggle d={d} />
          </div>
        )}
        <div className="mt-6 flex justify-between gap-2">
          <button onClick={d.reset} className="rounded-md px-4 py-2 text-sm text-muted hover:text-white">
            Reset
          </button>
          <button
            onClick={onClose}
            className="rounded-md bg-emerald px-6 py-2 text-sm font-semibold text-bg transition hover:brightness-110"
          >
            Show results
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The Discover filter bar. Wide screens get the full set of controls inline; phones get a
 * compact row (Filters button, sort, quick player and time pills) and the rest in a drawer.
 */
export default function DiscoverFilters({ d, compact = false }: { d: Discover; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(d.dq);

  return (
    <div className="mb-5">
      {/* Wide screens */}
      <div className={`rounded-xl border border-line bg-surface/50 p-4 ${compact ? "hidden" : "hidden md:block"}`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <SortSelect d={d} />
          <div className="flex items-center gap-4">
            <HideKnownToggle d={d} />
            {count > 0 && (
              <button onClick={d.reset} className="text-sm text-muted underline-offset-2 transition hover:text-white hover:underline">
                Reset ({count})
              </button>
            )}
          </div>
        </div>
        <Sections d={d} />
      </div>

      {/* Phones */}
      <div className={compact ? "" : "md:hidden"}>
        <div className="mb-3 flex items-center gap-2">
          <button
            onClick={() => setOpen(true)}
            className="inline-flex flex-none items-center gap-1.5 rounded-full border border-amber/60 px-3.5 py-1.5 text-sm font-medium text-amber transition hover:bg-amber/10"
          >
            <SlidersHorizontal size={14} /> Filters
            {count > 0 && <span className="rounded-full bg-amber px-1.5 text-xs font-bold text-bg">{count}</span>}
          </button>
          <SortSelect d={d} className="min-w-0 flex-1 justify-end" />
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <PlayerPills d={d} />
          <span className="mx-1 w-px flex-none bg-line" aria-hidden />
          {TIME_BANDS.map((b) => (
            <Chip key={b.id} small active={d.dq.time === b.id} onClick={() => d.update({ time: d.dq.time === b.id ? null : b.id })}>
              {b.label}
            </Chip>
          ))}
        </div>
      </div>

      {open && <Drawer d={d} onClose={() => setOpen(false)} />}
    </div>
  );
}
