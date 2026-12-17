"use client";

import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import type { Subject } from "@/types";

export interface ElectiveEnrollment {
  studentId: string;
  subjectId: string;
  studentName: string;
  rollNumber: string;
  section: string;
  department: string;
  year: number;
  electiveBatch?: string;
}

/** The short code a subject is shown by (falls back to its full code when none is set). */
export function subjectShortLabel(s: { code: string; shortCode?: string }): string {
  return s.shortCode || s.code;
}

// One tile per subject of the group with how many students took it this term. The students themselves are on
// their own page (the list is long), reached through the tile's link.
export function OpenElectiveAssignedTiles({
  subjects, enrollments, notChosen, hrefFor, onOpen,
}: { subjects: Subject[]; enrollments: ElectiveEnrollment[]; notChosen: number; hrefFor: (subjectId: string) => string; onOpen?: () => void }) {
  const count = new Map<string, number>();
  for (const e of enrollments) count.set(e.subjectId, (count.get(e.subjectId) ?? 0) + 1);

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {subjects.map((s) => {
        const n = count.get(s.id) ?? 0;
        return (
          <Link key={s.id} href={hrefFor(s.id)} onClick={onOpen} className="block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full transition-colors hover:bg-muted/40">
              <CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-base font-semibold">{subjectShortLabel(s)}</p>
                    <p className="truncate text-xs text-muted-foreground">{s.name}</p>
                  </div>
                  <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium">{n} enrolled</span>
                </div>
                <p className="text-xs text-primary">{n === 0 ? "No students enrolled yet" : "View students"}</p>
              </CardContent>
            </Card>
          </Link>
        );
      })}
      <Card>
        <CardContent className="space-y-2 p-4">
          <p className="text-base font-semibold">Not Chosen</p>
          <p className="text-xs text-muted-foreground">
            {notChosen} student{notChosen === 1 ? " has" : "s have"} not picked a subject in this group yet.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
