import HomeClient from "@/components/HomeClient";
import { DEFAULT_FEED, getFeed } from "@/lib/discoverFeed";
import { curatedShelves } from "@/lib/discoverIndex";

/**
 * Server-rendered home page. The default Discover feed is built here, so the HTML arrives with
 * game cards in it instead of an empty shell that fills in after JavaScript loads. The page is
 * regenerated at most every 15 minutes (incremental static regeneration), and the BGG-backed
 * part of the feed is cached for an hour on top of that, so visitors don't wait on BGG.
 *
 * Per-user data (your shelf, lists, Top 4) is loaded in the browser after sign-in.
 */
export const revalidate = 900;

export default async function Page() {
  // Featured is the default tab, so its curated shelves are built here too (empty if the index is
  // unreachable; the browser then fetches them). The grid feed is for the All Games tab.
  const [initialFeed, curated] = await Promise.all([
    getFeed(DEFAULT_FEED),
    curatedShelves().catch(() => ({ shelves: [], indexed: 0 })),
  ]);
  return <HomeClient initialFeed={initialFeed} initialShelves={curated.shelves} />;
}
