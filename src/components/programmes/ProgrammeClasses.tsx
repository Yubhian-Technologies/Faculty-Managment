"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "@/hooks/useToast";
import { downloadCSV, parseCSV, parseExcelWorkbook, readFileAsText, toCSV } from "@/lib/utils/csv";
import { extractRegdNos } from "@/lib/students/hostellerList";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { ProgrammeKind, ProgrammePeriod } from "@/lib/programmes/rules";
import { semesterOptionLabel, yearOptionLabel } from "@/lib/academic/format";

// Honors / Minors: each student's own HOD (or Timetable Incharge) adds that student to a subject; the department
// offering the subject gives it a faculty and weekly periods.

interface ClassRow { classId: string; kind: ProgrammeKind; subjectName: string; subjectCode: string; department: string; courseName: string; canManage: boolean }
interface BatchRow { batch: string; label: string; facultyId: string; facultyName: string; periods: ProgrammePeriod[]; students: number }
interface Student { id: string; rollNumber: string; name: string; department: string; section: string; batch?: string; canRemove?: boolean; held?: number; attended?: number; percentage?: number }
interface Detail {
  class: ClassRow & { batch: string; facultyId: string; facultyName: string; periods: ProgrammePeriod[] };
  batches: BatchRow[];
  students: Student[];
  total: number;
  held: number;
  grid: { days: string[]; periods: { periodNumber: number; startTime: string; endTime: string }[]; blocked: Record<string, string> } | null;
}
interface Result { rollNumber: string; name: string; department: string; section: string; reason: string }
type TimingRow = { year: number | string; semesters?: { semester: number }[] };

const NO_FACULTY = "none";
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
  // Minors come two ways: the ones this department offers to other departments (faculty, periods, who registered), and
  // the ones other departments offer that this department's students take (add students).
  const [minorView, setMinorView] = useState<"TAKING" | "OFFERED">("TAKING");
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [classId, setClassId] = useState("");
  // The subject Load last opened: the lists below show this one, not every change of the dropdown.
  const [openId, setOpenId] = useState("");
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [faculty, setFaculty] = useState<{ id: string; name: string }[]>([]);
  const [facultyId, setFacultyId] = useState("");
  const [cells, setCells] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [imported, setImported] = useState<{ rolls: string[]; results: Result[]; ready: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // The batch whose faculty and periods are shown, and the one new students are added to (a class can be split into batches).
  const [batch, setBatch] = useState("1");
  // The caller's students still to add: fetched only when the HOD opens that list (it reads every student of the year).
  const [candidates, setCandidates] = useState<Student[] | null>(null);
  const [candidatesLoading, setCandidatesLoading] = useState(false);

  const term = { year: Number(year), semester: Number(semester) };
  const query = `year=${year}&semester=${semester}`;
  const years = useMemo(() => [...new Set(timings.map((t) => Number(t.year)))].sort((a, b) => a - b), [timings]);
  const semesters = useMemo(
    () => [...new Set(timings.filter((t) => Number(t.year) === Number(year)).flatMap((t) => (t.semesters ?? []).map((s) => Number(s.semester))))].sort((a, b) => a - b),
    [timings, year],
  );
  const offered = classes.filter((c) => c.kind === kind && (kind !== "MINOR" || (minorView === "OFFERED" ? c.canManage : !c.canManage)));

  useEffect(() => {
    void api<{ timings?: TimingRow[] }>("/api/college/course-year-timings").then((j) => setTimings(j.timings ?? [])).catch(fail);
    void fetch("/api/college/faculty?availableOnly=true&includeParent=true").then((r) => r.json())
      .then((j: { faculty?: { id: string; legalName?: string; name?: string }[] }) => setFaculty((j.faculty ?? []).map((f) => ({ id: f.id, name: facultyDisplayName(f) }))))
      .catch(() => setFaculty([]));
  }, []);

  useEffect(() => {
    setClasses([]); setClassId(""); setOpenId(""); setDetail(null);
    if (!year || !semester) return;
    void api<{ classes: ClassRow[] }>(`/api/college/programme-enrollments?${query}`).then((j) => setClasses(j.classes)).catch(fail);
  }, [year, semester, query]);

  const load = useCallback(async () => {
    setPicked(new Set()); setImported(null);
    if (!openId) { setDetail(null); return; }
    setLoading(true);
    try {
      const d = await api<Detail>(`/api/college/programme-enrollments?${query}&classId=${encodeURIComponent(openId)}&batch=${batch}`);
      setDetail(d);
      setBatch(d.class.batch);
      setFacultyId(d.class.facultyId);
      setCells(new Set(d.class.periods.map((p) => cellKey(p.day, p.periodNumber))));
    } catch (err) { setDetail(null); fail(err); } finally { setLoading(false); }
  }, [openId, query, batch]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setBatch("1"); setCandidates(null); }, [openId]);

  const loadCandidates = useCallback(async () => {
    if (!openId) return;
    setCandidatesLoading(true);
    try {
      const d = await api<{ candidates: Student[] }>(`/api/college/programme-enrollments?${query}&classId=${encodeURIComponent(openId)}&part=candidates`);
      setCandidates(d.candidates);
    } catch (err) { setCandidates(null); fail(err); } finally { setCandidatesLoading(false); }
  }, [openId, query]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  const change = (body: Record<string, unknown>, done: string) => run(async () => {
    const out = await api<{ changed: number; results: Result[]; warning?: string }>("/api/college/programme-enrollments", { ...term, classId: openId, batch, ...body });
    const skipped = out.results.filter((r) => r.reason);
    toast({
      title: `${out.changed} student${out.changed === 1 ? "" : "s"} ${done}.`,
      ...(out.warning || skipped.length ? { description: out.warning ?? skipped.slice(0, 3).map((r) => `${r.rollNumber || r.name}: ${r.reason}`).join(". ") } : {}),
    });
    await load();
    if (candidates) await loadCandidates();
  });

  const save = (body: Record<string, unknown>, done: string) => run(async () => {
    await api("/api/college/programme-classes", { ...term, classId: openId, batch, ...body });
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
      const out = await api<{ results: Result[]; ready: number }>("/api/college/programme-enrollments", { ...term, classId: openId, batch, rollNumbers: rolls, preview: true });
      setImported({ rolls, ...out });
    });
  }

  const split = (detail?.batches.length ?? 0) > 1;
  // A Minor this department offers: it sees who registered and runs the class, but never adds its own students.
  const offeredMinor = !!detail && detail.class.kind === "MINOR" && detail.class.canManage;
  const current = detail?.batches.find((b) => b.batch === batch);
  const addBatch = () => run(async () => {
    const out = await api<{ batch: string }>("/api/college/programme-classes", { ...term, classId: openId, addBatch: true });
    toast({ title: `Batch ${out.batch} added.` });
    setBatch(out.batch);
  });
  const removeBatch = () => run(async () => {
    await api("/api/college/programme-classes", { ...term, classId: openId, batch, removeBatch: true });
    toast({ title: `Batch ${batch} removed.` });
    setBatch("1");
  });

  const shown = (candidates ?? []).filter((s) => `${s.rollNumber} ${s.name} ${s.department} ${s.section}`.toLowerCase().includes(search.trim().toLowerCase()));
  const toggle = (set: Set<string>, key: string) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; };

  return (
    <div className="space-y-4">
      <FilterBar
        loading={loading}
        count={detail ? `${detail.class.subjectCode} ${detail.class.subjectName} · ${detail.class.department}. ${detail.total} student${detail.total === 1 ? "" : "s"}, ${detail.held} classes held.` : year && semester ? `${offered.length} ${kind === "HONORS" ? "Honors" : "Minor"} subject${offered.length === 1 ? "" : "s"} in this semester.` : "Choose a year and semester."}
        actions={(
          <>
            {(year || semester || classId) && (
              <Button type="button" variant="outline" disabled={loading} onClick={() => { setYear(""); setSemester(""); setClassId(""); setOpenId(""); setDetail(null); }}>
                <RotateCcw className="mr-2 h-4 w-4" />Reset
              </Button>
            )}
            <Button type="button" className="whitespace-nowrap" disabled={!classId || loading} onClick={() => { if (classId === openId) void load(); else setOpenId(classId); }}>
              <Search className="mr-2 h-4 w-4" />{loading ? "Loading…" : openId ? "Reload" : "Load"}
            </Button>
          </>
        )}
      >
        <FilterField label="Year" className="sm:w-36">
          <Select value={year} onValueChange={(v) => { setYear(v); setSemester(""); }}>
            <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}</SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Semester" className="sm:w-40">
          <Select value={semester} onValueChange={setSemester} disabled={!year}>
            <SelectTrigger><SelectValue placeholder={year ? "Select semester" : "Pick a year first"} /></SelectTrigger>
            <SelectContent>{semesters.map((x) => <SelectItem key={x} value={String(x)}>{semesterOptionLabel(x, semesters)}</SelectItem>)}</SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Programme" className="sm:w-36">
          <Select value={kind} onValueChange={(v) => { setKind(v as ProgrammeKind); setClassId(""); setOpenId(""); setDetail(null); }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="HONORS">Honors</SelectItem>
              <SelectItem value="MINOR">Minor</SelectItem>
            </SelectContent>
          </Select>
        </FilterField>
        {kind === "MINOR" && (
          <FilterField label="Minors" className="sm:w-64">
            <Select value={minorView} onValueChange={(v) => { setMinorView(v as "TAKING" | "OFFERED"); setClassId(""); setOpenId(""); setDetail(null); }}>
              <SelectTrigger aria-label="Minors"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="TAKING">Taken by My Department</SelectItem>
                <SelectItem value="OFFERED">Offered to Other Departments</SelectItem>
              </SelectContent>
            </Select>
          </FilterField>
        )}
        <FilterField label="Subject" className="sm:w-96 sm:max-w-full">
          <Select value={classId} onValueChange={setClassId} disabled={!offered.length}>
            <SelectTrigger><SelectValue placeholder={!semester ? "Pick a semester first" : offered.length ? "Select subject" : "No subjects"} /></SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)]">
              {offered.map((c) => (
                <SelectItem key={c.classId} value={c.classId}>{c.subjectCode} {c.subjectName} · {c.department}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterField>
      </FilterBar>
      {year && semester && !offered.length && (
        <p className="text-sm text-muted-foreground">
          {kind === "MINOR" && minorView === "OFFERED" ? "Your department offers no Minor subjects in this semester."
            : kind === "MINOR" ? "No Minor subjects of other departments in this semester."
            : `No Honors subjects in this semester. Academics adds them to the course structure with the category ${kind}.`}
        </p>
      )}

      {detail && (
        <>
          <Card><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Batches</p>
                <p className="text-xs text-muted-foreground">Split the class into batches when different groups need their own faculty and periods. Each batch is marked separately.</p>
              </div>
              {detail.class.canManage && (
                <div className="flex gap-2">
                  {batch !== "1" && (current?.students ?? 0) === 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => void removeBatch()}>Remove Batch {batch}</Button>}
                  <Button size="sm" variant="outline" disabled={busy || detail.batches.length >= 8} onClick={() => void addBatch()}><Plus className="mr-1.5 h-4 w-4" />Add Batch</Button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {detail.batches.map((b) => (
                <button
                  key={b.batch} type="button" disabled={busy}
                  onClick={() => setBatch(b.batch)}
                  className={`rounded-md border px-3 py-2 text-left text-xs ${b.batch === batch ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
                >
                  <span className="block text-sm font-medium">{b.label}</span>
                  <span className="block text-muted-foreground">{b.students} student{b.students === 1 ? "" : "s"} · {b.facultyName || "No faculty"}</span>
                </button>
              ))}
            </div>
          </CardContent></Card>

          <Card><CardContent className="space-y-3 p-4">
            <p className="text-sm font-semibold">Students ({detail.total}) · {detail.held} classes held</p>
            {offeredMinor && detail.students.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Registered by department: {[...detail.students.reduce((m, s) => m.set(s.department || "-", (m.get(s.department || "-") ?? 0) + 1), new Map<string, number>())]
                  .sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d} ${n}`).join(" · ")}
              </p>
            )}
            {detail.students.length === 0 ? <p className="text-sm text-muted-foreground">No students added yet.</p> : (
              <div className="max-h-72 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Department</th><th className="p-2">Section</th>{split && <th className="p-2">Batch</th>}<th className="p-2">Attendance</th><th className="p-2" /></tr></thead>
                  <tbody className="divide-y">
                    {detail.students.map((s) => (
                      <tr key={s.id}>
                        <td className="p-2 font-mono">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td><td className="p-2">{s.department}</td><td className="p-2">{s.section}</td>
                        {split && (
                          <td className="p-2">
                            {detail.class.canManage ? (
                              <Select value={s.batch ?? "1"} disabled={busy} onValueChange={(v) => void change({ studentIds: [s.id], moveToBatch: v }, "moved")}>
                                <SelectTrigger className="h-8 w-28 text-xs" aria-label={`Batch of ${s.name}`}><SelectValue /></SelectTrigger>
                                <SelectContent>{detail.batches.map((b) => <SelectItem key={b.batch} value={b.batch}>{b.label}</SelectItem>)}</SelectContent>
                              </Select>
                            ) : `Batch ${s.batch ?? "1"}`}
                          </td>
                        )}
                        <td className="p-2 tabular-nums">{s.held ? `${s.attended} / ${s.held} (${s.percentage}%)` : "-"}</td>
                        <td className="p-2 text-right">{s.canRemove && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change({ studentIds: [s.id], remove: true }, "removed")}>Remove</Button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent></Card>

          {offeredMinor ? (
            <Card><CardContent className="p-4">
              <p className="text-sm text-muted-foreground">
                Students of other departments are added to this Minor by their own HOD. Students of {detail.class.department} cannot take a Minor their department offers.
              </p>
            </CardContent></Card>
          ) : (
          <Card><CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Add Students From Your Department{split ? ` To Batch ${batch}` : ""}</p>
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
            ) : candidates === null ? (
              <Button size="sm" variant="outline" loading={candidatesLoading} onClick={() => void loadCandidates()}>Show Students</Button>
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
          )}

          {detail.class.canManage && (
            <Card><CardContent className="space-y-3 p-4">
              <p className="text-sm font-semibold">Faculty And Periods{split ? ` · Batch ${batch}` : ""}</p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 w-full sm:w-72">
                  <Select value={facultyId || NO_FACULTY} onValueChange={(v) => setFacultyId(v === NO_FACULTY ? "" : v)}>
                    <SelectTrigger aria-label="Faculty"><SelectValue placeholder="No faculty" /></SelectTrigger>
                    <SelectContent className="max-w-[calc(100vw-2rem)]">
                      <SelectItem value={NO_FACULTY}>No faculty</SelectItem>
                      {detail.class.facultyId && !faculty.some((f) => f.id === detail.class.facultyId) && <SelectItem value={detail.class.facultyId}>{detail.class.facultyName}</SelectItem>}
                      {faculty.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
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
