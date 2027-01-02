"use client";

import { useMemo, useState } from "react";
import { Download, GripVertical, Plus, Trash2, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { cn, dmy } from "@/lib/utils";
import {
  ROMAN, autoWeeks, durationLabel, cleanCalendar, refDate, resolveSemester, semesterHeading, semestersOfYear, suggestMap, templateRows, weeksOf,
  type AcademicCalendar, type CalendarRow, type CalendarSemester, type DateRef, type MapKey, programmeShort } from "@/lib/college/academicCalendar";
import { parseAcademicYearStart } from "@/lib/college/academicSession";
import type { SemesterDates } from "@/lib/college/semesterDates";
import { downloadAcademicCalendarPdf } from "@/lib/pdf/downloadAcademicCalendar";
import { CalendarImport } from "@/components/semester/CalendarImport";
import type { ImportedSemester } from "@/lib/college/academicCalendarImport";
import { semLabel } from "@/lib/academic/format";

// The calendar form (Semester Changeover > Academic Calendar and Semester Configuration): the printed calendar's rows per
// semester (Description, From, To, Duration - worked out from the dates, editable), then WHERE the four semester dates
// come from (pick a row's From / To), and - for a whole year - which departments follow it. Saved to
// api/college/semester-changeover/calendar; "apply" writes the semester dates through the same rules as Semester Dates.

export interface DeptRow { courseId: string; timingId: string; department: string; semesters: SemesterDates[] }
export const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? "Unable to load. Try again.");
  return d;
}

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
const MAP_FIELDS: { key: MapKey; label: string; blank?: string }[] = [
  { key: "start", label: "Semester Start" },
  { key: "classWorkStart", label: "Class-Work Start", blank: "Same as Semester Start" },
  { key: "classWorkEnd", label: "Class-Work End", blank: "Same as Semester End" },
  { key: "end", label: "Semester End" },
];

function blankSemesters(year: number, programme: string): CalendarSemester[] {
  return semestersOfYear(year).map((n) => {
    const rows = templateRows(n, year, programmeShort(programme)).map((r) => ({ ...r, id: newId() }));
    return { semester: n, rows, map: suggestMap(rows) };
  });
}

interface Props {
  programme: { catalogId: string; name: string };
  year: number;
  academicYear: string;
  /** The calendar being edited; null = a new one. */
  initial: AcademicCalendar | null;
  mode: "year" | "department";
  /** Departments with timings for the year. */
  departments: DeptRow[];
  /** Calendars of the same programme + academic year + year of study (to say who follows what). */
  siblings: AcademicCalendar[];
  /** Department mode: the department this calendar is for. */
  fixedCourseId?: string;
  canEdit: boolean;
  onSaved: () => void;
  onCancel?: () => void;
}

export function CalendarEditor({ programme, year, academicYear, initial, mode, departments, siblings, fixedCourseId, canEdit, onSaved, onCancel }: Props) {
  const startYear = parseAcademicYearStart(academicYear) ?? new Date().getFullYear();
  // A calendar that has been revised opens on the REVISED calendar (the one in use); the switch below loads the original.
  const [loaded, setLoaded] = useState<"ORIGINAL" | "REVISED">(initial?.revision ? "REVISED" : "ORIGINAL");
  const copySems = (l: CalendarSemester[]) => l.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r })), map: { ...s.map } }));
  const [batch, setBatch] = useState(initial?.batch ?? String(startYear - (year - 1)));
  const [refNo, setRefNo] = useState(initial?.revision?.refNo ?? initial?.refNo ?? "");
  const [issuedOn, setIssuedOn] = useState(initial?.revision?.issuedOn ?? initial?.issuedOn ?? "");
  const [sems, setSems] = useState<CalendarSemester[]>(() => (initial ? copySems(initial.revision?.semesters ?? initial.semesters) : blankSemesters(year, programme.name)));
  // Saving: the original calendar, or the revised one kept beside it (an existing calendar only).
  const [saveAs, setSaveAs] = useState<"ORIGINAL" | "REVISED">("REVISED");
  const [reason, setReason] = useState(initial?.revision?.reason ?? "");
  const [followers, setFollowers] = useState<Set<string>>(() => new Set(initial?.courseIds ?? (mode === "department" && fixedCourseId ? [fixedCourseId] : departments.map((d) => d.courseId))));
  const [confirm, setConfirm] = useState(false);
  const [applyNow, setApplyNow] = useState(false);
  const [busy, setBusy] = useState(false);

  const deptName = (id: string) => departments.find((d) => d.courseId === id)?.department ?? "Department";
  // Department mode saves in place only when this department is the calendar's only follower; otherwise it gets its own copy.
  const inPlace = mode === "year" ? !!initial : !!initial && initial.courseIds.length === 1 && initial.courseIds[0] === fixedCourseId;
  const sharedWith = mode === "department" && initial && !inPlace ? initial.courseIds.filter((c) => c !== fixedCourseId).length : 0;

  const setSem = (n: number, f: (s: CalendarSemester) => CalendarSemester) => setSems((all) => all.map((s) => (s.semester === n ? f(s) : s)));
  const setRow = (n: number, id: string, patch: Partial<CalendarRow>) => setSem(n, (s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  // Drag and drop: the grip of a row is dragged onto another row of the same semester; it takes that row's place.
  const [drag, setDrag] = useState<{ sem: number; id: string } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const moveRow = (n: number, fromId: string, toId: string) => setSem(n, (s) => {
    const from = s.rows.findIndex((r) => r.id === fromId);
    const to = s.rows.findIndex((r) => r.id === toId);
    if (from < 0 || to < 0 || from === to) return s;
    const rows = [...s.rows];
    const [moved] = rows.splice(from, 1);
    rows.splice(to, 0, moved);
    return { ...s, rows };
  });
  const addRow = (n: number) => setSem(n, (s) => ({ ...s, rows: [...s.rows, { id: newId(), kind: "OTHER", description: "", from: "", to: "" }] }));
  const delRow = (n: number, id: string) => setSem(n, (s) => ({
    ...s, rows: s.rows.filter((r) => r.id !== id),
    // A mapping that pointed at the deleted row is cleared, never left pointing at nothing.
    map: Object.fromEntries(Object.entries(s.map).filter(([, ref]) => !(ref && "rowId" in ref && ref.rowId === id))),
  }));
  // Import: the file's rows replace those of its semesters (on screen only); the dates are suggested again from them.
  const applyImport = (imported: ImportedSemester[]) => setSems((all) => all.map((s) => {
    const hit = imported.find((i) => i.semester === s.semester);
    if (!hit) return s;
    const rows = hit.rows.map((r) => ({ ...r, id: newId() }));
    return { ...s, rows, map: suggestMap(rows) };
  }));
  const setMap = (n: number, key: MapKey, ref: DateRef | undefined) => setSem(n, (s) => {
    const map = { ...s.map };
    if (ref) map[key] = ref; else delete map[key];
    return { ...s, map };
  });

  // A revised calendar can only be made from a calendar that is saved and edited in place.
  const canRevise = inPlace && !!initial;
  const asRevised = canRevise && saveAs === "REVISED";
  // Switch which saved calendar is on screen (the original, or the revised one). Unsaved edits on screen are replaced.
  function loadVersion(v: "ORIGINAL" | "REVISED") {
    if (!initial || v === loaded) return;
    if (!window.confirm("Load the other calendar? Changes you have not saved will be lost.")) return;
    const src = v === "REVISED" && initial.revision ? initial.revision : initial;
    setSems(copySems(src.semesters)); setRefNo(src.refNo ?? ""); setIssuedOn(src.issuedOn ?? ""); setLoaded(v);
  }

  const body = () => ({
    ...(inPlace && initial ? { id: initial.id, rev: initial.rev } : {}),
    catalogId: programme.catalogId, programme: programme.name, academicYear, year, batch, refNo, issuedOn,
    semesters: sems, courseIds: mode === "department" && fixedCourseId ? [fixedCourseId] : [...followers],
    ...(asRevised ? { saveAs: "REVISED", reason } : {}),
  });

  async function save() {
    if (asRevised && !reason.trim()) { toast({ variant: "destructive", title: "Enter the reason for the revision (for example: Mid Exams postponed)." }); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/college/semester-changeover/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()) });
      const d = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !d.id) { toast({ variant: "destructive", title: d.error ?? "Unable to save the calendar." }); return; }
      toast({ variant: "success", title: asRevised ? "Revised academic calendar saved. The original is unchanged." : "Academic calendar saved." });
      if (applyNow && !asRevised) {
        const ap = await fetch("/api/college/semester-changeover/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", calendarId: d.id, courseIds: body().courseIds }) });
        const a = (await ap.json().catch(() => ({}))) as { updated?: string[]; unchanged?: string[]; error?: string };
        if (!ap.ok) toast({ variant: "destructive", title: "Calendar saved. Semester dates not applied.", description: a.error });
        else toast({ variant: "success", title: `Semester dates saved for ${a.updated?.length ?? 0} departments.`, description: a.unchanged?.length ? `${a.unchanged.length} already had the same dates.` : undefined });
      }
      setConfirm(false);
      onSaved();
    } catch { toast({ variant: "destructive", title: "Unable to save the calendar. Check the connection and try again." }); }
    finally { setBusy(false); }
  }

  async function pdf() {
    const read = cleanCalendar(body());
    if (!read.ok) { toast({ variant: "destructive", title: read.error }); return; }
    try { await downloadAcademicCalendarPdf(read.calendar, mode === "department" ? deptName(fixedCourseId ?? "") : undefined); }
    catch { toast({ variant: "destructive", title: "Unable to create the PDF. Try again." }); }
  }

  const followsElsewhere = useMemo(() => {
    const m = new Map<string, true>();
    for (const c of siblings) if (c.id !== initial?.id) for (const id of c.courseIds) m.set(id, true);
    return m;
  }, [siblings, initial]);

  const refValue = (ref?: DateRef) => (!ref ? "" : "date" in ref ? "manual" : `${ref.rowId}|${ref.edge}`);

  function mapping(s: CalendarSemester) {
    const result = resolveSemester(s, year);
    const half = s.rows.filter((r) => r.description || r.from);
    return (
      <div className="space-y-2 rounded-md border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">Semester {semLabel(s.semester, year)} Dates (from this calendar)</p>
          {canEdit && <Button type="button" variant="outline" size="sm" onClick={() => setSem(s.semester, (x) => ({ ...x, map: suggestMap(x.rows) }))}><ListChecks className="mr-1 h-3.5 w-3.5" />Auto-Select</Button>}
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {MAP_FIELDS.map((f) => {
            const ref = s.map[f.key];
            return (
              <div key={f.key} className="space-y-1">
                <Label className="text-xs">{f.label}</Label>
                <div className="flex gap-2">
                  <select className={selectClass} disabled={!canEdit} value={refValue(ref)} onChange={(e) => {
                    const v = e.target.value;
                    if (!v) setMap(s.semester, f.key, undefined);
                    else if (v === "manual") setMap(s.semester, f.key, { date: "" });
                    else { const [rowId, edge] = v.split("|"); setMap(s.semester, f.key, { rowId, edge: edge as "from" | "to" }); }
                  }}>
                    <option value="">{f.blank ?? "Select a description"}</option>
                    {half.flatMap((r) => (["from", "to"] as const).filter((e) => e === "from" || r.to || (ref && "rowId" in ref && ref.rowId === r.id && ref.edge === e))
                      .map((e) => <option key={`${r.id}|${e}`} value={`${r.id}|${e}`}>{r.description || "(no description)"} - {e === "from" ? "From" : "To"}{(e === "from" ? r.from : r.to) ? ` (${dmy(e === "from" ? r.from : r.to)})` : ""}</option>))}
                    <option value="manual">Enter a date</option>
                  </select>
                  {ref && "date" in ref
                    ? <Input type="date" className="w-40" disabled={!canEdit} value={ref.date} onChange={(e) => setMap(s.semester, f.key, { date: e.target.value })} />
                    : <span className="w-24 shrink-0 self-center text-xs tabular-nums text-muted-foreground">{refDate(s.rows, ref) ? dmy(refDate(s.rows, ref)) : f.blank && !ref ? "-" : "Not set"}</span>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Class-Work Extended To (Optional)</Label>
          <Input type="date" className="w-40" disabled={!canEdit} value={s.classWorkExtendedTo ?? ""} onChange={(e) => setSem(s.semester, (x) => ({ ...x, classWorkExtendedTo: e.target.value }))} />
          <p className="text-xs text-muted-foreground">Class work, timetables and attendance run until this date instead of the Class-Work End.</p>
        </div>
        <p className={cn("text-xs", result.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
          {result.ok ? `Semester ${dmy(result.dates.start)} to ${dmy(result.dates.end)}; class work ${dmy(result.dates.classWorkStart)} to ${dmy(result.dates.classWorkEnd)}${result.dates.classWorkPlannedEnd ? ` (extended from ${dmy(result.dates.classWorkPlannedEnd)})` : ""}.` : result.error}
        </p>
      </div>
    );
  }

  const heading = { year, programme: programme.name, batch };
  return (
    <div className="space-y-5">
      {initial?.revision && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2 text-xs">
          <span className="font-medium">Showing the {loaded === "REVISED" ? "revised" : "original"} calendar.</span>
          <button type="button" className="text-primary underline" onClick={() => loadVersion(loaded === "REVISED" ? "ORIGINAL" : "REVISED")}>
            Load the {loaded === "REVISED" ? "original" : "revised"} calendar
          </button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1"><Label className="text-xs">Admitted Batch</Label><Input value={batch} disabled={!canEdit} maxLength={40} onChange={(e) => setBatch(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Reference No.</Label><Input value={refNo} disabled={!canEdit} maxLength={60} placeholder="VIT/AS/ACD//2026" onChange={(e) => setRefNo(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Calendar Date</Label><Input type="date" value={issuedOn} disabled={!canEdit} onChange={(e) => setIssuedOn(e.target.value)} /></div>
      </div>
      {canEdit && <CalendarImport year={year} programme={programme.name} academicYear={academicYear} current={sems} onApply={applyImport} />}

      {sharedWith > 0 && <p className="rounded-md border border-amber-300/60 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">This department follows a calendar shared with {sharedWith} other department{sharedWith === 1 ? "" : "s"}. Saving gives this department its own copy; the shared calendar stays as it is.</p>}

      {sems.map((s) => (
        <div key={s.semester} className="space-y-2">
          <p className="text-sm font-semibold">{semesterHeading(heading, s.semester)}</p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>{canEdit && <th className="w-6" aria-label="Drag to reorder" />}<th className="px-2 py-2 font-medium">Description</th><th className="px-2 py-2 font-medium">From</th><th className="px-2 py-2 font-medium">To</th><th className="px-2 py-2 font-medium">Duration (Weeks)</th>{canEdit && <th className="w-10" />}</tr>
              </thead>
              <tbody className="divide-y">
                {s.rows.map((r) => {
                  const auto = autoWeeks(r.from, r.to);
                  const bad = !!r.to && !!r.from && r.to < r.from;
                  return (
                    <tr key={r.id}
                      className={cn(drag?.id === r.id && "opacity-40", dragOver === r.id && drag?.id !== r.id && "bg-primary/5 outline outline-1 -outline-offset-1 outline-primary")}
                      onDragOver={(e) => { if (drag && drag.sem === s.semester) { e.preventDefault(); setDragOver(r.id); } }}
                      onDrop={(e) => { e.preventDefault(); if (drag && drag.sem === s.semester) moveRow(s.semester, drag.id, r.id); setDrag(null); setDragOver(null); }}>
                      {canEdit && (
                        <td className="w-6 cursor-grab px-1 text-muted-foreground active:cursor-grabbing" title="Drag to reorder" draggable
                          onDragStart={(e) => { setDrag({ sem: s.semester, id: r.id }); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.id); const tr = e.currentTarget.closest("tr"); if (tr) e.dataTransfer.setDragImage(tr, 10, 10); }}
                          onDragEnd={() => { setDrag(null); setDragOver(null); }}>
                          <GripVertical className="h-4 w-4" aria-hidden />
                        </td>
                      )}
                      <td className="px-2 py-1.5"><Input value={r.description} disabled={!canEdit} maxLength={120} onChange={(e) => setRow(s.semester, r.id, { description: e.target.value })} /></td>
                      <td className="px-2 py-1.5"><Input type="date" value={r.from} max={r.to || undefined} disabled={!canEdit} onChange={(e) => setRow(s.semester, r.id, { from: e.target.value })} /></td>
                      <td className="px-2 py-1.5"><Input type="date" value={r.to} min={r.from || undefined} disabled={!canEdit} aria-invalid={bad} className={bad ? "border-destructive" : ""} onChange={(e) => setRow(s.semester, r.id, { to: e.target.value })} /></td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-1">
                          <Input type="number" min={1} max={104} className="w-20" disabled={!canEdit || !r.to} value={r.weeks ?? ""} placeholder={auto ? durationLabel(r) : "-"}
                            onChange={(e) => setRow(s.semester, r.id, { weeks: e.target.value === "" ? undefined : Number(e.target.value) })} />
                          <span className="text-[11px] text-muted-foreground">{r.weeks ? "edited" : weeksOf(r) ? "auto" : ""}</span>
                        </div>
                      </td>
                      {canEdit && <td className="px-1"><Button type="button" variant="ghost" size="icon" aria-label="Delete row" onClick={() => delRow(s.semester, r.id)}><Trash2 className="h-4 w-4" /></Button></td>}
                    </tr>
                  );
                })}
                {s.rows.length === 0 && <tr><td colSpan={7}className="px-3 py-3 text-sm text-muted-foreground">No rows yet.</td></tr>}
              </tbody>
            </table>
          </div>
          {canEdit && <Button type="button" variant="outline" size="sm" onClick={() => addRow(s.semester)}><Plus className="mr-1 h-3.5 w-3.5" />Add Row</Button>}
          {mapping(s)}
        </div>
      ))}

      {mode === "year" && (
        <div className="space-y-2 border-t pt-4">
          <p className="text-sm font-medium">Departments That Follow This Calendar</p>
          <p className="text-xs text-muted-foreground">{ROMAN[year]} {programmeShort(programme.name)}, academic year {academicYear}. A department follows one calendar for the year; ticking it here moves it off any other.</p>
          {departments.length === 0 && <p className="text-sm text-muted-foreground">No department has timings for this year yet. Set them on Semester Timings first.</p>}
          <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {departments.map((d) => (
              <label key={d.courseId} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                <input type="checkbox" disabled={!canEdit} checked={followers.has(d.courseId)} onChange={(e) => setFollowers((f) => { const n = new Set(f); if (e.target.checked) n.add(d.courseId); else n.delete(d.courseId); return n; })} />
                <span className="flex-1">{d.department}</span>
                {followsElsewhere.has(d.courseId) && <span className="text-[11px] text-amber-700 dark:text-amber-300">on another calendar</span>}
              </label>
            ))}
          </div>
          {canEdit && departments.length > 0 && (
            <div className="flex gap-3 text-xs">
              <button type="button" className="text-primary underline" onClick={() => setFollowers(new Set(departments.map((d) => d.courseId)))}>Tick all</button>
              <button type="button" className="text-primary underline" onClick={() => setFollowers(new Set())}>Untick all</button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t pt-4">
        {canEdit && <Button onClick={() => { setApplyNow(false); setConfirm(true); }}>Save Calendar</Button>}
        <Button variant="outline" onClick={() => void pdf()}><Download className="mr-1 h-4 w-4" />Download PDF</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Close</Button>}
      </div>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save the Academic Calendar?</DialogTitle>
            <DialogDescription>
              {ROMAN[year]} {programmeShort(programme.name)}, academic year {academicYear}. {mode === "department" ? `${deptName(fixedCourseId ?? "")} will follow it.` : `${followers.size} department${followers.size === 1 ? "" : "s"} will follow it.`}
            </DialogDescription>
          </DialogHeader>
          {canRevise && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p className="font-medium">Save this as</p>
              <label className="flex items-start gap-2">
                <input type="radio" name="saveAs" className="mt-1" checked={saveAs === "REVISED"} onChange={() => setSaveAs("REVISED")} />
                <span><span className="font-medium">Revised calendar</span> - for postponed exams and other changes. The original calendar is not touched; students see the revised one, and HODs and faculty can see both.</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="saveAs" className="mt-1" checked={saveAs === "ORIGINAL"} onChange={() => setSaveAs("ORIGINAL")} />
                <span><span className="font-medium">Original calendar</span> - replaces the original{initial?.revision ? "; the revised calendar stays as it is" : ""}.</span>
              </label>
              {saveAs === "REVISED" && (
                <div className="space-y-1 pt-1">
                  <Label className="text-xs">Reason for the revision</Label>
                  <Input value={reason} maxLength={300} placeholder="Mid Exams postponed due to ..." onChange={(e) => setReason(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">Shown with the revised calendar. Semester dates already saved for the departments are not changed.</p>
                </div>
              )}
            </div>
          )}
          {!asRevised && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={applyNow} onChange={(e) => setApplyNow(e.target.checked)} />
              <span>Also save the semester dates for {mode === "department" ? "this department" : "these departments"} now. Attendance posting, timetables and teaching load follow these dates.</span>
            </label>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setConfirm(false)}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
