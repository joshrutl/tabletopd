import { ImageResponse } from "next/og";
import OpenGraphImage from "../../opengraph-image";
import { loadProfile } from "@/lib/publicProfile";
import { loadAvatar, loadCovers } from "@/lib/ogCovers";
import { fauxBold, OG_SIZE } from "@/lib/og";
import { getSiteUrl } from "@/lib/site";
import type { Game } from "@/lib/types";

/**
 * Link-preview card for /u/[username]: the person's handle, bio and shelf stats on the left and
 * their Top 4 favorites (with box art) on the right, in Tabletopd's dark theme.
 *
 * Layout notes: everything sits inside a 96px side margin, so messaging apps that trim the edges
 * don't clip it. Colors are flat (no big gradients or blurs) to keep the PNG small; some apps drop
 * preview images over ~300 KB. Cover downloads are done up front with timeouts (lib/ogCovers.ts),
 * so a slow or missing cover turns into a placeholder card instead of a failed image.
 */
export const alt = "Tabletopd profile";
export const size = OG_SIZE;
export const contentType = "image/png";
export const revalidate = 3600; // regenerate at most hourly

const EMERALD = "#00E054";
const AMBER = "#FF8000";
const MUTED = "#A9B8C8";
const LINE = "#2C3440";
const CARD_W = 180;
const CARD_H = 240;

interface Pick {
  game: Game;
  rating: number;
}

/** Top 4 first; if there are gaps, fill from highest-rated games, then owned games; then placeholders. */
function pickFour(data: NonNullable<Awaited<ReturnType<typeof loadProfile>>>): Array<Pick | null> {
  const ratingById = new Map<string, number>();
  for (const r of data.reviews) if (r.rating > 0) ratingById.set(r.game.id, r.rating);

  const picked: Pick[] = [];
  const seen = new Set<string>();
  const add = (game: Game) => {
    if (picked.length >= 4 || seen.has(game.id)) return;
    seen.add(game.id);
    picked.push({ game, rating: ratingById.get(game.id) ?? 0 });
  };

  for (const g of data.topFour) if (g) add(g);
  [...data.reviews]
    .filter((r) => r.rating > 0)
    .sort((a, b) => b.rating - a.rating)
    .forEach((r) => add(r.game));
  data.owned.forEach(add);

  return [...picked, ...Array.from({ length: 4 - picked.length }, () => null)];
}

function Cover({ pick, cover }: { pick: Pick | null; cover: string | null }) {
  const frame = {
    display: "flex",
    position: "relative",
    width: CARD_W,
    height: CARD_H,
    borderRadius: 18,
    overflow: "hidden",
  } as const;

  if (!pick) {
    return (
      <div style={{ ...frame, alignItems: "center", justifyContent: "center", border: `3px dashed ${LINE}` }}>
        <div style={{ display: "flex", fontSize: 56, color: LINE }}>+</div>
      </div>
    );
  }

  const hue = Number(pick.game.id) % 360 || 200;
  return (
    <div style={{ ...frame, border: "2px solid rgba(255,255,255,0.14)", background: `hsl(${hue} 38% 22%)` }}>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" width={CARD_W} height={CARD_H} style={{ width: CARD_W, height: CARD_H, objectFit: "cover" }} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", padding: 16, color: "rgba(255,255,255,0.92)" }}>
          <div style={{ display: "flex", fontSize: 28, lineHeight: 1.15 }}>
            {pick.game.name.length > 44 ? `${pick.game.name.slice(0, 41)}…` : pick.game.name}
          </div>
          {pick.game.yearPublished ? (
            <div style={{ display: "flex", marginTop: 10, fontSize: 22, color: "rgba(255,255,255,0.6)" }}>
              {pick.game.yearPublished}
            </div>
          ) : null}
        </div>
      )}
      {pick.rating > 0 && (
        <div
          style={{
            position: "absolute",
            left: 10,
            bottom: 10,
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 12px",
            borderRadius: 999,
            background: "rgba(0,0,0,0.78)",
            color: EMERALD,
            fontSize: 22,
          }}
        >
          <div style={{ display: "flex" }}>{pick.rating.toFixed(1)}</div>
          {/* Drawn as SVG: the bundled font has no star glyph */}
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill={EMERALD} />
          </svg>
        </div>
      )}
    </div>
  );
}

function Stat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        padding: "14px 22px",
        borderRadius: 18,
        background: "#1E252D",
        border: `2px solid ${LINE}`,
      }}
    >
      <div style={{ display: "flex", fontSize: 44, color, textShadow: fauxBold(color, 1) }}>{value}</div>
      <div style={{ display: "flex", fontSize: 20, color: MUTED, letterSpacing: 2, marginTop: 2 }}>{label}</div>
    </div>
  );
}

export default async function ProfileImage({ params }: { params: Promise<{ username: string }> }) {
  const data = await loadProfile((await params).username, true).catch(() => null);
  // Unknown profile: the generic brand card, so a mistyped link still previews nicely.
  if (!data) return OpenGraphImage();

  const { profile, owned, playedCount, avgRating } = data;
  const bio = profile.bio.trim();
  const picks = pickFour(data);
  // Download covers only for real picks; placeholders (null) need none.
  const [loaded, avatar] = await Promise.all([
    loadCovers(picks.flatMap((p) => (p ? [p.game] : []))),
    loadAvatar(profile.avatarUrl), // null when there is no photo or it can't be fetched in time
  ]);
  let next = 0;
  const covers = picks.map((p) => (p ? loaded[next++] : null));

  const handle = `@${profile.username}`;
  // With a photo beside it the handle gets less room, so it starts smaller.
  const handleSize = avatar
    ? handle.length <= 8 ? 76 : handle.length <= 11 ? 62 : handle.length <= 14 ? 50 : handle.length <= 18 ? 40 : 34
    : handle.length <= 10 ? 92 : handle.length <= 13 ? 76 : handle.length <= 17 ? 60 : 48;
  const shortBio = bio.length > 100 ? `${bio.slice(0, 97).trimEnd()}…` : bio;
  const host = getSiteUrl().host;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "#14181C",
          fontFamily: "sans-serif",
        }}
      >
        {/* Left: branding, handle, bio, stats */}
        <div
          style={{
            position: "absolute",
            left: 96,
            top: 64,
            width: 560,
            height: 502,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 46,
                height: 46,
                borderRadius: 13,
                background: EMERALD,
              }}
            >
              <svg width="28" height="28" viewBox="0 0 64 64">
                <rect x="6" y="6" width="52" height="52" rx="12" fill="none" stroke="#14181C" strokeWidth="7" />
                <circle cx="22" cy="22" r="6" fill="#14181C" />
                <circle cx="42" cy="22" r="6" fill="#14181C" />
                <circle cx="32" cy="32" r="6" fill="#14181C" />
                <circle cx="22" cy="42" r="6" fill="#14181C" />
                <circle cx="42" cy="42" r="6" fill="#14181C" />
              </svg>
            </div>
            <div style={{ display: "flex", fontSize: 30, color: "#FFFFFF", textShadow: fauxBold("#FFFFFF", 0.8) }}>
              Tabletopd
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
              {avatar ? (
                <div
                  style={{
                    display: "flex",
                    width: 96,
                    height: 96,
                    borderRadius: 48,
                    overflow: "hidden",
                    border: `3px solid ${EMERALD}`,
                    flexShrink: 0,
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={avatar} alt="" width={90} height={90} style={{ width: 90, height: 90, objectFit: "cover" }} />
                </div>
              ) : null}
              <div
                style={{
                  display: "flex",
                  fontSize: handleSize,
                  color: "#FFFFFF",
                  letterSpacing: -1,
                  textShadow: fauxBold("#FFFFFF", handleSize > 70 ? 2 : 1.4),
                }}
              >
                {handle}
              </div>
            </div>
            {shortBio ? (
              <div style={{ display: "flex", marginTop: 18, fontSize: 30, lineHeight: 1.3, color: MUTED }}>{shortBio}</div>
            ) : null}
            <div style={{ display: "flex", gap: 14, marginTop: 30 }}>
              <Stat value={String(owned.length)} label="OWNED" color={EMERALD} />
              <Stat value={String(playedCount)} label="PLAYED" color="#FFFFFF" />
              <Stat value={avgRating ? avgRating.toFixed(1) : "—"} label="AVG RATING" color={AMBER} />
            </div>
          </div>

          <div style={{ display: "flex", fontSize: 24, color: "#6F8091" }}>{`${host}/u/${profile.username}`}</div>
        </div>

        {/* Right: Top 4 favorites */}
        <div
          style={{
            position: "absolute",
            left: 724,
            top: 65,
            width: CARD_W * 2 + 22,
            height: CARD_H * 2 + 22,
            display: "flex",
            flexWrap: "wrap",
            gap: 22,
          }}
        >
          {picks.map((p, i) => (
            <Cover key={i} pick={p} cover={covers[i]} />
          ))}
        </div>
      </div>
    ),
    { ...size },
  );
}
