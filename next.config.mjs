/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // These routes read the rankings file with fs at runtime, which the file tracer can't
  // always see. Without this, Vercel's serverless bundle omits it.
  outputFileTracingIncludes: {
    "/": ["./data/boardgames_ranks.csv"], // server-rendered first Discover screen
    "/api/bgg/search": ["./data/boardgames_ranks.csv"],
    "/api/bgg/game": ["./data/boardgames_ranks.csv"], // rank and game types in the details popup
  },
  // Covers come from BGG's image CDN and are rendered with next/image (falling back to a
  // plain <img>, then the title card, if the optimizer can't serve one).
  images: {
    // Cover URLs are immutable, so let optimized copies live for 30 days instead of re-optimizing.
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      { protocol: "https", hostname: "cf.geekdo-images.com" },
      { protocol: "https", hostname: "**.geekdo-images.com" },
    ],
  },
};

export default nextConfig;
