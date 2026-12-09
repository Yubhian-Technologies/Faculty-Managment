"use client";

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

// One tile per subject of the group, listing the students enrolled in it this term.
export function OpenElectiveAssignedTiles({
  subjects, enrollments, studentCount,
}: { subjects: Subject[]; enrollments: ElectiveEnrollment[]; studentCount: number }) {
  const bySubject = new Map<string, ElectiveEnrollment[]>();
  for (const e of enrollments) bySubject.set(e.subjectId, [...(bySubject.get(e.subjectId) ?? []), e]);
  const chosen = new Set(enrollments.map((e) => e.studentId)).size;

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {subjects.map((s) => {
        const list = [...(bySubject.get(s.id) ?? [])].sort((a, b) => (a.rollNumber || "").localeCompare(b.rollNumber || ""));
        return (
          <Card key={s.id}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-base font-semibold">{subjectShortLabel(s)}</p>
                  <p className="truncate text-xs text-muted-foreground">{s.name}</p>
                </div>
                <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium">{list.length} enrolled</span>
              </div>
              {list.length === 0 ? (
                <p className="text-xs text-muted-foreground">No students enrolled yet.</p>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
                  {list.map((e) => (
                    <li key={e.studentId} className="flex justify-between gap-2">
                      <span className="truncate">{e.electiveBatch ? `[${e.electiveBatch}] ` : ""}{e.rollNumber || "-"} · {e.studentName}</span>
                      <span className="shrink-0 text-muted-foreground">{e.department}{e.section ? ` ${e.section}` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}
      <Card>
        <CardContent className="space-y-2 p-4">
          <p className="text-base font-semibold">Not Chosen</p>
          <p className="text-xs text-muted-foreground">
            {Math.max(studentCount - chosen, 0)} of {studentCount} students have not picked an elective in this group yet.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
