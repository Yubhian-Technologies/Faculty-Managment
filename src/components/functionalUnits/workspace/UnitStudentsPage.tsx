"use client";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { Download, Plus, X } from "lucide-react";
import type { UnitWork, UnitWorkMark } from "@/types/functionalUnit";
import { fuApi } from "../client";
import { StatCard, UNIT_API, UnitWorkspace, classOf, type WorkspaceCtx } from "./UnitWorkspace";

// Unit Permission + the unit's own attendance of its students (lib/functionalUnits/unitWork.ts). In class those periods
// show "Unit Permission" and count Absent until the unit marks the student Present here; then they count as attended.

const WORK_API = `${UNIT_API}/student-work`;
const PERIODS = Array.from({ length: 10 }, (_, i) => i + 1);
const todayKey = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const periodsText = (p: UnitWork["periods"]) => (p === "ALL" ? "Whole Day" : `Period${p.length > 1 ? "s" : ""} ${p.join(", ")}`);

export function UnitStudentsPage() {
  return (
    <UnitWorkspace
      title="Student Attendance"
      description="Give your students a Unit Permission for the class periods they work at the unit, then take their attendance here. In class those periods count as absent until you mark them present."
    >
      {(ctx) => <Students {...ctx} />}
    </UnitWorkspace>
  );
}

function Students(ctx: WorkspaceCtx) {
  const { unit, units, roster } = ctx;
  // A main unit's head works for its sub-units' students too.
  const unitIds = useMemo(() => [unit.id, ...units.filter((u) => u.parentId === unit.id).map((u) => u.id)], [unit.id, units]);
  const lists = useQueries({
    queries: unitIds.map((id) => ({ queryKey: ["functional-units", "student-work", id], queryFn: () => fuApi<{ works: UnitWork[] }>(`${WORK_API}?unit=${id}`) })),
  });
  const works = lists.flatMap((q) => q.data?.works ?? []).sort((a, b) => b.date.localeCompare(a.date));
  const loading = lists.some((q) => q.isLoading);
  const error = lists.find((q) => q.error)?.error as Error | undefined;
  const students = (roster?.rows ?? []).filter((r) => r.person.kind === "STUDENT" && r.memberId && unitIds.includes(r.unitId));
  const [tab, setTab] = useState<"work" | "report">("work");
  const [giving, setGiving] = useState(false);
  const today = todayKey();
  const waiting = works.filter((w) => w.status === "ACTIVE" && w.date <= today && w.students.some((s) => !w.marks[s.key])).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Students" value={students.length} />
        <StatCard label="Today" value={works.filter((w) => w.status === "ACTIVE" && w.date === today).length} />
        <StatCard label="Coming Up" value={works.filter((w) => w.status === "ACTIVE" && w.date > today).length} />
        <StatCard label="Attendance Not Taken" value={waiting} tone={waiting ? "text-amber-700" : undefined} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={tab === "work" ? "default" : "outline"} onClick={() => setTab("work")}>Unit Permissions</Button>
        <Button size="sm" variant={tab === "report" ? "default" : "outline"} onClick={() => setTab("report")}>Report</Button>
        {tab === "work" && !giving && (
          <Button size="sm" className="ml-auto" disabled={students.length === 0} onClick={() => setGiving(true)}><Plus className="mr-1 h-4 w-4" />Give Unit Permission</Button>
        )}
      </div>
      {students.length === 0 && !ctx.rosterLoading && (
        <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">No students in this unit yet. Add students on the Members page (their HOD approves).</p>
      )}
      {giving && <GiveForm ctx={ctx} students={students} onClose={() => setGiving(false)} />}
      {loading ? <div className="h-40 animate-pulse rounded-lg bg-muted" />
        : error ? <p className="text-sm text-destructive">{error.message}</p>
        : tab === "work" ? (
          works.length === 0 ? <p className="text-sm text-muted-foreground">No Unit Permissions yet.</p>
            : <div className="space-y-3">{works.map((w) => <WorkCard key={`${w.id}_${w.version}`} work={w} showUnit={unitIds.length > 1} />)}</div>
        ) : <Report works={works} unitName={unit.name} unitCode={unit.code} />}
    </div>
  );
}

type StudentRow = NonNullable<WorkspaceCtx["roster"]>["rows"][number];

function GiveForm({ ctx, students, onClose }: { ctx: WorkspaceCtx; students: StudentRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayKey());
  const [wholeDay, setWholeDay] = useState(false);
  const [periods, setPeriods] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const shown = students.filter((s) => {
    const q = search.trim().toLowerCase();
    return !q || s.person.name.toLowerCase().includes(q) || (s.person.rollNumber ?? "").toLowerCase().includes(q);
  });
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const submit = async () => {
    if (!wholeDay && periods.length === 0) { toast({ title: "Select the periods, or the whole day.", variant: "destructive" }); return; }
    if (picked.size === 0) { toast({ title: "Select the students.", variant: "destructive" }); return; }
    setBusy(true);
    try {
      // One permission per (sub-)unit the picked students belong to.
      const byUnit = new Map<string, string[]>();
      for (const s of students) if (s.memberId && picked.has(s.memberId)) byUnit.set(s.unitId, [...(byUnit.get(s.unitId) ?? []), s.memberId]);
      for (const [unitId, memberIds] of byUnit) {
        await fuApi(WORK_API, "POST", { unitId, date, periods: wholeDay ? "ALL" : periods, reason, memberIds });
      }
      toast({ title: "Unit Permission given." });
      await qc.invalidateQueries({ queryKey: ["functional-units", "student-work"] });
      onClose();
    } catch (e) {
      toast({ title: (e as Error).message, variant: "destructive" });
    } finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between"><CardTitle className="text-base">Give Unit Permission</CardTitle>
        <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="uw-date">Date</Label><Input id="uw-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="uw-reason">Work at the Unit</Label><Input id="uw-reason" value={reason} maxLength={300} placeholder="e.g. Admission help desk" onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <div className="space-y-2">
          <Label>Class Periods</Label>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setWholeDay((v) => !v)} className={`rounded-full border px-3 py-1 text-sm ${wholeDay ? "border-foreground bg-foreground text-background" : "bg-card"}`}>Whole Day</button>
            {PERIODS.map((n) => (
              <button key={n} type="button" disabled={wholeDay} onClick={() => setPeriods((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n].sort((a, b) => a - b)))}
                className={`rounded-full border px-3 py-1 text-sm disabled:opacity-40 ${!wholeDay && periods.includes(n) ? "border-foreground bg-foreground text-background" : "bg-card"}`}>P{n}</button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">The periods of the students&apos; own class timetable. In class they show &quot;Unit Permission&quot; and count as absent until you mark the student present here.</p>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="mr-auto">Students ({picked.size} selected)</Label>
            <Input className="h-9 w-56" placeholder="Search name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button size="sm" variant="outline" onClick={() => setPicked(new Set(shown.map((s) => s.memberId!)))}>Select All</Button>
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-md border">
            {shown.map((s) => (
              <label key={s.memberId} className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-0">
                <input type="checkbox" checked={picked.has(s.memberId!)} onChange={() => toggle(s.memberId!)} />
                <span className="font-medium">{s.person.name}</span>
                <span className="text-muted-foreground">{s.person.rollNumber ?? ""}</span>
                <span className="text-muted-foreground">{classOf(s)}</span>
                {ctx.units.length > 1 && s.unitId !== ctx.unit.id && <Badge variant="outline" className="ml-auto">{s.unitName}</Badge>}
              </label>
            ))}
            {shown.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">No students match.</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={() => void submit()}>{busy ? "Giving..." : "Give Unit Permission"}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WorkCard({ work, showUnit }: { work: UnitWork; showUnit: boolean }) {
  const qc = useQueryClient();
  const today = todayKey();
  const [marks, setMarks] = useState<Record<string, UnitWorkMark>>(work.marks);
  const [busy, setBusy] = useState(false);
  const active = work.status === "ACTIVE";
  const canMark = active && work.date <= today;
  const canCancel = active && (work.date > today || (work.date === today && Object.keys(work.marks).length === 0));
  const dirty = work.students.some((s) => marks[s.key] !== work.marks[s.key]);
  const present = work.students.filter((s) => work.marks[s.key] === "PRESENT").length;
  const marked = Object.keys(work.marks).length;
  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      await fuApi(`${WORK_API}/${work.id}`, "POST", body);
      toast({ title: done });
      await qc.invalidateQueries({ queryKey: ["functional-units", "student-work"] });
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); } finally { setBusy(false); }
  };
  const setAll = (m: UnitWorkMark) => setMarks(Object.fromEntries(work.students.map((s) => [s.key, m])));
  const status = !active ? <Badge variant="secondary">Cancelled</Badge>
    : work.date > today ? <Badge variant="outline">Coming Up</Badge>
    : marked === work.students.length ? <Badge className="bg-emerald-600">Attendance Taken</Badge>
    : <Badge className="bg-amber-500">Attendance Not Taken</Badge>;
  return (
    <Card className={active ? "" : "opacity-70"}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-base">{dmy(work.date)} · {periodsText(work.periods)}</CardTitle>
          <p className="text-sm text-muted-foreground">{work.reason}{showUnit ? ` · ${work.unitName}` : ""} · given by {work.createdBy.name}</p>
        </div>
        <div className="flex items-center gap-2">
          {status}
          {canCancel && <Button size="sm" variant="outline" disabled={busy} onClick={() => void post({ action: "CANCEL" }, "Unit Permission cancelled.")}>Cancel Permission</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {marked > 0 && <p className="text-sm">{present} present, {marked - present} absent{marked < work.students.length ? `, ${work.students.length - marked} not marked` : ""}</p>}
        {canMark && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setAll("PRESENT")}>All Present</Button>
            <Button size="sm" variant="outline" onClick={() => setAll("ABSENT")}>All Absent</Button>
          </div>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="border-b text-left text-muted-foreground"><th className="px-3 py-2">Regd. No</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Class</th><th className="px-3 py-2">College</th><th className="px-3 py-2 text-right">At the Unit</th></tr></thead>
            <tbody>
              {work.students.map((s) => (
                <tr key={s.key} className="border-b last:border-0">
                  <td className="px-3 py-1.5">{s.rollNumber}</td><td className="px-3 py-1.5 font-medium">{s.name}</td>
                  <td className="px-3 py-1.5">{s.department} {s.year}-{s.section}</td><td className="px-3 py-1.5">{s.collegeName}</td>
                  <td className="px-3 py-1.5 text-right">
                    {canMark ? (
                      <span className="inline-flex gap-1">
                        <Button size="sm" className="h-7 px-2" variant={marks[s.key] === "PRESENT" ? "default" : "outline"} onClick={() => setMarks((m) => ({ ...m, [s.key]: "PRESENT" }))}>Present</Button>
                        <Button size="sm" className="h-7 px-2" variant={marks[s.key] === "ABSENT" ? "destructive" : "outline"} onClick={() => setMarks((m) => ({ ...m, [s.key]: "ABSENT" }))}>Absent</Button>
                      </span>
                    ) : work.marks[s.key] === "PRESENT" ? <span className="text-emerald-700">Present</span> : work.marks[s.key] === "ABSENT" ? <span className="text-red-700">Absent</span> : <span className="text-muted-foreground">-</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canMark && (
          <div className="flex justify-end">
            <Button size="sm" disabled={busy || !dirty} onClick={() => void post({ action: "MARK", marks: Object.fromEntries(work.students.filter((s) => marks[s.key]).map((s) => [s.key, marks[s.key]])), version: work.version }, "Attendance saved.")}>
              {busy ? "Saving..." : "Save Attendance"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Report({ works, unitName, unitCode }: { works: UnitWork[]; unitName: string; unitCode: string }) {
  const today = todayKey();
  const rows = useMemo(() => {
    const by = new Map<string, { s: UnitWork["students"][number]; given: number; present: number; absent: number; notMarked: number }>();
    for (const w of works) {
      if (w.status !== "ACTIVE" || w.date > today) continue;
      for (const s of w.students) {
        const r = by.get(s.key) ?? { s, given: 0, present: 0, absent: 0, notMarked: 0 };
        r.given += 1;
        if (w.marks[s.key] === "PRESENT") r.present += 1; else if (w.marks[s.key] === "ABSENT") r.absent += 1; else r.notMarked += 1;
        by.set(s.key, r);
      }
    }
    return [...by.values()].sort((a, b) => compareRollNumbers(a.s.rollNumber, b.s.rollNumber));
  }, [works, today]);
  const exportXlsx = () => downloadTableXlsx({
    title: `${unitName} - Student Attendance`, subtitle: "Unit Permissions up to today (last 120 days)",
    headers: ["Regd. No", "Name", "College", "Class", "Days at the Unit", "Present", "Absent", "Not Marked"],
    rows: rows.map((r) => [r.s.rollNumber, r.s.name, r.s.collegeName, `${r.s.department} ${r.s.year}-${r.s.section}`, r.given, r.present, r.absent, r.notMarked]),
  }, `${unitCode || unitName}-student-attendance.xlsx`);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">By Student</CardTitle>
        <Button size="sm" variant="outline" disabled={rows.length === 0} onClick={() => void exportXlsx()}><Download className="mr-1 h-4 w-4" />Excel</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">No Unit Permissions up to today.</p> : (
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b text-left text-muted-foreground"><th className="px-4 py-2">Regd. No</th><th className="px-4 py-2">Name</th><th className="px-4 py-2">College</th><th className="px-4 py-2">Class</th>
              <th className="px-4 py-2 text-right">Days at the Unit</th><th className="px-4 py-2 text-right">Present</th><th className="px-4 py-2 text-right">Absent</th><th className="px-4 py-2 text-right">Not Marked</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.s.key} className="border-b last:border-0">
                  <td className="px-4 py-2">{r.s.rollNumber}</td><td className="px-4 py-2 font-medium">{r.s.name}</td><td className="px-4 py-2">{r.s.collegeName}</td>
                  <td className="px-4 py-2">{r.s.department} {r.s.year}-{r.s.section}</td><td className="px-4 py-2 text-right">{r.given}</td>
                  <td className="px-4 py-2 text-right text-emerald-700">{r.present}</td><td className={`px-4 py-2 text-right ${r.absent ? "text-red-700" : ""}`}>{r.absent}</td>
                  <td className={`px-4 py-2 text-right ${r.notMarked ? "text-amber-700" : ""}`}>{r.notMarked}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
