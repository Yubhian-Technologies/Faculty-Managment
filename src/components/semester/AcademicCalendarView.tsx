"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { ROMAN, semesterHeading, weeksOf, type AcademicCalendar } from "@/lib/college/academicCalendar";
import { downloadAcademicCalendarPdf, downloadAcademicCalendarXlsx } from "@/lib/pdf/downloadAcademicCalendar";

// The Academic Calendar as everyone else reads it (students, faculty, HOD, Principal / VP / College Admin, College Office,
// Academics): the printed calendar's tables, read-only, with PDF and Excel downloads. api/college/academic-calendar says
// what the caller may see (a student their own class, faculty / HOD their departments, the office everything).
// Shown as a sub-tab of an existing page (Holidays), never as a menu item of its own.

type ViewCalendar = Pick<AcademicCalendar, "id" | "catalogId" | "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters"> & { departments: string[] };
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

export function AcademicCalendarView() {
  const [calendars, setCalendars] = useState<ViewCalendar[] | null>(null);
  const [scope, setScope] = useState<"ALL" | "DEPARTMENT" | "CLASS">("ALL");
  const [pickedYear, setPickedYear] = useState("");
  const [studyYear, setStudyYear] = useState(0);
  const [department, setDepartment] = useState("");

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
      {shown.map((c) => {
        const dept = department || (c.departments.length === 1 ? c.departments[0] : undefined);
        return (
          <Card key={c.id}>
            <CardHeader className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Academic Calendar for {ROMAN[c.year]} {c.programme}, {c.academicYear}</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">{[c.refNo && `Ref.No. ${c.refNo}`, c.issuedOn && `Date: ${dmy(c.issuedOn)}`, c.departments.length > 0 && c.departments.join(", ")].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void run(() => downloadAcademicCalendarPdf(c, dept))}><Download className="mr-1 h-4 w-4" />PDF</Button>
                  <Button size="sm" variant="outline" onClick={() => void run(() => downloadAcademicCalendarXlsx(c, dept))}><FileSpreadsheet className="mr-1 h-4 w-4" />Excel</Button>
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
                          const bold = r.kind === "END_EXAM" || r.kind === "COMMENCEMENT";
                          return <tr key={r.id} className={cn(bold && "font-semibold")}><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2 tabular-nums">{dmy(r.from)}</td><td className="px-3 py-2 tabular-nums">{r.to ? dmy(r.to) : ""}</td><td className="px-3 py-2">{weeksOf(r) ? `${weeksOf(r)}W` : ""}</td></tr>;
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
