"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import { semesterLabel, type SemesterDates } from "@/lib/college/semesterDates";
import { firstSemesterOfYear } from "@/lib/college/courseYears";

// Semester Changeover > Semester Dates: one programme + year, every department's course-year at once. Pick the
// semester, set its four dates (Semester Start, Class-Work Start, Class-Work End, Semester End), tick the
// departments, apply. Route: api/college/semester-changeover/dates. Principal / College Admin save; others view.

interface Programme { catalogId: string; name: string; years: number[] }
interface Row { courseId: string; timingId: string; department: string; semesters: SemesterDates[] }
type Form = { start: string; classWorkStart: string; classWorkEnd: string; end: string };
const EMPTY: Form = { start: "", classWorkStart: "", classWorkEnd: "", end: "" };
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? "Unable to load. Try again.");
  return d;
}
/** The value most departments already have (so the form starts from the college's usual dates). */
function mostCommon(values: string[]): string {
  const n = new Map<string, number>();
  for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}
function formFor(rows: Row[], semester: number): Form {
  const all = rows.flatMap((r) => r.semesters).filter((s) => s.semester === semester);
  return {
    start: mostCommon(all.map((s) => s.start)), classWorkStart: mostCommon(all.map((s) => s.classWorkStart)),
    classWorkEnd: mostCommon(all.map((s) => s.classWorkEnd)), end: mostCommon(all.map((s) => s.end)),
  };
}
const fourDates = (s: Pick<SemesterDates, "start" | "classWorkStart" | "classWorkEnd" | "end">) =>
  s.classWorkStart === s.start && s.classWorkEnd === s.end
    ? `${dmy(s.start)} to ${dmy(s.end)}`
    : `${dmy(s.start)} to ${dmy(s.end)} (class work ${dmy(s.classWorkStart)} to ${dmy(s.classWorkEnd)})`;

export function ChangeoverDates({ canEdit }: { canEdit: boolean }) {
  const [programmes, setProgrammes] = useState<Programme[] | null>(null);
  const [catalogId, setCatalogId] = useState("");
  const [year, setYear] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [semester, setSemester] = useState(0);
  const [f, setF] = useState<Form>(EMPTY);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    getJson<{ programmes: Programme[] }>("/api/college/semester-changeover/dates")
      .then((d) => { setProgrammes(d.programmes); if (d.programmes.length === 1) setCatalogId(d.programmes[0].catalogId); })
      .catch((e: Error) => { setProgrammes([]); toast({ variant: "destructive", title: e.message }); });
  }, []);

  useEffect(() => {
    if (!catalogId || !year) return;
    let live = true;
    getJson<{ rows: Row[] }>(`/api/college/semester-changeover/dates?catalogId=${encodeURIComponent(catalogId)}&year=${year}`)
      .then((d) => {
        if (!live) return;
        setRows(d.rows);
        setTicked(new Set(d.rows.map((r) => r.courseId)));
        // The semester running today, else the next one to start, else the first of the year.
        const t = today();
        const all = d.rows.flatMap((r) => r.semesters);
        const pick = all.find((s) => s.start <= t && t <= s.end)?.semester
          ?? [...all].filter((s) => s.start > t).sort((a, b) => a.start.localeCompare(b.start))[0]?.semester
          ?? Math.min(...all.map((s) => s.semester));
        // No semester set up yet for this year: start at its first semester (Year 2 -> Semester 3).
        const n = Number.isFinite(pick) ? pick : firstSemesterOfYear(year);
        setSemester(n);
        setF(formFor(d.rows, n));
      })
      .catch((e: Error) => { if (live) toast({ variant: "destructive", title: e.message }); });
    return () => { live = false; };
  }, [catalogId, year, tick]);

  const programme = programmes?.find((p) => p.catalogId === catalogId);
  // Every semester already set up, plus the one after the last (to add the next semester).
  const semesterChoices = useMemo(() => {
    const set = new Set((rows ?? []).flatMap((r) => r.semesters.map((s) => s.semester)));
    // None yet: the year's first semester, so its dates can be entered here.
    if (set.size) {
      // The next semester is offered only while it still belongs to THIS year (Year I = Semesters 1-2); the next year's
      // semesters are set from that year, never from here.
      const next = Math.max(...set) + 1;
      if (next < firstSemesterOfYear(year + 1)) set.add(next);
    } else if (year) set.add(firstSemesterOfYear(year));
    return [...set].sort((a, b) => a - b);
  }, [rows, year]);
  // What will be saved: blank class-work dates take the semester's own.
  const target = { start: f.start, end: f.end, classWorkStart: f.classWorkStart || f.start, classWorkEnd: f.classWorkEnd || f.end };
  const differs = (r: Row) => {
    const own = r.semesters.find((s) => s.semester === semester);
    return !own || own.start !== target.start || own.classWorkStart !== target.classWorkStart || own.classWorkEnd !== target.classWorkEnd || own.end !== target.end;
  };
  const toApply = (rows ?? []).filter((r) => ticked.has(r.courseId));
  type ReadinessRow = { sectionId: string; section: string; department: string; assignments: number; periods: number };
  // Kept with the selection it was checked for, so changing the programme / year / semester hides it.
  const [checked, setChecked] = useState<{ key: string; rows: ReadinessRow[] } | null>(null);
  const selectionKey = `${catalogId}|${year}|${semester}`;
  const readiness = checked?.key === selectionKey ? checked.rows : null;
  const [checking, setChecking] = useState(false);
  async function checkReadiness() {
    setChecking(true);
    try {
      const d = await getJson<{ readiness: ReadinessRow[] }>(`/api/college/semester-changeover/dates?catalogId=${encodeURIComponent(catalogId)}&year=${year}&semester=${semester}`);
      setChecked({ key: selectionKey, rows: d.readiness });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setChecking(false); }
  }

  async function apply() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/semester-changeover/dates", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ catalogId, year, semester, startDate: f.start, classWorkStart: f.classWorkStart, classWorkEnd: f.classWorkEnd, endDate: f.end, courseIds: toApply.map((r) => r.courseId) }),
      });
      const d = (await res.json().catch(() => ({}))) as { updated?: string[]; error?: string; problems?: string[] };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the dates.", description: d.problems && d.problems.length > 1 ? `${d.problems.length} departments have a problem.` : undefined }); return; }
      toast({ variant: "success", title: `Dates saved for ${d.updated?.length ?? 0} departments.` });
      setConfirm(false); setTick((n) => n + 1);
    } catch { toast({ variant: "destructive", title: "Unable to save the dates. Check the connection and try again." }); }
    finally { setBusy(false); }
  }

  const dateInput = (id: string, label: string, key: keyof Form, hint?: string) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="date" value={f[key]} disabled={!canEdit} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CalendarCheck className="h-4 w-4" />Semester Dates</CardTitle>
        <CardDescription>Set a semester&apos;s dates once for every department of a year. Attendance posting is open from Semester Start to Semester End; the timetable, teaching load and workload run from Class-Work Start to Class-Work End. After the Semester End the semester is kept as history and the next one starts fresh.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[14rem] flex-1 space-y-1 sm:max-w-sm"><Label className="text-xs">Programme</Label>
            <select className={selectClass} value={catalogId} onChange={(e) => { setCatalogId(e.target.value); setYear(0); setRows(null); }}>
              <option value="">{programmes === null ? "Loading..." : "Select a programme"}</option>
              {(programmes ?? []).map((p) => <option key={p.catalogId} value={p.catalogId}>{p.name}</option>)}
            </select>
          </div>
          <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
            <select className={selectClass} value={year || ""} disabled={!programme} onChange={(e) => { setYear(Number(e.target.value)); setRows(null); }}>
              <option value="">Select</option>
              {(programme?.years ?? []).map((y) => <option key={y} value={y}>{ROMAN[y] ?? y} Year</option>)}
            </select>
          </div>
          {rows && semesterChoices.length > 0 && (
            <div className="w-48 space-y-1"><Label className="text-xs">Semester</Label>
              <select className={selectClass} value={semester} onChange={(e) => { const n = Number(e.target.value); setSemester(n); setF(formFor(rows, n)); }}>
                {semesterChoices.map((s) => <option key={s} value={s}>Semester {s} ({semesterLabel(s)})</option>)}
              </select>
            </div>
          )}
        </div>

        {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No department of this year has timings yet. Set them on Semester Timings first.</p>}
        {rows && rows.length > 0 && semester > 0 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {dateInput("sem-start", "Semester Start", "start", "Attendance posting opens.")}
              {dateInput("cw-start", "Class-Work Start", "classWorkStart", "Blank = same as Semester Start.")}
              {dateInput("cw-end", "Class-Work End", "classWorkEnd", "Timetable and teaching load stop after this day. Blank = same as Semester End.")}
              {dateInput("sem-end", "Semester End", "end", "Attendance posting closes; the semester is kept as history.")}
            </div>

            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    {canEdit && <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Tick every department" checked={ticked.size === rows.length} onChange={(e) => setTicked(e.target.checked ? new Set(rows.map((r) => r.courseId)) : new Set())} /></th>}
                    <th className="px-3 py-2 font-medium">Department</th>
                    <th className="px-3 py-2 font-medium">Semester {semester} Now</th>
                    <th className="px-3 py-2 font-medium">After Saving</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => {
                    const own = r.semesters.find((s) => s.semester === semester);
                    const change = differs(r);
                    return (
                      <tr key={r.courseId}>
                        {canEdit && <td className="px-3 py-2"><input type="checkbox" aria-label={`Apply to ${r.department}`} checked={ticked.has(r.courseId)} onChange={(e) => setTicked((t) => { const n = new Set(t); if (e.target.checked) n.add(r.courseId); else n.delete(r.courseId); return n; })} /></td>}
                        <td className="px-3 py-2 font-medium">{r.department}</td>
                        <td className="px-3 py-2 tabular-nums">{own ? fourDates(own) : <span className="text-muted-foreground">Not set</span>}</td>
                        <td className={cn("px-3 py-2 text-xs", change ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{change ? (own ? "Changes" : "Adds") : "Same dates"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {canEdit ? (
              <Button disabled={!toApply.length || !f.start || !f.end} onClick={() => setConfirm(true)}>Apply to {toApply.length} Department{toApply.length === 1 ? "" : "s"}</Button>
            ) : <p className="text-xs text-muted-foreground">The Principal or the College Admin sets these dates.</p>}

            <div className="space-y-2 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">Semester {semester} Readiness</p>
                  <p className="text-xs text-muted-foreground">Each section&apos;s teaching assignments and published timetable for Semester {semester}.</p>
                </div>
                <Button variant="outline" size="sm" loading={checking} onClick={() => void checkReadiness()}>Check Readiness</Button>
              </div>
              {readiness && readiness.length === 0 && <p className="text-sm text-muted-foreground">No sections in this year.</p>}
              {readiness && readiness.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr><th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium">Section</th><th className="px-3 py-2 font-medium">Teaching Assignments</th><th className="px-3 py-2 font-medium">Timetable Periods</th><th className="px-3 py-2 font-medium">Status</th></tr>
                    </thead>
                    <tbody className="divide-y">
                      {readiness.map((r) => {
                        const ready = r.assignments > 0 && r.periods > 0;
                        return (
                          <tr key={r.sectionId}>
                            <td className="px-3 py-2">{r.department}</td>
                            <td className="px-3 py-2 font-medium">{r.section}</td>
                            <td className="px-3 py-2 tabular-nums">{r.assignments}</td>
                            <td className="px-3 py-2 tabular-nums">{r.periods}</td>
                            <td className={cn("px-3 py-2 text-xs font-medium", ready ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                              {ready ? "Ready" : r.assignments === 0 ? "No Subjects Assigned" : "Timetable Not Published"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Save the Semester Dates?</DialogTitle>
              <DialogDescription>
                {programme?.name} {ROMAN[year]} Year, {toApply.length} department{toApply.length === 1 ? "" : "s"}, Semester {semester} ({semesterLabel(semester)}): semester {dmy(target.start)} to {dmy(target.end)}, class work {dmy(target.classWorkStart)} to {dmy(target.classWorkEnd)}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)}>Cancel</Button><Button loading={busy} onClick={() => void apply()}>Save Dates</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
