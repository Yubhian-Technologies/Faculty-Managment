"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { istDateKey } from "@/lib/attendance/istTime";
import { earliestDashboardDay, pastDashboardDay, shiftDay } from "@/lib/dashboard/dashboardDate";
import { dmy } from "@/lib/utils";

// The day a dashboard shows, kept in the URL (`?date=YYYY-MM-DD`, left out for today) so a day can be reopened and
// shared. Only day figures follow it; approvals, Needs Your Attention and every action stay on today
// (lib/dashboard/dashboardDate.ts). A page using this needs a Suspense boundary above it (useSearchParams).
export interface DashboardDate {
  /** The day shown, "YYYY-MM-DD". */
  date: string;
  today: string;
  isToday: boolean;
  /** "DD/MM/YYYY" of the day shown. */
  label: string;
  /** "Wednesday, 24 December 2026" of the day shown. */
  longLabel: string;
  earliest: string;
  setDate: (next: string | null) => void;
  /** `todayText` on today, else `pastText` - for titles such as "Today's Class Status" / "Class Status". */
  pick: <T>(todayText: T, pastText: T) => T;
  /** The day as a phrase: "today" / "on 24/12/2026". */
  onDay: string;
}

export function useDashboardDate(): DashboardDate {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const today = istDateKey();
  const past = pastDashboardDay(params.get("date"), today);
  const date = past ?? today;
  const isToday = !past;
  const setDate = (next: string | null) => {
    const sp = new URLSearchParams(params.toString());
    const keep = pastDashboardDay(next, today);
    if (keep) sp.set("date", keep); else sp.delete("date");
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const [y, m, d] = date.split("-").map(Number);
  const longLabel = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return {
    date, today, isToday, label: dmy(date), longLabel, earliest: earliestDashboardDay(today), setDate,
    pick: (todayText, pastText) => (isToday ? todayText : pastText),
    onDay: isToday ? "today" : `on ${dmy(date)}`,
  };
}

export { shiftDay };
