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
};

export default nextConfig;
