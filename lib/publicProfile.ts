import { cache } from "react";
import { createAnonClient } from "./supabase/admin";
import { parseTopFour } from "./localData";
import { escapeLike } from "./follows";
import { cleanGame } from "./text";
import { safeAvatarUrl } from "./avatar";
import type { Game } from "./types";
import type { PublicList, ReviewItem } from "@/components/PublicProfileTabs";

export const USERNAME = /^[A-Za-z0-9_]{3,20}$/;

export interface GameRow {
  game_data: Game;
  owned: boolean;
  wishlist: boolean;
  rating: number | string | null;
  review_text: string | null;
  played_date: string | null;
  updated_at: string;
}

/** Everything on this page is public data, read with the anon key; RLS decides what comes back. */
async function loadProfileUncached(rawUsername: string, light: boolean) {
  const username = decodeURIComponent(rawUsername);
  if (!USERNAME.test(username)) return null;
  const sb = createAnonClient();
  if (!sb) return null;

  // Case-insensitive (the schema enforces uniqueness on lower(username)).
  const { data: profile } = await sb
    .from("profiles")
    .select("id, username, bio, top_four")
    .ilike("username", escapeLike(username))
    .maybeSingle();
  if (!profile) return null;

  // "light" (link-preview images) skips the lists and follower counts, which it doesn't show.
  const noRows = Promise.resolve({ data: [] as never[], count: 0 });
  const [games, lists, followers, following, avatar] = await Promise.all([
    sb
      .from("user_games")
      .select("game_data, owned, wishlist, rating, review_text, played_date, updated_at")
      .eq("user_id", profile.id)
      .order("updated_at", { ascending: false })
      .limit(1000),
    light
      ? noRows
      : sb
          .from("lists")
          .select("id, title, description, is_ranked")
          .eq("user_id", profile.id)
          .eq("is_public", true)
          .order("updated_at", { ascending: false }),
    light
      ? noRows
      : sb.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", profile.id),
    light
      ? noRows
      : sb.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", profile.id),
    // Separate query: pages keep working before the avatar_url column exists (it just comes back empty).
    sb.from("profiles").select("avatar_url").eq("id", profile.id).maybeSingle(),
  ]);

  const listRows = lists.data ?? [];
  const itemsByList = new Map<string, Array<{ game: Game; note: string }>>();
  if (listRows.length > 0) {
    const { data: items } = await sb
      .from("list_items")
      .select("list_id, game_data, note, position")
      .in("list_id", listRows.map((l) => l.id))
      .order("position", { ascending: true });
    for (const i of items ?? []) {
      const arr = itemsByList.get(i.list_id) ?? [];
      arr.push({ game: cleanGame(i.game_data as Game), note: i.note ?? "" });
      itemsByList.set(i.list_id, arr);
    }
  }

  const rows = ((games.data ?? []) as GameRow[]).map((r) => ({ ...r, game_data: cleanGame(r.game_data) }));
  const rated = rows.filter((r) => Number(r.rating) > 0);
  return {
    profile: {
      id: profile.id as string,
      username: profile.username as string,
      bio: (profile.bio as string | null) ?? "",
      avatarUrl: safeAvatarUrl(avatar.data?.avatar_url as string | null | undefined),
    },
    topFour: parseTopFour(profile.top_four),
    owned: rows.filter((r) => r.owned).map((r) => r.game_data),
    playedCount: rows.filter((r) => r.played_date || Number(r.rating) > 0).length,
    avgRating: rated.length ? rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length : null,
    reviews: rows
      .filter((r) => Number(r.rating) > 0 || r.review_text)
      .map(
        (r): ReviewItem => ({
          game: r.game_data,
          rating: Number(r.rating) || 0,
          review: r.review_text ?? "",
          playedOn: r.played_date ?? "",
          at: Date.parse(r.updated_at) || 0,
        }),
      ),
    lists: listRows.map(
      (l): PublicList => ({
        id: l.id,
        title: l.title,
        description: l.description ?? "",
        isRanked: Boolean(l.is_ranked),
        items: itemsByList.get(l.id) ?? [],
      }),
    ),
    followers: followers.count ?? 0,
    following: following.count ?? 0,
  };
}

/**
 * A user's public profile data (Top 4, shelf stats, reviews, lists, follower counts), read with the
 * anon key so row level security decides what comes back. Memoized per request, so a page and its
 * generateMetadata share one set of queries. Pass `light` to skip lists and follow counts.
 */
export const loadProfile = cache((rawUsername: string, light = false) => loadProfileUncached(rawUsername, light));
