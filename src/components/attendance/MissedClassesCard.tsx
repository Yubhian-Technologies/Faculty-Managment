"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlarmClock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { groupMissedPeriods, type MissedClassGroup, type MissedPeriodLike } from "@/lib/studentAttendance/lateMark";
import { dmy } from "@/lib/utils";

export interface Missed extends MissedPeriodLike {
  sectionName: string;
}

/** Names one missed class in the address of its Mark Class Late page. */
export const missedKey = (g: MissedClassGroup<Missed>) => `${g.assignmentId}_${g.date}_${g.periodNumbers.join("-")}_${g.labBatch ?? ""}`;
export const periodLabelOf = (g: Pick<MissedClassGroup<Missed>, "periodNumbers">) =>
  g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `Period ${g.periodNumbers[0]}`;

export function useMissedClasses() {
  return useQuery({
    queryKey: ["late-mark-missed"],
    // Missed classes change only when a period closes, and marking one drops it from this list, so 5 minutes is enough.
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await fetch("/api/college/student-attendance/late-mark");
      const d = (await r.json()) as { days?: number; periods?: Missed[]; error?: string };
      if (!r.ok) throw new Error(d.error ?? "Unable to load missed classes.");
      return { days: d.days ?? 0, periods: d.periods ?? [] };
    },
  });
}

// Mark Attendance > Missed Classes (Late Marking, lib/studentAttendance/lateMark.ts): the faculty member's own
// periods of the last few days whose posting closed without a submit. Consecutive lab periods are grouped so a
// 3-period lab is marked and submitted at once. "Mark Late" opens the class on its own page (LateMarkReason, then
// the same attendance sheet as a class of today). The HOD of the class's department is told.
export function MissedClassesCard() {
  const q = useMissedClasses();
  const groups = useMemo(() => groupMissedPeriods(q.data?.periods ?? []), [q.data?.periods]);
  if (!q.data || q.data.days <= 0 || groups.length === 0) return null;

  return (
    <Card className="border-amber-200 dark:border-amber-900">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><AlarmClock className="h-4 w-4" />Missed Classes</CardTitle>
        <CardDescription>
          View classes from the last {q.data.days} day{q.data.days === 1 ? "" : "s"} for which attendance was not recorded. Submit attendance late with a reason, and your HOD will be notified.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y text-sm">
          {groups.map((g, idx) => (
            <li key={`${missedKey(g)}_${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">
                  {dmy(g.date)} · {periodLabelOf(g)} · {g.startTime}–{g.endTime}
                  {g.draft && <span className="ml-2 rounded border px-1 text-[10px] font-normal text-muted-foreground">Draft saved</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {g.subjectName} · {[g.department, g.sectionName].filter(Boolean).join(" ")}
                  {g.labBatch ? ` · Batch ${g.labBatch}` : ""}
                </p>
                {g.blocked && <p className="text-xs text-muted-foreground italic">{g.blocked}</p>}
              </div>
              {!g.blocked && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/panel/mark-attendance?late=${encodeURIComponent(missedKey(g))}`}>Mark Late</Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
