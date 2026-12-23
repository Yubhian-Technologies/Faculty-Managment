"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { downloadCSV, parseCSV, parseExcelWorkbook, readFileAsText, toCSV } from "@/lib/utils/csv";
import { extractRegdNos } from "@/lib/students/hostellerList";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { ProgrammeKind, ProgrammePeriod } from "@/lib/programmes/rules";

// Honors / Minors: each student's own HOD (or Timetable Incharge) adds that student to a subject; the department
// offering the subject gives it a faculty and weekly periods.

interface ClassRow { classId: string; kind: ProgrammeKind; subjectName: string; subjectCode: string; department: string; courseName: string; canManage: boolean }
interface Student { id: string; rollNumber: string; name: string; department: string; section: string; canRemove?: boolean; held?: number; attended?: number; percentage?: number }
interface Detail {
  class: ClassRow & { facultyId: string; facultyName: string; periods: ProgrammePeriod[] };
  students: Student[];
  total: number;
  held: number;
  candidates: Student[];
  grid: { days: string[]; periods: { periodNumber: number; startTime: string; endTime: string }[]; blocked: Record<string, string> } | null;
}
interface Result { rollNumber: string; name: string; department: string; section: string; reason: string }
type TimingRow = { year: number | string; semesters?: { semester: number }[] };

const SELECT = "h-9 rounded-md border bg-background px-2 text-sm";
const cellKey = (day: string, periodNumber: number) => `${day}|${periodNumber}`;

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again.");
  return json;
}

const fail = (err: unknown) => toast({ title: err instanceof Error ? err.message : "Unable to complete the request. Try again.", variant: "destructive" });

export function ProgrammeClasses() {
  const [timings, setTimings] = useState<TimingRow[]>([]);
  const [year, setYear] = useState("");
  const [semester, setSemester] = useState("");
  const [kind, setKind] = useState<ProgrammeKind>("HONORS");
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [classId, setClassId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [faculty, setFaculty] = useState<{ id: string; name: string }[]>([]);
  const [facultyId, setFacultyId] = useState("");
  const [cells, setCells] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [imported, setImported] = useState<{ rolls: string[]; results: Result[]; ready: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const term = { year: Number(year), semester: Number(semester) };
  const query = `year=${year}&semester=${semester}`;
  const years = useMemo(() => [...new Set(timings.map((t) => Number(t.year)))].sort((a, b) => a - b), [timings]);
  const semesters = useMemo(
    () => [...new Set(timings.filter((t) => Number(t.year) === Number(year)).flatMap((t) => (t.semesters ?? []).map((s) => Number(s.semester))))].sort((a, b) => a - b),
    [timings, year],
  );
  const offered = classes.filter((c) => c.kind === kind);

  useEffect(() => {
    void api<{ timings?: TimingRow[] }>("/api/college/course-year-timings").then((j) => setTimings(j.timings ?? [])).catch(fail);
    void fetch("/api/college/faculty?availableOnly=true&includeParent=true").then((r) => r.json())
      .then((j: { faculty?: { id: string; legalName?: string; name?: string }[] }) => setFaculty((j.faculty ?? []).map((f) => ({ id: f.id, name: facultyDisplayName(f) }))))
      .catch(() => setFaculty([]));
  }, []);

  useEffect(() => {
    setClasses([]); setClassId("");
    if (!year || !semester) return;
    void api<{ classes: ClassRow[] }>(`/api/college/programme-enrollments?${query}`).then((j) => setClasses(j.classes)).catch(fail);
  }, [year, semester, query]);

  const load = useCallback(async () => {
    setPicked(new Set()); setImported(null);
    if (!classId) { setDetail(null); return; }
    try {
      const d = await api<Detail>(`/api/college/programme-enrollments?${query}&classId=${encodeURIComponent(classId)}`);
      setDetail(d);
      setFacultyId(d.class.facultyId);
      setCells(new Set(d.class.periods.map((p) => cellKey(p.day, p.periodNumber))));
    } catch (err) { setDetail(null); fail(err); }
  }, [classId, query]);
  useEffect(() => { void load(); }, [load]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  const change = (body: Record<string, unknown>, done: string) => run(async () => {
    const out = await api<{ changed: number; results: Result[]; warning?: string }>("/api/college/programme-enrollments", { ...term, classId, ...body });
    const skipped = out.results.filter((r) => r.reason);
    toast({
      title: `${out.changed} student${out.changed === 1 ? "" : "s"} ${done}.`,
      ...(out.warning || skipped.length ? { description: out.warning ?? skipped.slice(0, 3).map((r) => `${r.rollNumber || r.name}: ${r.reason}`).join(". ") } : {}),
    });
    await load();
  });

  const save = (body: Record<string, unknown>, done: string) => run(async () => {
    await api("/api/college/programme-classes", { ...term, classId, ...body });
    toast({ title: done });
    await load();
  });

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await run(async () => {
      setImported(null);
      const lower = file.name.toLowerCase();
      if (!lower.endsWith(".xlsx") && !lower.endsWith(".csv")) throw new Error("Upload an .xlsx or .csv file.");
      const sheets = lower.endsWith(".csv") ? [{ name: file.name, rows: parseCSV(await readFileAsText(file)) }] : await parseExcelWorkbook(file);
      const rolls = extractRegdNos(sheets).rolls.map((r) => r.toUpperCase());
      if (rolls.length === 0) throw new Error('Unable to find a "Regd. No" column with values in that file.');
      const out = await api<{ results: Result[]; ready: number }>("/api/college/programme-enrollments", { ...term, classId, rollNumbers: rolls, preview: true });
      setImported({ rolls, ...out });
    });
  }

  const shown = (detail?.candidates ?? []).filter((s) => `${s.rollNumber} ${s.name} ${s.department} ${s.section}`.toLowerCase().includes(search.trim().toLowerCase()));
  const toggle = (set: Set<string>, key: string) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Year" className={SELECT} value={year} onChange={(e) => { setYear(e.target.value); setSemester(""); }}>
          <option value="">Year</option>
          {years.map((y) => <option key={y} value={y}>Year {y}</option>)}
        </select>
        <select aria-label="Semester" className={SELECT} value={semester} onChange={(e) => setSemester(e.target.value)}>
          <option value="">Semester</option>
          {semesters.map((s) => <option key={s} value={s}>Semester {s}</option>)}
        </select>
        <select aria-label="Honors or Minor" className={SELECT} value={kind} onChange={(e) => { setKind(e.target.value as ProgrammeKind); setClassId(""); }}>
          <option value="HONORS">Honors</option>
          <option value="MINOR">Minor</option>
        </select>
        <select aria-label="Subject" className={`${SELECT} max-w-full`} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!offered.length}>
          <option value="">Subject</option>
          {offered.map((c) => <option key={c.classId} value={c.classId}>{c.courseName} · {c.department} · {c.subjectCode} {c.subjectName}</option>)}
        </select>
      </div>
      {year && semester && !offered.length && (
        <p className="text-sm text-muted-foreground">No {kind === "HONORS" ? "Honors" : "Minor"} subjects in this semester. Academics adds them to the course structure with the category {kind}.</p>
      )}

      {detail && (
        <>
          <Card><CardContent className="space-y-3 p-4">
            <p className="text-sm font-semibold">Students ({detail.total}) · {detail.held} classes held</p>
            {detail.students.length === 0 ? <p className="text-sm text-muted-foreground">No students added yet.</p> : (
              <div className="max-h-72 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Department</th><th className="p-2">Section</th><th className="p-2">Attendance</th><th className="p-2" /></tr></thead>
                  <tbody className="divide-y">
                    {detail.students.map((s) => (
                      <tr key={s.id}>
                        <td className="p-2 font-mono">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td><td className="p-2">{s.department}</td><td className="p-2">{s.section}</td><td className="p-2 tabular-nums">{s.held ? `${s.attended} / ${s.held} (${s.percentage}%)` : "-"}</td>
                        <td className="p-2 text-right">{s.canRemove && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change({ studentIds: [s.id], remove: true }, "removed")}>Remove</Button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent></Card>

          <Card><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Add Students From Your Department</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => downloadCSV("honors-minor-students.csv", toCSV([["Regd. No"]]))}>Download Template</Button>
                <label className="inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
                  Import Regd. Nos
                  <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={busy} onChange={(e) => void handleFile(e)} />
                </label>
              </div>
            </div>
            {imported ? (
              <div className="space-y-2">
                <p className="text-sm">{imported.ready} of {imported.results.length} can be added.</p>
                <ul className="max-h-60 overflow-auto rounded-md border text-sm">
                  {imported.results.map((r, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2 border-b p-2 last:border-b-0">
                      <span><span className="font-mono">{r.rollNumber}</span> {r.name} {r.department} {r.section}</span>
                      <span className={r.reason ? "text-destructive" : "text-muted-foreground"}>{r.reason || "Ready"}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || !imported.ready} onClick={() => void change({ rollNumbers: imported.rolls }, "added")}>Add {imported.ready} Students</Button>
                  <Button size="sm" variant="outline" onClick={() => setImported(null)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <>
                <Input placeholder="Search Regd. No, name or section" value={search} onChange={(e) => setSearch(e.target.value)} />
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox checked={shown.length > 0 && shown.every((s) => picked.has(s.id))} onCheckedChange={(c) => setPicked(c ? new Set(shown.map((s) => s.id)) : new Set())} aria-label="Select all" />
                  Select All ({shown.length})
                </div>
                <ul className="max-h-60 overflow-auto rounded-md border text-sm">
                  {shown.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 border-b p-2 last:border-b-0">
                      <Checkbox checked={picked.has(s.id)} onCheckedChange={() => setPicked(toggle(picked, s.id))} aria-label={`Select ${s.name}`} />
                      <span className="font-mono">{s.rollNumber || "-"}</span><span>{s.name}</span>
                      <span className="ml-auto text-muted-foreground">{s.department} {s.section}</span>
                    </li>
                  ))}
                </ul>
                <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void change({ studentIds: [...picked] }, "added")}>Add {picked.size} Students</Button>
              </>
            )}
          </CardContent></Card>

          {detail.class.canManage && (
            <Card><CardContent className="space-y-3 p-4">
              <p className="text-sm font-semibold">Faculty And Periods</p>
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Faculty" className={SELECT} value={facultyId} onChange={(e) => setFacultyId(e.target.value)}>
                  <option value="">No faculty</option>
                  {detail.class.facultyId && !faculty.some((f) => f.id === detail.class.facultyId) && <option value={detail.class.facultyId}>{detail.class.facultyName}</option>}
                  {faculty.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <Button size="sm" disabled={busy || facultyId === detail.class.facultyId} onClick={() => void save({ facultyId }, facultyId ? "Faculty assigned." : "Faculty removed.")}>Save Faculty</Button>
              </div>
              {detail.grid && (
                <>
                  <p className="text-xs text-muted-foreground">Tick the weekly periods. A greyed period clashes with a student&apos;s or the faculty&apos;s class.</p>
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-xs text-muted-foreground">
                        <tr><th className="p-2 text-left">Day</th>{detail.grid.periods.map((p) => <th key={p.periodNumber} className="p-2">{p.periodNumber}<br />{p.startTime}</th>)}</tr>
                      </thead>
                      <tbody className="divide-y">
                        {detail.grid.days.map((day) => (
                          <tr key={day}>
                            <td className="p-2 font-medium">{day}</td>
                            {detail.grid!.periods.map((p) => {
                              const key = cellKey(day, p.periodNumber);
                              const why = detail.grid!.blocked[key];
                              return (
                                <td key={key} className={`p-2 text-center ${why ? "bg-muted" : ""}`} title={why}>
                                  <Checkbox checked={cells.has(key)} disabled={busy || (!!why && !cells.has(key))} onCheckedChange={() => setCells(toggle(cells, key))} aria-label={`${day} period ${p.periodNumber}`} />
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Button size="sm" disabled={busy} onClick={() => void save({ periods: [...cells].map((k) => ({ day: k.split("|")[0], periodNumber: Number(k.split("|")[1]) })) }, "Periods saved.")}>Save Periods</Button>
                </>
              )}
            </CardContent></Card>
          )}
        </>
      )}
    </div>
  );
}
