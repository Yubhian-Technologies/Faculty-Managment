"use client";

import { istDateKey } from "@/lib/attendance/istTime";
import { monthLabel } from "@/lib/monthlyReport/rules";

/** The current IST month and the 11 before it, newest first ("YYYY-MM"). */
export function recentMonths(count = 12): string[] {
  const [y, m] = istDateKey().slice(0, 7).split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export function MonthSelect({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <select className="h-9 rounded-md border bg-background px-3 text-sm" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Month">
      {recentMonths().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
    </select>
  );
}
