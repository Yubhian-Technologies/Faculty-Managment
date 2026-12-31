"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import type { OptionRow } from "@/lib/subjectFeedback/server";
import type { FeedbackForm, FeedbackFormKind } from "@/types/subjectFeedback";
import { addDaysIso, fbApi, romanYear, todayIST } from "./client";

// Open a feedback form. HOD / FACULTY: tick subject + sections (one open form per subject + section). COLLEGE
// (Principal / VP): pick courses / years / departments - every subject taught now that matches.
export function OpenFeedbackForm({ kind, onDone }: { kind: FeedbackFormKind; onDone?: () => void }) {
  const qc = useQueryClient();
  const opts = useQuery({ queryKey: ["fb-options", kind], queryFn: () => fbApi<{ rows: OptionRow[] }>(`/api/college/subject-feedback/options?kind=${kind}`) });
  const rows = useMemo(() => opts.data?.rows ?? [], [opts.data]);
  const [title, setTitle] = useState("");
  const [anonymous, setAnonymous] = useState(true);
  const [opensOn, setOpensOn] = useState(todayIST());
  const [closesOn, setClosesOn] = useState(addDaysIso(todayIST(), 7));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [courses, setCourses] = useState<Set<string>>(new Set());
  const [years, setYears] = useState<Set<number>>(new Set());
  const [depts, setDepts] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // HOD / FACULTY: Department -> Year -> Section filters, then the matching subjects with their sections. A filter
  // with one choice is pre-picked; subjects show once a department and year are chosen.
  const allDepts = useMemo(() => [...new Set(rows.map((r) => r.department))].sort(), [rows]);
  const [fDept, setFDept] = useState("");
  const [fYear, setFYear] = useState("");
  const [fSection, setFSection] = useState("ALL");
  const dept = fDept || (allDepts.length === 1 ? allDepts[0] : "");
  const yearChoices = [...new Set(rows.filter((r) => r.department === dept).map((r) => r.year))].sort((a, b) => a - b);
  const year = fYear || (yearChoices.length === 1 ? String(yearChoices[0]) : "");
  const sectionChoices = [...new Set(rows.filter((r) => r.department === dept && String(r.year) === year).map((r) => r.sectionName))].sort();
  const shownRows = useMemo(
    () => (dept && year ? rows.filter((r) => r.department === dept && String(r.year) === year && (fSection === "ALL" || r.sectionName === fSection)) : []),
    [rows, dept, year, fSection],
  );
  const bySubject = useMemo(() => {
    const m = new Map<string, OptionRow[]>();
    for (const r of shownRows) { const k = `${r.subjectId}|${r.department}|${r.year}`; m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.values()].sort((a, b) => a[0].subjectName.localeCompare(b[0].subjectName));
  }, [shownRows]);
  const selectable = shownRows.filter((r) => !r.busy);
  const allShownPicked = selectable.length > 0 && selectable.every((r) => picked.has(r.assignmentId));
  // COLLEGE: what the filters match.
  const matching = rows.filter((r) => !r.busy && (!courses.size || courses.has(r.courseId)) && (!years.size || years.has(r.year)) && (!depts.size || depts.has(r.department)));
  const courseOpts = [...new Map(rows.map((r) => [r.courseId, r.courseName || r.courseId])).entries()];
  const yearOpts = [...new Set(rows.map((r) => r.year))].sort((a, b) => a - b);
  const deptOpts = [...new Set(rows.map((r) => r.department))].sort();
  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); apply(n); };

  const count = kind === "COLLEGE" ? matching.length : picked.size;
  const submit = async () => {
    setBusy(true);
    try {
      const body = { kind, title, anonymous, opensOn, closesOn, ...(kind === "COLLEGE" ? { courseIds: [...courses], years: [...years], departments: [...depts] } : { assignmentIds: [...picked] }) };
      const r = await fbApi<{ form: FeedbackForm }>("/api/college/subject-feedback/forms", "POST", body);
      toast({ title: `Feedback opened for ${r.form.targets.length} subject${r.form.targets.length === 1 ? "" : "s"}. Students have been told.` });
      setPicked(new Set()); setTitle("");
      await qc.invalidateQueries({ queryKey: ["fb-options"] });
      await qc.invalidateQueries({ queryKey: ["fb-results"] });
      onDone?.();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };

  const chip = (on: boolean, label: string, click: () => void, key: string) => (
    <button key={key} type="button" onClick={click} className={cn("rounded-full border px-3 py-1 text-xs font-medium", on ? "border-foreground bg-foreground text-background" : "bg-card")}>{label}</button>
  );

  return (
    <Card><CardContent className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-3"><Label htmlFor="fb-title">Title</Label>
          <Input id="fb-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={kind === "COLLEGE" ? "e.g. End of Semester Feedback 2026-27" : "e.g. Mid 1 Feedback"} /></div>
        <div className="space-y-1.5"><Label htmlFor="fb-open">Opens On</Label><Input id="fb-open" type="date" value={opensOn} max={closesOn || undefined} onChange={(e) => setOpensOn(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="fb-close">Closes On</Label><Input id="fb-close" type="date" value={closesOn} min={opensOn || undefined} onChange={(e) => setClosesOn(e.target.value)} /></div>
      </div>

      <div className="space-y-2">
        <Label>Students&apos; Names</Label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([true, false] as const).map((a) => (
            <button key={String(a)} type="button" onClick={() => setAnonymous(a)}
              className={cn("flex items-start gap-2 rounded-lg border p-3 text-left text-sm", anonymous === a ? "border-primary bg-primary/5" : "bg-card")}>
              {a ? <EyeOff className="mt-0.5 h-4 w-4 shrink-0" /> : <UserRound className="mt-0.5 h-4 w-4 shrink-0" />}
              <span><span className="font-medium">{a ? "Anonymous" : "Named"}</span><span className="block text-xs text-muted-foreground">{a
                ? "Nobody sees who gave which answer - only the figures and comments. Shown once at least 5 students answer."
                : "The faculty sees each student's name and Regd. No with their answers."}</span></span>
            </button>
          ))}
        </div>
      </div>

      {opts.isLoading ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{kind === "FACULTY" ? "You have no subjects being taught now." : "No subjects are being taught now."}</p>
      ) : kind === "COLLEGE" ? (
        <div className="space-y-3">
          <div className="space-y-1.5"><Label>Course</Label><div className="flex flex-wrap gap-2">{courseOpts.map(([id, name]) => chip(courses.has(id), name, () => toggle(courses, id, setCourses), id))}</div></div>
          <div className="space-y-1.5"><Label>Year</Label><div className="flex flex-wrap gap-2">{yearOpts.map((y) => chip(years.has(y), `${romanYear(y)} Year`, () => toggle(years, y, setYears), String(y)))}</div></div>
          <div className="space-y-1.5"><Label>Department</Label><div className="flex flex-wrap gap-2">{deptOpts.map((d) => chip(depts.has(d), d, () => toggle(depts, d, setDepts), d))}</div></div>
          <p className="text-sm text-muted-foreground">{matching.length} subject + section{matching.length === 1 ? "" : "s"} will be included (none picked = all). Ones that already have an open form are left out.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5"><Label htmlFor="fb-dept">Department</Label>
              <select id="fb-dept" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={dept} onChange={(e) => { setFDept(e.target.value); setFYear(""); setFSection("ALL"); }}>
                <option value="">Select a department</option>
                {allDepts.map((d) => <option key={d} value={d}>{d}</option>)}
              </select></div>
            <div className="space-y-1.5"><Label htmlFor="fb-year">Year</Label>
              <select id="fb-year" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={year} disabled={!dept} onChange={(e) => { setFYear(e.target.value); setFSection("ALL"); }}>
                <option value="">{dept ? "Select a year" : "Select a department first"}</option>
                {yearChoices.map((y) => <option key={y} value={String(y)}>{romanYear(y)} Year</option>)}
              </select></div>
            <div className="space-y-1.5"><Label htmlFor="fb-section">Section</Label>
              <select id="fb-section" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={fSection} disabled={!year} onChange={(e) => setFSection(e.target.value)}>
                <option value="ALL">All Sections</option>
                {sectionChoices.map((x) => <option key={x} value={x}>{x}</option>)}
              </select></div>
          </div>
          {picked.size > 0 && <p className="text-xs text-muted-foreground">{picked.size} subject + section{picked.size === 1 ? "" : "s"} selected (selections stay when you change the filters).</p>}
          {!(dept && year) ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Select the department and year to see their subjects.</p>
          ) : bySubject.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No subjects are being taught there now.</p>
          ) : <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>Subjects and Sections ({bySubject.length})</Label>
            {selectable.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => setPicked((p) => { const n = new Set(p); for (const r of selectable) { if (allShownPicked) n.delete(r.assignmentId); else n.add(r.assignmentId); } return n; })}>{allShownPicked ? "Clear Shown" : "Select All Shown"}</Button>}
          </div>
          <div className="divide-y rounded-lg border">
            {bySubject.map((group) => {
              const g = group[0];
              return (
                <div key={`${g.subjectId}|${g.department}|${g.year}`} className="space-y-2 p-3">
                  <p className="text-sm font-medium break-words">{g.subjectName}{g.subjectCode ? <span className="text-muted-foreground"> ({g.subjectCode})</span> : null}</p>
                  <div className="flex flex-wrap gap-2">
                    {group.map((r) => (
                      <label key={r.assignmentId} className={cn("flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs", r.busy && "opacity-50")} title={r.busy ? "A feedback form is already open for this" : undefined}>
                        <input type="checkbox" disabled={r.busy} checked={picked.has(r.assignmentId)} onChange={() => toggle(picked, r.assignmentId, setPicked)} />
                        <span><span className="font-medium">{r.sectionName}</span>{kind === "HOD" ? <span className="text-muted-foreground"> · {r.facultyName}</span> : null}{r.busy ? " · Open" : ""}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          </>}
        </div>
      )}

      <Button onClick={submit} disabled={busy || count === 0 || title.trim().length < 3}>Open Feedback{count ? ` (${count})` : ""}</Button>
    </CardContent></Card>
  );
}
