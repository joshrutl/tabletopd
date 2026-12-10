/**
 * Placeholder cards that match the real game card grid (same columns, poster ratio, text and
 * button rows), so the layout doesn't jump when the data arrives. No hooks: usable from
 * server components (app/loading.tsx) and client components alike.
 */
export default function GameGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
      aria-busy="true"
      aria-label="Loading games"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface" aria-hidden>
          <div className="shimmer aspect-[3/4] w-full" />
          <div className="space-y-2 px-3 pt-2.5">
            <div className="shimmer h-3.5 w-3/4 rounded" />
            <div className="shimmer h-3 w-1/3 rounded" />
          </div>
          <div className="flex gap-1.5 p-2.5 pt-3">
            <div className="shimmer h-7 flex-1 rounded-md" />
            <div className="shimmer h-7 flex-1 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}
