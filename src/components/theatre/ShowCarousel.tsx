import type { ReactNode } from "react";

/**
 * Show cards: on a phone one swipeable row of small cards that snap into place (like a movie-booking app),
 * on a larger screen the usual grid. Wrap each card in `ShowSlot` so it has the right width in the row.
 */
export function ShowCarousel({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,16.5rem)] sm:items-stretch sm:gap-5 sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

export function ShowSlot({ children }: { children: ReactNode }) {
  return <div className="w-[14rem] shrink-0 snap-start min-[400px]:w-[15rem] sm:w-auto">{children}</div>;
}
