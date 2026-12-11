"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Game, SearchResponse } from "@/lib/types";
import { useShelf } from "@/lib/useShelf";
import { useTopFour } from "@/lib/useTopFour";
import { useDiscover } from "@/lib/useDiscover";
import { useAuth } from "@/lib/useAuth";
import { useLists } from "@/lib/useLists";
import { useMigration } from "@/lib/useMigration";
import { useGameOverlays } from "@/lib/useGameOverlays";
import NavBar from "@/components/NavBar";
import BottomNav, { type Tab } from "@/components/BottomNav";
import DiscoverView from "@/components/DiscoverView";
import ShelfView, { type ShelfSeg } from "@/components/ShelfView";
import ProfileView from "@/components/ProfileView";
import LogModal from "@/components/LogModal";
import GameDetailsModal from "@/components/GameDetailsModal";
import AuthModal from "@/components/AuthModal";
import MigrationModal from "@/components/MigrationModal";
import type { ShelfRow } from "@/components/DiscoverShelves";

/**
 * The interactive app shell. The server renders the first Discover screen and passes it in as
 * `initialFeed`, so the page arrives with cards already in the HTML instead of a blank screen.
 */
export default function HomeClient({
  initialFeed,
  initialShelves,
}: {
  initialFeed: SearchResponse;
  initialShelves: ShelfRow[];
}) {
  const [syncError, setSyncError] = useState<string | null>(null);
  const onError = useCallback((m: string) => setSyncError(m), []);

  const auth = useAuth();
  const { shelf, save, toggle, importEntries, ready: shelfReady } = useShelf(auth.userId, onError);
  const top = useTopFour(auth.userId, onError);
  const listsState = useLists(auth.userId, onError);
  const discover = useDiscover(initialFeed, shelf, Boolean(auth.userId));
  const migration = useMigration({
    userId: auth.userId,
    shelf,
    shelfReady,
    importEntries,
    topSlots: top.slots,
    topReady: top.ready,
    replaceTopFour: top.replaceAll,
    lists: listsState.lists,
    listsReady: listsState.ready,
    importLists: listsState.importLists,
    onError,
  });

  const topFourIds = useMemo(() => top.slots.flatMap((g) => (g ? [g.id] : [])), [top.slots]);

  const [tab, setTab] = useState<Tab>("discover");
  const [shelfSeg, setShelfSeg] = useState<ShelfSeg>("owned");
  const [openListId, setOpenListId] = useState<string | null>(null);

  // The page scrolls as a whole, so switching tabs used to keep the old scroll offset. Landing
  // 300px down a tab that is only 100px tall left its first row (the filter chips on Discover)
  // half hidden under the sticky header. Each tab now remembers its own position and starts
  // at the top the first time.
  const scrollByTab = useRef<Partial<Record<Tab, number>>>({});
  const tabRef = useRef<Tab>("discover");
  tabRef.current = tab;
  const showTab = useCallback((next: Tab) => {
    if (next === tabRef.current) return;
    scrollByTab.current[tabRef.current] = window.scrollY;
    tabRef.current = next;
    setTab(next);
  }, []);

  // The tab is part of the URL (?view=shelf / ?view=profile; Discover is the bare URL), and each
  // switch is a history entry, so the phone's Back button walks back through the tabs you visited
  // instead of leaving the app. Back/Forward (and a reload) restore the tab from the URL.
  useEffect(() => {
    const fromUrl = (): Tab => {
      const v = new URLSearchParams(window.location.search).get("view");
      return v === "shelf" || v === "profile" ? v : "discover";
    };
    showTab(fromUrl());
    const onPop = () => showTab(fromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [showTab]);

  const switchTab = (next: Tab) => {
    if (next === tabRef.current) return;
    const url = new URL(window.location.href);
    if (next === "discover") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.pushState(window.history.state, "", url.pathname + url.search + url.hash);
    showTab(next);
  };
  useEffect(() => {
    window.scrollTo({ top: scrollByTab.current[tab] ?? 0 });
  }, [tab]);

  /** Jump to My Shelf → Lists (optionally straight into one list), e.g. from the Profile tab. */
  const openList = (id: string | null) => {
    setShelfSeg("lists");
    setOpenListId(id);
    switchTab("shelf");
  };
  // Details and Log & Rate popups live in the browser history (Back closes them; see useGameOverlays).
  const { details, logging, openDetails, openLog, closeDetails, closeLog, swapToLog } = useGameOverlays();
  const [authOpen, setAuthOpen] = useState(false);

  const handlers = {
    onToggleOwned: (g: Game) => toggle(g, "owned"),
    onToggleWishlist: (g: Game) => toggle(g, "wishlist"),
    onLog: openLog,
    onDetails: openDetails,
  };

  return (
    <>
      <NavBar
        query={discover.query}
        onQuery={discover.setQuery}
        showSearch={tab === "discover"}
        auth={auth}
        onSignIn={() => setAuthOpen(true)}
      />

      {syncError && (
        <div
          role="alert"
          className="mx-auto mt-3 flex max-w-7xl items-start gap-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300 sm:mx-4 lg:mx-auto"
        >
          <span className="flex-1">{syncError}</span>
          <button onClick={() => setSyncError(null)} aria-label="Dismiss" className="flex-none hover:text-white">
            <X size={16} />
          </button>
        </div>
      )}

      {/* pb-24 keeps the last row of cards clear of the fixed bottom bar */}
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-5">
        {/* Kept mounted (just hidden) so search results and filters survive tab switches */}
        <div hidden={tab !== "discover"}>
          <DiscoverView d={discover} shelf={shelf} userId={auth.userId} topFourIds={topFourIds} initialShelves={initialShelves} {...handlers} />
        </div>
        {tab === "shelf" && (
          <ShelfView
            shelf={shelf}
            seg={shelfSeg}
            onSeg={setShelfSeg}
            listsState={listsState}
            signedIn={Boolean(auth.userId)}
            openListId={openListId}
            onOpenList={setOpenListId}
            username={auth.profile?.username ?? null}
            shelfReady={shelfReady && !auth.loading}
            {...handlers}
          />
        )}
        {tab === "profile" && (
          <ProfileView
            shelf={shelf}
            onOpen={openLog}
            onDetails={openDetails}
            auth={auth}
            top={top}
            onSignIn={() => setAuthOpen(true)}
            lists={listsState.lists}
            onOpenList={openList}
          />
        )}

        <footer className="mt-12 border-t border-line pt-4 text-center text-xs text-muted">
          Game data powered by{" "}
          <a
            href="https://boardgamegeek.com"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-line underline-offset-2 transition hover:text-emerald hover:decoration-emerald"
          >
            BoardGameGeek
          </a>
        </footer>
      </main>

      <BottomNav tab={tab} onTab={switchTab} shelfCount={Object.keys(shelf).length} />

      {details && (
        <GameDetailsModal
          game={details}
          entry={shelf[details.id]}
          onClose={closeDetails}
          onToggleOwned={handlers.onToggleOwned}
          onToggleWishlist={handlers.onToggleWishlist}
          onLog={swapToLog}
        />
      )}

      {logging && (
        <LogModal
          game={logging}
          entry={shelf[logging.id]}
          onSave={save}
          onClose={closeLog}
          lists={listsState.lists}
          onAddToList={listsState.addToList}
        />
      )}

      {authOpen && !auth.userId && <AuthModal auth={auth} onClose={() => setAuthOpen(false)} />}

      {migration.offer && (
        <MigrationModal
          offer={migration.offer}
          busy={migration.busy}
          onAccept={migration.accept}
          onDismiss={migration.dismiss}
        />
      )}
    </>
  );
}
