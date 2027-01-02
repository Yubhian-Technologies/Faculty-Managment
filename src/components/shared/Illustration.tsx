"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

// unDraw illustrations (undraw.co, free to use), loaded by URL. They explain a state of a screen (nothing yet, no
// match, done, failed) and never decorate a working screen (DESIGN.md section 6). Their stock purple is swapped for the
// app's --primary so a page keeps its one accent.
const ART = {
  books: "illustration/books_wxzz",
  loans: "illustration/book-lover_m9n3",
  reservations: "illustrations/wait-in-line_fbdq",
  team: "illustration/team_mmq0",
  upload: "illustration/image-dropzone_zdre",
  budget: "illustration/savings_d97f",
  indent: "illustrations/empty-cart_574u",
  receipt: "illustration/receipt_oemh",
  shifts: "illustration/time-management_4ss6",
  attendance: "illustration/schedule_ry1w",
  approvals: "illustrations/accept-request_489a",
  done: "illustration/well-done_kqud",
  search: "illustration/file-searching_yska",
  error: "illustration/server-error_syuz",
  inbox: "illustration/empty-mailbox_ef0e",
  leave: "illustrations/trip_rh66",
  visitor: "illustration/arriving_3rs3",
  nothing: "illustrations/no-data_ig65",
} as const;

export type ArtName = keyof typeof ART;

const STOCK_ACCENT = /#6c63ff/gi;
const ready = new Map<ArtName, Promise<string | null>>();

function load(name: ArtName): Promise<string | null> {
  let pending = ready.get(name);
  if (!pending) {
    pending = fetch(`https://cdn.undraw.co/${ART[name]}.svg`)
      .then(async (res) => {
        if (!res.ok) return null;
        const accent = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim();
        const svg = await res.text();
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(accent ? svg.replace(STOCK_ACCENT, accent) : svg)}`;
      })
      .catch(() => null);
    ready.set(name, pending);
    // A failed load (offline) is tried again next time.
    void pending.then((src) => { if (!src) ready.delete(name); });
  }
  return pending;
}

/** Holds its height while loading, so nothing jumps; if the picture cannot load it stays blank. */
export function Illustration({ name, className }: { name: ArtName; className?: string }) {
  const [shown, setShown] = useState<{ name: ArtName; src: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    void load(name).then((src) => { if (live) setShown({ name, src }); });
    return () => { live = false; };
  }, [name]);

  const src = shown?.name === name ? shown.src : null;
  const size = cn("h-32 sm:h-40", className);
  // eslint-disable-next-line @next/next/no-img-element -- recoloured SVG data URL
  return src ? <img src={src} alt="" className={cn(size, "w-auto max-w-full")} /> : <div aria-hidden="true" className={size} />;
}
