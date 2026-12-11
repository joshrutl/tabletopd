/**
 * The site's public origin, used as `metadataBase` so Open Graph / Twitter image URLs are absolute
 * (link previews can't fetch a relative image URL).
 *
 * Order: NEXT_PUBLIC_SITE_URL (set this if you add a custom domain) -> Vercel's production URL
 * -> this deployment's URL (preview deploys) -> localhost for local development.
 */
export function getSiteUrl(): URL {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return new URL(explicit.startsWith("http") ? explicit : `https://${explicit}`);

  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (production) return new URL(`https://${production}`);

  const deployment = process.env.VERCEL_URL;
  if (deployment) return new URL(`https://${deployment}`);

  return new URL("http://localhost:3000");
}

export const SITE_NAME = "Tabletopd";
export const SITE_TAGLINE = "Track, rate & share your board games.";
export const SITE_DESCRIPTION =
  "Log, rate and shelve your board games, build lists, and share your favorites with friends.";

/**
 * Metadata for pages that share well (a profile, a list). A page that sets its own `openGraph`
 * replaces the layout's, so the title, description and the brand card image are restated here
 * to keep link previews complete. The image routes are app/opengraph-image.tsx and
 * app/twitter-image.tsx, resolved against `metadataBase`.
 */
export function shareMetadata(opts: { title: string; description?: string; path: string }) {
  const description = opts.description ?? SITE_DESCRIPTION;
  return {
    title: opts.title,
    description,
    openGraph: {
      type: "website" as const,
      siteName: SITE_NAME,
      title: opts.title,
      description,
      url: opts.path,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tabletopd: track, rate & share your board games" }],
    },
    twitter: {
      card: "summary_large_image" as const,
      title: opts.title,
      description,
      images: ["/twitter-image"],
    },
  };
}
