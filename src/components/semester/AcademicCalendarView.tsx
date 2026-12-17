"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { ROMAN, semesterHeading, durationLabel, isBoldRow, type AcademicCalendar } from "@/lib/college/academicCalendar";
import { downloadAcademicCalendarPdf, downloadAcademicCalendarXlsx } from "@/lib/pdf/downloadAcademicCalendar";

// The Academic Calendar as everyone else reads it (students, faculty, HOD, Principal / VP / College Admin, College Office,
// Academics): the printed calendar's tables, read-only, with PDF and Excel downloads. api/college/academic-calendar says
// what the caller may see (a student their own class, faculty / HOD their departments, the office everything).
// Shown as a sub-tab of an existing page (Holidays), never as a menu item of its own.

// A student is sent the current calendar only (`revised` + `revisionReason` when it is the revised one); everyone else the
// original plus the revised calendar (`revision`) when there is one, and picks which to read (the revised one first).
type ViewCalendar = Pick<AcademicCalendar, "id" | "catalogId" | "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters" | "revision">
  & { departments: string[]; revised?: boolean; revisionReason?: string };
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

export function AcademicCalendarView() {
  const [calendars, setCalendars] = useState<ViewCalendar[] | null>(null);
  const [scope, setScope] = useState<"ALL" | "DEPARTMENT" | "CLASS">("ALL");
  const [pickedYear, setPickedYear] = useState("");
  const [studyYear, setStudyYear] = useState(0);
  const [department, setDepartment] = useState("");
  const [version, setVersion] = useState<Record<string, "ORIGINAL" | "REVISED">>({});

  useEffect(() => {
    fetch("/api/college/academic-calendar", { cache: "no-store" })
      .then(async (r) => { const d = (await r.json().catch(() => ({}))) as { calendars?: ViewCalendar[]; scope?: typeof scope; error?: string }; if (!r.ok) throw new Error(d.error ?? "Unable to load the academic calendar."); return d; })
      .then((d) => { setCalendars(d.calendars ?? []); setScope(d.scope ?? "ALL"); })
      .catch((e: Error) => { setCalendars([]); toast({ variant: "destructive", title: e.message }); });
  }, []);

  if (calendars === null) return <TableSkeleton />;
  if (calendars.length === 0) return <p className="rounded-md border p-4 text-sm text-muted-foreground">The academic calendar has not been published for {scope === "CLASS" ? "your class" : scope === "DEPARTMENT" ? "your department" : "any class"} yet.</p>;

  const years = [...new Set(calendars.map((c) => c.academicYear))];
  const academicYear = years.includes(pickedYear) ? pickedYear : years[0];
  const ofYear = calendars.filter((c) => c.academicYear === academicYear);
  const studyYears = [...new Set(ofYear.map((c) => c.year))].sort();
  const departments = [...new Set(ofYear.flatMap((c) => c.departments))].sort();
  const shown = ofYear.filter((c) => (!studyYear || c.year === studyYear) && (!department || c.departments.includes(department)));

  async function run(fn: () => Promise<void>) { try { await fn(); } catch { toast({ variant: "destructive", title: "Unable to create the file. Try again." }); } }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <div className="w-36 space-y-1"><Label className="text-xs">Academic Year</Label>
          <select className={selectClass} value={academicYear} onChange={(e) => setPickedYear(e.target.value)}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        </div>
        {scope !== "CLASS" && studyYears.length > 1 && (
          <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
            <select className={selectClass} value={studyYear || ""} onChange={(e) => setStudyYear(Number(e.target.value))}><option value="">All</option>{studyYears.map((y) => <option key={y} value={y}>{ROMAN[y]} Year</option>)}</select>
          </div>
        )}
        {scope !== "CLASS" && departments.length > 1 && (
          <div className="min-w-[12rem] space-y-1"><Label className="text-xs">Department</Label>
            <select className={selectClass} value={department} onChange={(e) => setDepartment(e.target.value)}><option value="">All</option>{departments.map((d) => <option key={d} value={d}>{d}</option>)}</select>
          </div>
        )}
      </div>

      {shown.length === 0 && <p className="text-sm text-muted-foreground">No calendar matches this filter.</p>}
      {shown.map((raw) => {
        const dept = department || (raw.departments.length === 1 ? raw.departments[0] : undefined);
        // Which calendar is on screen: the revised one (when there is one) unless the reader picked the original.
        const rev = raw.revision;
        const showingRevised = rev ? (version[raw.id] ?? "REVISED") === "REVISED" : !!raw.revised;
        const c = rev && showingRevised
          ? { ...raw, semesters: rev.semesters, refNo: rev.refNo || raw.refNo, issuedOn: rev.issuedOn || raw.issuedOn }
          : raw;
        const reason = rev ? rev.reason : raw.revisionReason;
        return (
          <Card key={raw.id}>
            <CardHeader className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                    {showingRevised ? "Revised " : ""}Academic Calendar for {ROMAN[c.year]} {c.programme}, {c.academicYear}
                    {showingRevised && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">Revised</span>}
                  </CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">{[c.refNo && `Ref.No. ${c.refNo}`, c.issuedOn && `Date: ${dmy(c.issuedOn)}`, c.departments.length > 0 && c.departments.join(", ")].filter(Boolean).join(" · ")}</p>
                  {showingRevised && reason && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">Revised: {reason}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {rev && (
                    <div className="inline-flex rounded-md border p-0.5 text-xs" role="group" aria-label="Which calendar to show">
                      {(["REVISED", "ORIGINAL"] as const).map((v) => (
                        <button key={v} type="button" onClick={() => setVersion((m) => ({ ...m, [raw.id]: v }))}
                          className={cn("rounded px-2.5 py-1 font-medium", (showingRevised ? "REVISED" : "ORIGINAL") === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
                          {v === "REVISED" ? "Revised" : "Original"}
                        </button>
                      ))}
                    </div>
                  )}
                  <Button size="sm" variant="outline" onClick={() => void run(() => downloadAcademicCalendarPdf(c, dept, showingRevised))}><Download className="mr-1 h-4 w-4" />PDF</Button>
                  <Button size="sm" variant="outline" onClick={() => void run(() => downloadAcademicCalendarXlsx(c, dept, showingRevised))}><FileSpreadsheet className="mr-1 h-4 w-4" />Excel</Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {[...c.semesters].sort((a, b) => a.semester - b.semester).map((s) => (
                <div key={s.semester} className="space-y-1">
                  <p className="text-sm font-semibold">{semesterHeading(c, s.semester)}</p>
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Description</th><th className="px-3 py-2 font-medium">From</th><th className="px-3 py-2 font-medium">To</th><th className="px-3 py-2 font-medium">Duration (Weeks)</th></tr></thead>
                      <tbody className="divide-y">
                        {s.rows.map((r) => {
                          const bold = isBoldRow(r);
                          return <tr key={r.id} className={cn(bold && "font-semibold")}><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2 tabular-nums">{dmy(r.from)}</td><td className="px-3 py-2 tabular-nums">{r.to ? dmy(r.to) : ""}</td><td className="px-3 py-2">{durationLabel(r)}</td></tr>;
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
