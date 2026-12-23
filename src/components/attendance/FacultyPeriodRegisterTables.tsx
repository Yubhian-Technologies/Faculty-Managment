"use client";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// The faculty's period-wise Attendance Register (the printed "Student Record :: Period Wise" sheet): one table per
// subject taught; a row per student, a column per class (date + period); each cell is "A" (absent, red) or the number
// of classes the student has attended so far in the subject. "OD" = on duty (counted as attended), "-" = not on that list.

export interface RegisterColumn { date: string; periodNumber: number | null; hours: number; labBatch?: string }
export interface RegisterStudent { id: string; rollNumber: string; name: string; cells: string[]; attended: number; held?: number; section?: string }
export interface RegisterSubject {
  assignmentId: string; subjectId: string; subjectName: string; subjectCode?: string;
  classes: number; columns: RegisterColumn[]; students: RegisterStudent[];
  /** Classes held per lab batch (own + whole-section classes); empty / missing when nothing was taken by batch. */
  batches?: { label: string; held: number }[];
}
export interface RegisterData { subjects: RegisterSubject[] }

/** "2026-07-20" -> "20/07" */
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function cellClass(v: string): string {
  if (v === "A") return "font-semibold text-red-600";
  if (v === "OD") return "font-semibold text-blue-600";
  if (v === "-") return "text-muted-foreground/50";
  return "text-foreground";
}

export function FacultyPeriodRegisterTables({ data }: { data: RegisterData }) {
  return (
    <div className="space-y-5">
      {data.subjects.map((sub) => (
        <Card key={sub.assignmentId}>
          <CardContent className="space-y-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-semibold">
                {sub.subjectName}{sub.subjectCode ? <span className="ml-2 text-sm font-normal text-muted-foreground">({sub.subjectCode})</span> : null}
              </h3>
              <p className="text-xs text-muted-foreground">
                {sub.batches && sub.batches.length > 0
                  ? <>{sub.classes} class{sub.classes === 1 ? "" : "es"} in all · {sub.batches.map((b) => `${b.label}: ${b.held} held`).join(" · ")} · {sub.students.length} students</>
                  : <>{sub.classes} class{sub.classes === 1 ? "" : "es"} · {sub.students.length} students</>}
              </p>
            </div>

            {sub.students.length === 0 || sub.columns.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No attendance has been posted for this subject in the chosen dates.</p>
            ) : (
              // The student columns are a pane of their own (not sticky inside the scrolling table), so the period cells never
              // draw under them while you swipe on a phone. Rows are the same height in both tables, so they line up.
              <div className="flex w-full max-w-full items-start">
                <table className="shrink-0 border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      <th className="h-14 border-b border-r bg-muted/50 px-2 text-left font-semibold">Sl.No</th>
                      <th className="h-14 border-b border-r bg-muted/50 px-2 text-left font-semibold">Roll.No</th>
                      <th className="h-14 border-b border-r bg-muted/50 px-2 text-left font-semibold">Student Name</th>
                      {sub.students.some((s) => s.section) && <th className="h-14 border-b border-r bg-muted/50 px-2 text-left font-semibold">Section</th>}
                      {sub.students.some((s) => s.held !== undefined) && <th className="h-14 border-b border-r bg-muted/50 px-2 text-center font-semibold">Held</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {sub.students.map((s, i) => (
                      <tr key={s.id}>
                        <td className="h-9 border-b border-r px-2 tabular-nums">{i + 1}</td>
                        <td className="h-9 whitespace-nowrap border-b border-r px-2 font-medium">{s.rollNumber || "-"}</td>
                        <td className="h-9 max-w-[11rem] truncate whitespace-nowrap border-b border-r px-2" title={s.name}>{s.name}</td>
                        {s.section && <td className="h-9 whitespace-nowrap border-b border-r px-2">{s.section}</td>}
                        {s.held !== undefined && <td className="h-9 border-b border-r px-2 text-center tabular-nums">{s.held}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="min-w-0 flex-1 overflow-x-auto">
                  <table className="border-separate border-spacing-0 text-xs">
                    <thead>
                      <tr>
                        {sub.columns.map((c, i) => (
                          <th key={i} className="h-14 min-w-[4.25rem] border-b border-r bg-muted/50 px-1.5 text-center font-medium leading-tight">
                            <span className="block font-semibold">{shortDate(c.date)}</span>
                            <span className="block text-[10px] text-muted-foreground">{c.periodNumber != null ? `Period${c.periodNumber}` : "Period"}</span>
                            <span className="block text-[10px] text-muted-foreground">({c.hours}){c.labBatch ? ` · ${c.labBatch}` : ""}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sub.students.map((s) => (
                        <tr key={s.id}>
                          {s.cells.map((v, i) => (
                            <td key={i} className={cn("h-9 min-w-[4.25rem] border-b border-r px-1.5 text-center tabular-nums", cellClass(v))}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              <b className="text-red-600">A</b> absent · a number = classes attended so far · <b className="text-blue-600">OD</b> on duty (counted as attended) · <b>-</b> not on that class&apos;s list · (1) = periods in that class
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
