import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Dices } from "lucide-react";
import { loadProfile } from "@/lib/publicProfile";
import { shareMetadata } from "@/lib/site";
import { Poster } from "@/components/GameCard";
import FollowSection from "@/components/FollowSection";
import BackLink from "@/components/BackLink";
import UserAvatar from "@/components/UserAvatar";
import PublicProfileTabs from "@/components/PublicProfileTabs";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }): Promise<Metadata> {
  const data = await loadProfile((await params).username);
  if (!data) return { title: "Profile not found — Tabletopd" };
  const { profile, owned, playedCount, avgRating } = data;
  const stats = `${owned.length} Owned • ${playedCount} Played • ${avgRating ? avgRating.toFixed(1) : "—"} Avg Rating`;
  const bio = profile.bio.trim();
  return shareMetadata({
    title: `@${profile.username} — Tabletopd`,
    // The bio leads when there is one (trimmed to leave room for the stats), then the numbers.
    description: bio ? `${bio.length > 110 ? `${bio.slice(0, 107).trimEnd()}…` : bio} — ${stats}` : stats,
    path: `/u/${profile.username}`,
    useBrandImage: false, // app/u/[username]/opengraph-image.tsx provides the profile card
  });
}

export default async function PublicProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const data = await loadProfile((await params).username);
  if (!data) notFound();
  const { profile, topFour, owned, playedCount, avgRating, reviews, lists, followers, following } = data;

  const stats = [
    { label: "Owned", value: owned.length, cls: "text-emerald" },
    { label: "Played", value: playedCount, cls: "text-white" },
    { label: "Avg rating", value: avgRating ? avgRating.toFixed(1) : "—", cls: "text-emerald" },
    { label: "Lists", value: lists.length, cls: "text-amber" },
  ];

  return (
    <>
      <main className="mx-auto max-w-3xl px-4 pb-28 pt-8">
        <Link href="/" className="mb-8 inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-white">
          <span className="rounded-md bg-emerald p-1 text-bg">
            <Dices size={18} strokeWidth={2.5} />
          </span>
          Tabletopd
        </Link>

        <div className="flex items-center gap-4">
          <UserAvatar url={profile.avatarUrl} name={profile.username} size={80} />
          <h1 className="min-w-0 break-words text-2xl font-bold text-white">@{profile.username}</h1>
        </div>
        {profile.bio && <p className="mt-1.5 max-w-prose text-sm text-white/75">{profile.bio}</p>}
        <div className="mt-4">
          <FollowSection profileId={profile.id} followers={followers} following={following} />
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-line bg-surface p-4">
              <p className={`text-3xl font-extrabold ${s.cls}`}>{s.value}</p>
              <p className="mt-1 text-xs uppercase tracking-wider text-muted">{s.label}</p>
            </div>
          ))}
        </div>

        <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-widest text-muted">Top 4 favorites</h2>
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          {topFour.map((g, i) =>
            g ? (
              <div key={i} className="relative aspect-[3/4] overflow-hidden rounded-lg border border-line">
                <Poster game={g} clearOverlay className="h-full w-full" />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-1.5 pt-6">
                  <span className="block truncate text-[11px] font-semibold leading-tight text-white sm:text-sm">
                    {g.name}
                  </span>
                </span>
              </div>
            ) : (
              <div key={i} className="aspect-[3/4] rounded-lg border border-dashed border-line" />
            ),
          )}
        </div>

        <div className="mt-8">
          <PublicProfileTabs owned={owned} reviews={reviews} lists={lists} />
        </div>

        <footer className="mt-12 border-t border-line pt-4 text-center text-xs text-muted">
          Game data powered by{" "}
          <a
            href="https://boardgamegeek.com"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-line underline-offset-2 hover:text-emerald"
          >
            BoardGameGeek
          </a>
        </footer>
      </main>

      {/* Visitors arriving from a shared link can jump straight into the app. */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <p className="hidden text-sm text-muted sm:block">Track, rate and share your own board games.</p>
          <BackLink className="ml-auto rounded-full bg-emerald px-5 py-2 text-sm font-bold text-bg transition hover:brightness-110">
            Back to Tabletopd
          </BackLink>
        </div>
      </div>
    </>
  );
}
