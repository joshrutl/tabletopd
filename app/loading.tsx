import GameGridSkeleton from "@/components/GameGridSkeleton";

/**
 * Shown instantly while the server prepares the page (e.g. a cold start or a regeneration): the
 * header bar, filter chips and card grid in outline, in the same positions as the real page.
 */
export default function Loading() {
  return (
    <>
      <div className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur" aria-hidden>
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <div className="shimmer h-8 w-8 flex-none rounded-md" />
          <div className="shimmer h-9 flex-1 rounded-full" />
          <div className="shimmer h-9 w-9 flex-none rounded-full" />
        </div>
      </div>
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-5">
        <div className="mb-5 flex flex-wrap gap-2" aria-hidden>
          {[56, 88, 128, 124].map((w, i) => (
            <div key={i} className="shimmer h-[34px] rounded-full" style={{ width: w }} />
          ))}
        </div>
        <div className="shimmer mb-4 h-4 w-52 rounded" aria-hidden />
        <GameGridSkeleton count={12} />
      </main>
    </>
  );
}
