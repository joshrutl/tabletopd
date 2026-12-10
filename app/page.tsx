import HomeClient from "@/components/HomeClient";
import { DEFAULT_FEED, getFeed } from "@/lib/discoverFeed";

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
  const initialFeed = await getFeed(DEFAULT_FEED);
  return <HomeClient initialFeed={initialFeed} />;
}
