"use client";

import { useState } from "react";
import { Settings2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { ROMAN, compareWithStored, resolveSemester } from "@/lib/college/academicCalendar";
import { academicSessionLabel, currentAcademicStartYear, recentAcademicSessions } from "@/lib/college/academicSession";
import { semesterLabel } from "@/lib/college/semesterDates";
import { CalendarEditor, selectClass } from "./CalendarEditor";
import { useCalendarData } from "./useCalendarData";
import { ChangeoverDates } from "./ChangeoverDates";

// Semester Changeover > Semester Configuration: ONE department's calendar and semester dates for an academic year.
// The calendar it follows (or a new one) is edited here; the semester dates come from the calendar's mapping and are
// saved with "Apply". A department that follows a shared calendar gets its own copy when saved here. The older
// whole-year form (no calendar) stays underneath.

export function SemesterConfiguration({ canEdit }: { canEdit: boolean }) {
  const [catalogId, setCatalogId] = useState("");
  const [year, setYear] = useState(0);
  const [courseId, setCourseId] = useState("");
  const [academicYear, setAcademicYear] = useState(academicSessionLabel(currentAcademicStartYear()));
  const [applying, setApplying] = useState(false);
  const { programmes, calendars, departments, reload } = useCalendarData(catalogId, year);
  const programme = programmes?.find((p) => p.catalogId === catalogId);
  const sessions = recentAcademicSessions();
  const dept = departments?.find((d) => d.courseId === courseId);
  const same = (calendars ?? []).filter((c) => c.academicYear === academicYear && c.year === year);
  const followed = same.find((c) => c.courseIds.includes(courseId)) ?? null;

  async function apply() {
    if (!followed) return;
    setApplying(true);
    try {
      const res = await fetch("/api/college/semester-changeover/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", calendarId: followed.id, courseIds: [courseId] }) });
      const d = (await res.json().catch(() => ({}))) as { updated?: string[]; unchanged?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the semester dates." }); return; }
      toast({ variant: "success", title: d.updated?.length ? "Semester dates saved." : "Semester dates were already the same." });
      reload();
    } catch { toast({ variant: "destructive", title: "Unable to save the semester dates. Check the connection and try again." }); }
    finally { setApplying(false); }
  }

  const status = (followed?.semesters ?? []).map((s) => {
    const r = resolveSemester(s);
    const now = dept?.semesters.find((x) => x.semester === s.semester);
    return { s, r, now, state: r.ok ? compareWithStored(r.dates, now) : null };
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Settings2 className="h-4 w-4" />Semester Configuration</CardTitle>
          <CardDescription>Pick a department and an academic year. Its calendar rows and the four semester dates (Semester Start, Class-Work Start, Class-Work End, Semester End) are set together: choose which calendar description each date comes from, then save the semester dates.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="min-w-[14rem] flex-1 space-y-1 sm:max-w-xs"><Label className="text-xs">Programme</Label>
              <select className={selectClass} value={catalogId} onChange={(e) => { setCatalogId(e.target.value); setYear(0); setCourseId(""); }}>
                <option value="">{programmes === null ? "Loading..." : "Select a programme"}</option>
                {(programmes ?? []).map((p) => <option key={p.catalogId} value={p.catalogId}>{p.name}</option>)}
              </select>
            </div>
            <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
              <select className={selectClass} value={year || ""} disabled={!programme} onChange={(e) => { setYear(Number(e.target.value)); setCourseId(""); }}>
                <option value="">Select</option>
                {(programme?.years ?? []).map((y) => <option key={y} value={y}>{ROMAN[y] ?? y} Year</option>)}
              </select>
            </div>
            <div className="w-36 space-y-1"><Label className="text-xs">Academic Year</Label>
              <select className={selectClass} value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
                {[...new Set([academicYear, ...sessions])].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="min-w-[12rem] flex-1 space-y-1 sm:max-w-xs"><Label className="text-xs">Department</Label>
              <select className={selectClass} value={courseId} disabled={!departments?.length} onChange={(e) => setCourseId(e.target.value)}>
                <option value="">{programme && year && departments === null ? "Loading..." : "Select a department"}</option>
                {(departments ?? []).map((d) => <option key={d.courseId} value={d.courseId}>{d.department}</option>)}
              </select>
            </div>
          </div>
          {programme && year > 0 && departments && departments.length === 0 && <p className="text-sm text-muted-foreground">No department of this year has timings yet. Set them on Semester Timings first.</p>}

          {programme && dept && calendars && (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr><th className="px-3 py-2 font-medium">Semester</th><th className="px-3 py-2 font-medium">Saved Now</th><th className="px-3 py-2 font-medium">Calendar Says</th><th className="px-3 py-2 font-medium">Status</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {(status.length ? status : [3, 4].map(() => null)).map((x, i) => {
                      const n = x?.s.semester ?? 2 * year - 1 + i;
                      const now = x ? x.now : dept.semesters.find((s) => s.semester === n);
                      const fmt = (d: { start: string; end: string; classWorkStart: string; classWorkEnd: string }) => `${dmy(d.start)} to ${dmy(d.end)} (class work ${dmy(d.classWorkStart)} to ${dmy(d.classWorkEnd)})`;
                      return (
                        <tr key={n}>
                          <td className="px-3 py-2 font-medium">Semester {n} ({semesterLabel(n)})</td>
                          <td className="px-3 py-2 tabular-nums">{now ? fmt(now) : <span className="text-muted-foreground">Not set</span>}</td>
                          <td className="px-3 py-2 tabular-nums">{x?.r?.ok ? fmt(x.r.dates) : <span className="text-muted-foreground">{followed ? "Dates not chosen" : "No calendar yet"}</span>}</td>
                          <td className={cn("px-3 py-2 text-xs font-medium", x?.state === "SAME" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                            {x?.state === "SAME" ? "Same" : x?.state === "DIFFERS" ? "Differs" : x?.state === "NOT_SET" ? "Not Saved" : "-"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {canEdit && followed && status.every((x) => x.r.ok) && status.some((x) => x.state !== "SAME") && (
                <Button loading={applying} onClick={() => void apply()}>Save Semester Dates From The Calendar</Button>
              )}
              <CalendarEditor key={`${followed?.id ?? "new"}-${followed?.rev ?? 0}-${courseId}`} programme={programme} year={year} academicYear={academicYear} initial={followed}
                mode="department" fixedCourseId={courseId} departments={departments ?? []} siblings={same} canEdit={canEdit} onSaved={reload} />
            </>
          )}
        </CardContent>
      </Card>

      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">Set Semester Dates Without a Calendar (Whole Year)</summary>
        <div className="mt-3"><ChangeoverDates canEdit={canEdit} /></div>
      </details>
    </div>
  );
}
