"use client";

// Shimmer placeholders in the shape of what is loading (DESIGN.md: never a lone "Loading..." on an empty page).

const bar = "animate-shimmer rounded-md";

export function StatTilesSkeleton() {
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-hidden>{Array.from({ length: 4 }).map((_, i) => <div key={i} className="space-y-3 rounded-xl border bg-card p-4"><div className={`${bar} h-4 w-24`} /><div className={`${bar} h-8 w-12`} /></div>)}</div>;
}

export function EventCardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-4" role="status" aria-label="Loading events">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row">
          <div className={`${bar} h-40 w-full shrink-0 sm:h-36 sm:w-56`} />
          <div className="flex-1 space-y-3">
            <div className={`${bar} h-3 w-1/3`} /><div className={`${bar} h-5 w-2/3`} /><div className={`${bar} h-3 w-full`} /><div className={`${bar} h-3 w-4/5`} />
            <div className="flex gap-2 pt-2"><div className={`${bar} h-6 w-28 rounded-full`} /><div className={`${bar} h-6 w-24 rounded-full`} /></div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ForumCardSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" role="status" aria-label="Loading forums">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-4 rounded-xl border bg-card p-6">
          <div className="flex gap-4"><div className={`${bar} h-12 w-12 shrink-0`} /><div className="flex-1 space-y-2"><div className={`${bar} h-5 w-1/2`} /><div className={`${bar} h-3 w-full`} /></div></div>
          <div className={`${bar} h-16 w-full`} />
        </div>
      ))}
    </div>
  );
}
