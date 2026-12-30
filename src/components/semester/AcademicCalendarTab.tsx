"use client";

import { useState } from "react";
import { CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { ROMAN, compareWithStored, resolveSemester, type AcademicCalendar, programmeShort } from "@/lib/college/academicCalendar";
import { academicSessionLabel, currentAcademicStartYear, recentAcademicSessions } from "@/lib/college/academicSession";
import { semesterLabel, type SemesterDates } from "@/lib/college/semesterDates";
import { CalendarEditor, selectClass, type DeptRow } from "./CalendarEditor";
import { useCalendarData } from "./useCalendarData";
import { semLabel } from "@/lib/academic/format";

// Semester Changeover > Academic Calendar: THE place for a semester's dates. The calendar's rows are entered once per
// programme + year of study + academic year, the four semester dates (Semester Start / Class-Work Start / Class-Work
// End / Semester End) are taken from the calendar rows the Principal maps them to, and the departments that follow the
// calendar are ticked at the end. A department that needs different dates gets its own calendar here. Nothing about a
// semester's dates is typed anywhere else. Principal / College Admin write; the College Office views.

type Open = { kind: "calendar"; id: string } | { kind: "department"; courseId: string } | null;

const fmt = (d: Pick<SemesterDates, "start" | "end" | "classWorkStart" | "classWorkEnd">) => `${dmy(d.start)} to ${dmy(d.end)} (class work ${dmy(d.classWorkStart)} to ${dmy(d.classWorkEnd)})`;

export function AcademicCalendarTab({ canEdit }: { canEdit: boolean }) {
  const [catalogId, setCatalogId] = useState("");
  const [year, setYear] = useState(0);
  const [academicYear, setAcademicYear] = useState(academicSessionLabel(currentAcademicStartYear()));
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState("");
  const { programmes, calendars, departments, reload } = useCalendarData(catalogId, year);
  const programme = programmes?.find((p) => p.catalogId === catalogId);
  const sessions = recentAcademicSessions();
  const mine = (calendars ?? []).filter((c) => c.academicYear === academicYear && c.year === year);
  const followedBy = (courseId: string) => mine.find((c) => c.courseIds.includes(courseId)) ?? null;

  /** What the calendar says for a department's semesters, against what is saved. */
  const status = (d: DeptRow) => {
    const cal = followedBy(d.courseId);
    return (cal?.semesters ?? []).map((s) => {
      const r = resolveSemester(s, cal?.year);
      const saved = d.semesters.find((x) => x.semester === s.semester);
      return { semester: s.semester, saved, says: r.ok ? r.dates : null, error: r.ok ? "" : r.error, state: r.ok ? compareWithStored(r.dates, saved) : null };
    });
  };
  const outOfStep = (d: DeptRow) => status(d).some((x) => x.state && x.state !== "SAME");

  async function apply(calendarId: string, courseIds: string[], key: string) {
    setBusy(key);
    try {
      const res = await fetch("/api/college/semester-changeover/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", calendarId, courseIds }) });
      const d = (await res.json().catch(() => ({}))) as { updated?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the semester dates." }); return; }
      toast({ variant: "success", title: d.updated?.length ? `Semester dates saved for ${d.updated.length} department${d.updated.length === 1 ? "" : "s"}.` : "Semester dates were already the same." });
      reload();
    } catch { toast({ variant: "destructive", title: "Unable to save the semester dates. Check the connection and try again." }); }
    finally { setBusy(""); }
  }

  async function remove(c: AcademicCalendar) {
    if (!window.confirm("Delete this calendar? Semester dates already saved stay as they are.")) return;
    const res = await fetch(`/api/college/semester-changeover/calendar?id=${encodeURIComponent(c.id)}`, { method: "DELETE" });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to delete the calendar." }); return; }
    toast({ variant: "success", title: "Calendar deleted. Semester dates already saved are unchanged." });
    reload();
  }

  async function removeRevision(c: AcademicCalendar) {
    if (!window.confirm("Remove the revised calendar? Students will see the original calendar again. The original is not changed.")) return;
    const res = await fetch(`/api/college/semester-changeover/calendar?id=${encodeURIComponent(c.id)}&revision=1`, { method: "DELETE" });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to remove the revised calendar." }); return; }
    toast({ variant: "success", title: "Revised calendar removed. The original calendar is in use again." });
    reload();
  }

  const ready = !!programme && year > 0 && !!calendars && !!departments;
  const openCalendar = open?.kind === "calendar" ? (open.id === "new" ? null : mine.find((c) => c.id === open.id) ?? null) : open?.kind === "department" ? followedBy(open.courseId) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4" />Academic Calendar and Semester Dates</CardTitle>
        <CardDescription>Enter the printed calendar once for a year of study, choose which calendar description each semester date comes from (Semester Start, Class-Work Start, Class-Work End, Semester End), and tick the departments that follow it. Attendance posting, timetables and teaching load run from those dates.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[14rem] flex-1 space-y-1 sm:max-w-sm"><Label className="text-xs">Programme</Label>
            <select className={selectClass} value={catalogId} onChange={(e) => { setCatalogId(e.target.value); setYear(0); setOpen(null); }}>
              <option value="">{programmes === null ? "Loading..." : "Select a programme"}</option>
              {(programmes ?? []).map((p) => <option key={p.catalogId} value={p.catalogId}>{programmeShort(p.name)}</option>)}
            </select>
          </div>
          <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
            <select className={selectClass} value={year || ""} disabled={!programme} onChange={(e) => { setYear(Number(e.target.value)); setOpen(null); }}>
              <option value="">Select</option>
              {(programme?.years ?? []).map((y) => <option key={y} value={y}>{ROMAN[y] ?? y} Year</option>)}
            </select>
          </div>
          <div className="w-36 space-y-1"><Label className="text-xs">Academic Year</Label>
            <select className={selectClass} value={academicYear} onChange={(e) => { setAcademicYear(e.target.value); setOpen(null); }}>
              {[...new Set([academicYear, ...sessions])].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        {programme && year > 0 && !ready && <p className="text-sm text-muted-foreground">Loading...</p>}
        {ready && programme && open && (
          <CalendarEditor key={`${open.kind}-${open.kind === "calendar" ? open.id : open.courseId}-${openCalendar?.rev ?? 0}`} programme={programme} year={year} academicYear={academicYear}
            initial={openCalendar} mode={open.kind === "calendar" ? "year" : "department"} fixedCourseId={open.kind === "department" ? open.courseId : undefined}
            departments={departments!} siblings={mine} canEdit={canEdit} onSaved={() => { setOpen(null); reload(); }} onCancel={() => setOpen(null)} />
        )}

        {ready && programme && !open && (
          <>
            <div className="space-y-3">
              <p className="text-sm font-medium">Calendars for {ROMAN[year]} {programmeShort(programme.name)}, {academicYear}</p>
              {mine.length === 0 && <p className="text-sm text-muted-foreground">No calendar yet. Add the first one, then tick the departments that follow it.</p>}
              {mine.map((c) => {
                const followers = c.courseIds.map((id) => departments!.find((d) => d.courseId === id)).filter((d): d is DeptRow => !!d);
                const complete = c.semesters.every((s) => resolveSemester(s, c.year).ok);
                const behind = followers.filter(outOfStep);
                return (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                    <div className="text-sm">
                      <p className="font-medium">{ROMAN[c.year]} {programmeShort(c.programme)}, {c.academicYear}{c.batch ? ` (${c.batch} batch)` : ""}{c.refNo ? ` · ${c.refNo}` : ""}</p>
                      {c.revision && (
                        <p className="text-xs text-amber-800 dark:text-amber-300">
                          <span className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase dark:bg-amber-900/40">Revised</span>
                          {c.revision.reason}{c.revision.revisedAt ? ` (${dmy(c.revision.revisedAt.slice(0, 10))})` : ""} - students see the revised calendar; the original is kept.
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">{followers.length ? followers.map((d) => d.department).join(", ") : "No department follows it yet"}</p>
                      <p className={cn("text-xs", complete && behind.length === 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                        {!complete ? "Choose the semester dates in the calendar." : behind.length ? `Semester dates not saved yet for ${behind.length} department${behind.length === 1 ? "" : "s"}.` : "Semester dates saved for every department."}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canEdit && complete && behind.length > 0 && <Button size="sm" loading={busy === `cal-${c.id}`} onClick={() => void apply(c.id, behind.map((d) => d.courseId), `cal-${c.id}`)}>Save Semester Dates</Button>}
                      <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "calendar", id: c.id })}><Pencil className="mr-1 h-3.5 w-3.5" />{canEdit ? "Edit" : "View"}</Button>
                      {canEdit && c.revision && <Button size="sm" variant="outline" onClick={() => void removeRevision(c)}>Remove Revision</Button>}
                      {canEdit && <Button size="sm" variant="ghost" aria-label="Delete calendar" onClick={() => void remove(c)}><Trash2 className="h-4 w-4" /></Button>}
                    </div>
                  </div>
                );
              })}
              {canEdit && <Button onClick={() => setOpen({ kind: "calendar", id: "new" })}><Plus className="mr-1 h-4 w-4" />New Calendar</Button>}
            </div>

            <div className="space-y-2 border-t pt-4">
              <p className="text-sm font-medium">Departments</p>
              {departments!.length === 0 && <p className="text-sm text-muted-foreground">No department of this year has timings yet. Set them on Semester Timings first.</p>}
              {departments!.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr><th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium">Calendar</th><th className="px-3 py-2 font-medium">Semester Dates Saved</th><th className="px-3 py-2 font-medium">Status</th>{canEdit && <th className="px-3 py-2" />}</tr>
                    </thead>
                    <tbody className="divide-y">
                      {departments!.map((d) => {
                        const cal = followedBy(d.courseId);
                        const rows = status(d);
                        const behind = outOfStep(d);
                        const sems = rows.length ? rows : [2 * year - 1, 2 * year].map((n) => ({ semester: n, saved: d.semesters.find((x) => x.semester === n), says: null, error: "", state: null }));
                        return (
                          <tr key={d.courseId} className="align-top">
                            <td className="px-3 py-2 font-medium">{d.department}</td>
                            <td className="px-3 py-2 text-xs">{cal ? (cal.courseIds.length === 1 ? "Own calendar" : `Shared with ${cal.courseIds.length - 1} other${cal.courseIds.length === 2 ? "" : "s"}`) : <span className="text-muted-foreground">None</span>}</td>
                            <td className="space-y-0.5 px-3 py-2 text-xs tabular-nums">
                              {sems.map((x) => <p key={x.semester}><span className="font-medium">Sem {semLabel(x.semester, cal?.year)}:</span> {x.saved ? fmt(x.saved) : <span className="text-muted-foreground">Not set</span>}</p>)}
                            </td>
                            <td className={cn("px-3 py-2 text-xs font-medium", cal && rows.length > 0 && rows.every((x) => x.state === "SAME") ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                              {!cal ? "No calendar" : rows.some((x) => x.error) ? "Dates not chosen" : behind ? "Differs from calendar" : "Same as calendar"}
                            </td>
                            {canEdit && (
                              <td className="space-x-2 whitespace-nowrap px-3 py-2 text-right">
                                {cal && behind && rows.every((x) => x.says) && <Button size="sm" loading={busy === `dept-${d.courseId}`} onClick={() => void apply(cal.id, [d.courseId], `dept-${d.courseId}`)}>Save Dates</Button>}
                                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "department", courseId: d.courseId })}>{cal?.courseIds.length === 1 ? "Edit Calendar" : "Own Calendar"}</Button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {canEdit && departments!.length > 0 && <p className="text-xs text-muted-foreground">&ldquo;Own Calendar&rdquo; gives one department a calendar of its own; the shared calendar stays as it is for the others.</p>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
