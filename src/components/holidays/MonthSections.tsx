"use client";

import type { ReactNode } from "react";
import { formatDate } from "@/lib/utils";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Splits date-ordered items into calendar months. Each month gets a centred tag (the month name and year only),
// then whatever `render` draws for that month's items (the page's own table).
// ymd: "YYYY-MM-DD" from formatDate's DD/MM/YYYY, so strings and Timestamps both work.
const ymd = (d: unknown) => formatDate(d as Parameters<typeof formatDate>[0]).split("/").reverse().join("-");

export function MonthSections<T extends { date: unknown }>({ items, render }: { items: T[]; render: (monthItems: T[]) => ReactNode }) {
  const groups = new Map<string, T[]>();
  for (const it of [...items].sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)))) {
    const key = ymd(it.date).slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  return (
    <div className="space-y-8 py-6">
      {Array.from(groups).map(([key, list]) => {
        const [y, m] = key.split("-");
        return (
          <section key={key}>
            <div className="mb-3 flex justify-center">
              <span className="rounded-full bg-primary/10 px-5 py-1.5 text-sm font-semibold text-primary">
                {MONTHS[Number(m) - 1] ?? key} {y}
              </span>
            </div>
            {render(list)}
          </section>
        );
      })}
    </div>
  );
}
