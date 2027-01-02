"use client";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Assessment } from "@/lib/studentAttendance/subjectRegisterBook";
import { bfText, bookMark, buildBook, periodLabel } from "@/lib/studentAttendance/subjectRegisterBook";

// The faculty's period-wise Attendance Register: one table per subject taught; a row per student, a column per class
// (date + period). Two ways to read a cell:
//   "pa"    (default) P present, A absent (red), a circled P = official permission (On Duty, counted as attended),
//           - not on that class's list -
//           like the printed register book, with No. of Abs. / No. Present under every class
//   "count" the printed "Student Record :: Period Wise" sheet: A, or the number of classes attended so far

export interface RegisterColumn {
  date: string; periodNumber: number | null; hours: number; labBatch?: string;
  /** Laid out from the college's Excel totals (the real date / absences were not recorded). */
  rebuilt?: boolean;
}
export interface RegisterStudent {
  id: string; rollNumber: string; name: string; cells: string[]; attended: number; held?: number; section?: string;
  /** Periods on a permission (already inside `attended`). */
  permission?: number;
  /** Totals brought forward from before the app (the college's Excel); already in `held` / `attended`. */
  bf?: { held: number; attended: number } | null;
}
export interface RegisterMeta {
  facultyName: string; courseName: string; year: number | null; semester: number | null; academicYear: string;
  /** "II B.Tech. CSE - A" */
  classLine?: string;
  /** "II Year · I Semester" */
  semesterLabel?: string;
}
export interface RegisterSubject {
  assignmentId: string; subjectId: string; subjectName: string; subjectCode?: string;
  classes: number; columns: RegisterColumn[]; students: RegisterStudent[];
  /** Classes held per lab batch (own + whole-section classes); empty / missing when nothing was taken by batch. */
  batches?: { label: string; held: number }[];
  /** The period the brought-forward totals cover, when any student has them. */
  broughtForward?: { from: string; to: string };
  /** The period whose Excel totals are laid out as the `rebuilt` columns. */
  rebuiltFrom?: { from: string; to: string };
  /** With `withExtras=1`: the register book's header and Assessment page. */
  meta?: RegisterMeta;
  assessment?: Assessment | null;
}
export interface RegisterData { subjects: RegisterSubject[] }
export type RegisterCellMode = "pa" | "count";

/** "2026-07-20" -> "20/07" */
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function cellClass(v: string): string {
  if (v === "A") return "font-semibold text-red-600";
  if (v === "OD") return "font-semibold text-blue-600";
  if (v === "-") return "text-muted-foreground/50";
  return "text-foreground";
}

/** Official permission (On Duty): a P in a circle, counted present. */
export function PermissionMark() {
  return (
    <span className="inline-flex h-[1.35rem] w-[1.35rem] items-center justify-center rounded-full border-[1.5px] border-blue-600 text-[11px] font-bold leading-none text-blue-600" title="Official permission (counted present)">
      P
    </span>
  );
}

const LEFT_TH = "h-14 border-b border-r bg-muted/50 px-2 text-left font-semibold";
const FOOT = "h-9 border-b border-r bg-muted/30 px-2";

/** `absentOnly`: list only students absent at least once (the counts under the classes stay the whole class's). */
export function FacultyPeriodRegisterTables({ data, mode = "pa", absentOnly = false, onStudent }: {
  data: RegisterData; mode?: RegisterCellMode; absentOnly?: boolean;
  /** With it, a student's name opens their attendance in all subjects. */
  onStudent?: (student: RegisterStudent, subject: RegisterSubject) => void;
}) {
  return (
    <div className="space-y-5">
      {data.subjects.map((sub) => {
        const pa = mode === "pa";
        const book = pa ? buildBook(sub.columns, sub.students) : null;
        // Index into sub.students (and book.rows, built in the same order).
        const visible = sub.students.map((s, i) => ({ s, i })).filter(({ s }) => !absentOnly || s.cells.includes("A"));
        const hasSection = sub.students.some((s) => s.section);
        const hasHeld = sub.students.some((s) => s.held !== undefined);
        const hasBf = sub.students.some((s) => s.bf);
        const leftCols = 3 + (hasSection ? 1 : 0) + (hasHeld ? 2 : 0) + (hasBf ? 1 : 0);
        return (
          <Card key={sub.assignmentId}>
            <CardContent className="space-y-3 p-3 sm:p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold">
                  {sub.subjectName}{sub.subjectCode ? <span className="ml-2 text-sm font-normal text-muted-foreground">({sub.subjectCode})</span> : null}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {sub.batches && sub.batches.length > 0
                    ? <>{sub.batches.map((b) => `${b.label}: ${b.held} held`).join(" · ")} · {sub.students.length} students</>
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
                        <th className={LEFT_TH}>Sl. No</th>
                        <th className={LEFT_TH}>Regd. No</th>
                        <th className={LEFT_TH}>Student Name</th>
                        {hasSection && <th className={LEFT_TH}>Section</th>}
                        {hasBf && (
                          <th className={cn(LEFT_TH, "text-center leading-tight")} title="Classes attended / held before the app, from the college's Excel">
                            B/F<span className="block text-[10px] font-normal text-muted-foreground">{sub.broughtForward ? `to ${shortDate(sub.broughtForward.to)}` : "Att/Held"}</span>
                          </th>
                        )}
                        {hasHeld && <th className={cn(LEFT_TH, "text-center")}>Held</th>}
                        {hasHeld && <th className={cn(LEFT_TH, "text-center")} title="Periods on a permission (counted as attended)">Perm.</th>}
                        {pa && <th className={cn(LEFT_TH, "text-center")}>%</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map(({ s, i }, n) => {
                        const pct = book?.rows[i]?.percent ?? null;
                        return (
                          <tr key={s.id}>
                            <td className="h-9 border-b border-r px-2 tabular-nums">{n + 1}</td>
                            <td className="h-9 whitespace-nowrap border-b border-r px-2 font-medium">{s.rollNumber || "-"}</td>
                            <td className="h-9 min-w-[11rem] max-w-[15rem] border-b border-r px-2 leading-tight" title={s.name}>
                              {onStudent
                                ? <button type="button" onClick={() => onStudent(s, sub)} className="line-clamp-2 text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s.name}</button>
                                : <span className="line-clamp-2">{s.name}</span>}
                            </td>
                            {s.section && <td className="h-9 whitespace-nowrap border-b border-r px-2">{s.section}</td>}
                            {hasBf && <td className="h-9 whitespace-nowrap border-b border-r px-2 text-center tabular-nums">{bfText(s.bf)}</td>}
                            {s.held !== undefined && <td className="h-9 border-b border-r px-2 text-center tabular-nums">{s.held}</td>}
                            {hasHeld && <td className="h-9 border-b border-r px-2 text-center tabular-nums">{s.permission ?? 0}</td>}
                            {pa && (
                              <td className={cn("h-9 border-b border-r px-2 text-center tabular-nums", pct != null && pct < 75 && "font-semibold text-red-600")}>
                                {pct == null ? "-" : `${Math.floor(pct + 1e-9)}%`}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                    {pa && (
                      <tfoot>
                        <tr><th colSpan={leftCols + 1} className={cn(FOOT, "text-left font-semibold")}>No. of Abs.</th></tr>
                        <tr><th colSpan={leftCols + 1} className={cn(FOOT, "text-left font-semibold")}>No. Present</th></tr>
                      </tfoot>
                    )}
                  </table>
                  <div className="min-w-0 flex-1 overflow-x-auto">
                    <table className="border-separate border-spacing-0 text-xs">
                      <thead>
                        <tr>
                          {sub.columns.map((c, i) => (
                            <th
                              key={i}
                              className={cn("h-14 min-w-[3.5rem] border-b border-r px-1.5 text-center font-medium leading-tight", "bg-muted/50")}
                            >
                              <span className="block font-semibold">{shortDate(c.date)}</span>
                              <span className="block text-[10px] text-muted-foreground">{pa ? periodLabel(c.periodNumber) : c.periodNumber != null ? `Period${c.periodNumber}` : "Period"}</span>
                              {pa
                                ? c.labBatch ? <span className="block text-[10px] text-muted-foreground">{c.labBatch}</span> : null
                                : <span className="block text-[10px] text-muted-foreground">({c.hours}){c.labBatch ? ` · ${c.labBatch}` : ""}</span>}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map(({ s }) => (
                          <tr key={s.id}>
                            {s.cells.map((v, i) => {
                              const shown = pa ? bookMark(v) : v;
                              return (
                                <td key={i} className={cn("h-9 min-w-[3.5rem] border-b border-r px-1.5 text-center tabular-nums", cellClass(shown))}>
                                  {shown === "OD" ? <PermissionMark /> : pa && shown === "-" ? "–" : shown}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                      {book && (
                        <tfoot>
                          <tr>
                            {book.absentByColumn.map((n, i) => (
                              <td key={i} className={cn(FOOT, "text-center tabular-nums", n > 0 && "font-semibold text-red-600")}>{n}</td>
                            ))}
                          </tr>
                          <tr>
                            {book.presentByColumn.map((n, i) => <td key={i} className={cn(FOOT, "text-center tabular-nums")}>{n}</td>)}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                {pa
                  ? <><b>P</b> present · <b className="text-red-600">A</b> absent · <PermissionMark /> official permission (counted as attended) · <b>–</b> not on that class&apos;s list · below 75% in red{hasBf ? <> · <b>B/F</b> attended / held{sub.broughtForward ? ` ${shortDate(sub.broughtForward.from)} – ${shortDate(sub.broughtForward.to)}` : ""} from the college&apos;s Excel, counted in the %</> : null}</>
                  : <><b className="text-red-600">A</b> absent · a number = classes attended so far · <PermissionMark /> official permission (counted as attended) · <b>-</b> not on that class&apos;s list · (1) = periods in that class{hasBf ? " · B/F attended / held before the app, counted in the running number" : ""}</>}
              </p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
