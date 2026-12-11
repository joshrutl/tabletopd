"use client";

import { useCallback, useEffect, useState } from "react";
import type { Game } from "./types";

/**
 * The game details popup and the Log & Rate popup, tied to the browser's history.
 *
 * Opening one pushes a history entry and puts the game in the URL (?game=266192 or ?log=266192,
 * next to any filter params), so the phone's Back button (or the browser's) closes the popup and
 * lands on exactly the screen underneath instead of leaving the app. The closing buttons use the
 * same route: they go Back when the popup was opened here, so Back and the X always agree.
 *
 * The Game itself travels in history.state, so Back/Forward and reloads restore the popup instantly.
 * A shared link with no saved state fetches the game from /api/bgg/thing.
 *
 * This is the same thing router.push(url, { scroll: false }) does for a page that is already
 * loaded: Next's router adopts window.history.pushState calls, and there is no server round trip.
 */

type Param = "game" | "log";
interface Saved {
  game: Game;
  /** true when WE pushed this entry, so Back is the right way to close it */
  pushed: boolean;
}

const stateKey = (p: Param) => `tabletopd_${p}`;
const readParam = (p: Param) => new URLSearchParams(window.location.search).get(p);
const savedFor = (p: Param): Saved | null => (window.history.state?.[stateKey(p)] as Saved | undefined) ?? null;

function urlWith(change: (params: URLSearchParams) => void): string {
  const url = new URL(window.location.href);
  change(url.searchParams);
  return url.pathname + url.search + url.hash;
}

/** history.state must keep Next's own keys (it reloads the page on a popstate it doesn't recognise). */
const nextState = (add: Record<string, Saved>, drop: Param[] = []) => {
  const base = { ...(window.history.state ?? {}) };
  for (const p of drop) delete base[stateKey(p)];
  return { ...base, ...add };
};

export function useGameOverlays() {
  const [details, setDetails] = useState<Game | null>(null);
  const [logging, setLogging] = useState<Game | null>(null);

  // Follow the URL: on load (a shared or reloaded link) and on every Back / Forward.
  useEffect(() => {
    let live = true;
    const sync = () => {
      const targets: Array<[Param, typeof setDetails]> = [
        ["game", setDetails],
        ["log", setLogging],
      ];
      for (const [p, set] of targets) {
        const id = readParam(p);
        if (!id) {
          set(null);
          continue;
        }
        const saved = savedFor(p);
        if (saved && saved.game.id === id) {
          set((prev) => (prev?.id === id ? prev : saved.game));
          continue;
        }
        if (!/^\d{1,9}$/.test(id)) {
          window.history.replaceState(window.history.state, "", urlWith((q) => q.delete(p)));
          set(null);
          continue;
        }
        fetch(`/api/bgg/thing?id=${id}`)
          .then((r) => (r.ok ? (r.json() as Promise<Game>) : null))
          .then((game) => {
            if (!live || readParam(p) !== id) return;
            if (game) set(game);
            else window.history.replaceState(window.history.state, "", urlWith((q) => q.delete(p)));
          })
          .catch(() => {});
      }
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => {
      live = false;
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const open = useCallback((p: Param, game: Game) => {
    window.history.pushState(
      nextState({ [stateKey(p)]: { game, pushed: true } }),
      "",
      urlWith((q) => q.set(p, game.id)),
    );
    (p === "game" ? setDetails : setLogging)(game);
  }, []);

  const close = useCallback((p: Param) => {
    if (savedFor(p)?.pushed) {
      window.history.back(); // the popstate handler above closes it
      return;
    }
    // Opened from a link or reload: there is no earlier entry of ours to go back to.
    window.history.replaceState(nextState({}, [p]), "", urlWith((q) => q.delete(p)));
    (p === "game" ? setDetails : setLogging)(null);
  }, []);

  /** Details -> Log & Rate in one step: the details entry is replaced, so Back from the log returns to the page. */
  const swapToLog = useCallback((game: Game) => {
    const pushed = savedFor("game")?.pushed ?? false;
    window.history.replaceState(
      nextState({ [stateKey("log")]: { game, pushed } }, ["game"]),
      "",
      urlWith((q) => {
        q.delete("game");
        q.set("log", game.id);
      }),
    );
    setDetails(null);
    setLogging(game);
  }, []);

  return {
    details,
    logging,
    openDetails: useCallback((g: Game) => open("game", g), [open]),
    openLog: useCallback((g: Game) => open("log", g), [open]),
    closeDetails: useCallback(() => close("game"), [close]),
    closeLog: useCallback(() => close("log"), [close]),
    swapToLog,
  };
}
