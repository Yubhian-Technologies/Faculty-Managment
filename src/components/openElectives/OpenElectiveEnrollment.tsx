"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";
import { OpenElectiveAssignedTiles, subjectShortLabel, type ElectiveEnrollment } from "@/components/openElectives/OpenElectiveAssignedTiles";

import { groupMatchesTerm } from "@/lib/openElectives/groupRules";

interface Group { id: string; name: string; catalogId: string; regulation: string; year?: number; semester?: number; subjectIds: string[] }
interface Candidate { id: string; name: string; rollNumber: string; department: string; section: string; year: number }

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
const YEARS = [1, 2, 3, 4];
type TimingRow = { year: number | string; semesters?: { semester: number }[] };

// HOD / Timetable Incharge: choose a group, semester and year - the students load only once all three are
// picked. Tiles show who is enrolled in each subject (short code first); the table below picks students.
export function OpenElectiveEnrollment() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupId, setGroupId] = useState("");
  const [semester, setSemester] = useState("");
  const [year, setYear] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<Candidate[]>([]);
  const [enrollments, setEnrollments] = useState<ElectiveEnrollment[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [subjectId, setSubjectId] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [batchLabel, setBatchLabel] = useState("");

  const [timings, setTimings] = useState<TimingRow[]>([]);
  const group = groups.find((g) => g.id === groupId);
  // Semesters come from the college's own Course-Year Timings for the picked year (Year 2 = 3, 4), so the
  // number saved is the one the timetable and attendance use. No timing for the year = the usual two.
  // ponytail: unions every course's timings for the year; filter by the group's catalog course if two courses ever disagree.
  const semesterOptions = useMemo(() => {
    const y = Number(year);
    if (!y) return [];
    const fromTimings = [...new Set(timings.filter((t) => Number(t.year) === y).flatMap((t) => (t.semesters ?? []).map((s) => Number(s.semester))))].sort((a, b) => a - b);
    return fromTimings.length ? fromTimings : [2 * y - 1, 2 * y];
  }, [timings, year]);
  const ready = !!groupId && !!semester && !!year;
  // Electives differ by year and semester, so only the groups made for the picked ones are offered (an older group with
  // no year / semester is offered for every one).
  const termGroups = useMemo(
    () => (year && semester ? groups.filter((g) => groupMatchesTerm(g, Number(year), Number(semester))) : []),
    [groups, year, semester],
  );

  useEffect(() => {
    void fetch("/api/college/course-year-timings").then((r) => r.json()).then((j) => setTimings(j.timings ?? [])).catch(() => setTimings([]));
    void fetch("/api/college/open-elective-groups").then((r) => r.json()).then((j) => setGroups(j.groups ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load elective groups" }));
  }, []);

  useEffect(() => {
    if (!group) return;
    void fetch(`/api/college/subjects?${new URLSearchParams({ catalogId: group.catalogId, regulation: group.regulation })}`)
      .then((r) => r.json()).then((j) => setSubjects(((j.subjects ?? []) as Subject[]).filter((s) => group.subjectIds.includes(s.id))))
      .catch(() => toast({ variant: "destructive", title: "Unable to load subjects" }));
  }, [group]);

  // Loads only for a complete filter set; a stale response (filters changed meanwhile) is dropped.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void (async () => {
      try {
        const res = await fetch(`/api/college/open-elective-enrollments?${new URLSearchParams({ groupId, semester, year })}`);
        const j = (await res.json()) as { academicYear?: string; students?: Candidate[]; enrollments?: ElectiveEnrollment[]; error?: string };
        if (!live) return;
        if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to load students" }); return; }
        setAcademicYear(j.academicYear ?? "");
        setStudents(j.students ?? []);
        setEnrollments(j.enrollments ?? []);
        setPicked(new Set());
      } catch {
        if (live) toast({ variant: "destructive", title: "Unable to load students" });
      }
    })();
    return () => { live = false; };
  }, [ready, groupId, semester, year, reloadKey]);

  // Changing any filter drops what was loaded for the old one.
  function changeFilter(set: () => void) {
    set();
    setStudents([]);
    setEnrollments([]);
    setPicked(new Set());
    setSubjectId("");
  }

  const pickOf = useMemo(() => new Map(enrollments.map((e) => [e.studentId, e.subjectId])), [enrollments]);
  const shortOf = useMemo(() => new Map(subjects.map((s) => [s.id, subjectShortLabel(s)])), [subjects]);
  const batchOf = useMemo(() => new Map(enrollments.map((e) => [e.studentId, e.electiveBatch ?? ""])), [enrollments]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? students.filter((s) => `${s.name} ${s.rollNumber}`.toLowerCase().includes(q)) : students;
  }, [students, search]);

  function toggle(id: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  }

  async function submit(target: string | null) {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-enrollments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, subjectId: target, semester: Number(semester), studentIds: [...picked] }),
      });
      const j = (await res.json().catch(() => ({}))) as { enrolled?: number; skipped?: { id: string; reason: string }[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save" }); return; }
      const skipped = j.skipped ?? [];
      toast({
        variant: skipped.length ? "destructive" : "success",
        title: `${j.enrolled ?? 0} student${j.enrolled === 1 ? "" : "s"} ${target ? "enrolled" : "removed"}.${skipped.length ? ` ${skipped.length} skipped: ${skipped[0].reason}.` : ""}`,
      });
      setReloadKey((k) => k + 1);
    } finally { setBusy(false); }
  }

  // Labels the picked, already-enrolled students with a batch (blank clears it). Students are never moved on their own.
  async function submitBatch() {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-enrollments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, setBatch: true, electiveBatch: batchLabel, semester: Number(semester), studentIds: [...picked] }),
      });
      const j = (await res.json().catch(() => ({}))) as { enrolled?: number; skipped?: { id: string; reason: string }[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the batch" }); return; }
      const skipped = j.skipped ?? [];
      toast({
        variant: skipped.length ? "destructive" : "success",
        title: `${j.enrolled ?? 0} student${j.enrolled === 1 ? "" : "s"} updated.${skipped.length ? ` ${skipped.length} skipped: ${skipped[0].reason}.` : ""}`,
      });
      setReloadKey((k) => k + 1);
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-xs">Year
            <select className={`${SELECT_CLASS} mt-1 block`} value={year}
              onChange={(e) => changeFilter(() => { setYear(e.target.value); setSemester(""); setGroupId(""); })}>
              <option value="">Select year</option>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="text-xs">Semester
            <select className={`${SELECT_CLASS} mt-1 block`} value={semester} disabled={!year}
              onChange={(e) => changeFilter(() => { setSemester(e.target.value); setGroupId(""); })}>
              <option value="">{year ? "Select semester" : "Pick a year first"}</option>
              {semesterOptions.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="text-xs">Elective Group
            <select className={`${SELECT_CLASS} mt-1 block`} value={groupId} disabled={!semester}
              onChange={(e) => changeFilter(() => setGroupId(e.target.value))}>
              <option value="">{!semester ? "Pick a semester first" : termGroups.length ? "Select group" : "No groups for this semester"}</option>
              {termGroups.map((g) => <option key={g.id} value={g.id}>{g.name} · {g.regulation}</option>)}
            </select>
          </label>
          {academicYear && <p className="pb-2 text-xs text-muted-foreground">Academic Year {academicYear}</p>}
        </CardContent>
      </Card>

      {!ready && (
        <p className="text-sm text-muted-foreground">Select the year, semester and elective group to load the students.</p>
      )}

      {ready && group && (
        <>
          <OpenElectiveAssignedTiles subjects={subjects} enrollments={enrollments} studentCount={students.length} />

          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Input className="h-9 w-56" placeholder="Search name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
                <select className={SELECT_CLASS} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  <option value="">Enroll selected in...</option>
                  {subjects.map((s) => <option key={s.id} value={s.id}>{subjectShortLabel(s)} · {s.name}</option>)}
                </select>
                <Button disabled={busy || !subjectId || picked.size === 0} onClick={() => void submit(subjectId)}>Enroll {picked.size || ""}</Button>
                <Button variant="outline" disabled={busy || picked.size === 0} onClick={() => void submit(null)}>Remove Pick</Button>
                <Input className="h-9 w-32" placeholder="Batch (blank clears)" maxLength={20} value={batchLabel} onChange={(e) => setBatchLabel(e.target.value)} />
                <Button variant="outline" disabled={busy || picked.size === 0} onClick={() => void submitBatch()}>Set Batch</Button>
                <span className="text-xs text-muted-foreground">{students.length} students you can enroll</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="w-8 p-2">
                        <Checkbox
                          checked={shown.length > 0 && shown.every((s) => picked.has(s.id))}
                          onCheckedChange={(on) => setPicked(on ? new Set(shown.map((s) => s.id)) : new Set())}
                        />
                      </th>
                      <th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Department</th>
                      <th className="p-2">Section</th><th className="p-2">Year</th><th className="p-2">Current Pick</th><th className="p-2">Batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.id} className="border-b">
                        <td className="p-2"><Checkbox checked={picked.has(s.id)} onCheckedChange={(on) => toggle(s.id, !!on)} /></td>
                        <td className="p-2">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td>
                        <td className="p-2">{s.department}</td><td className="p-2">{s.section || "-"}</td><td className="p-2">{s.year}</td>
                        <td className="p-2">{pickOf.has(s.id) ? shortOf.get(pickOf.get(s.id)!) ?? "?" : <span className="text-muted-foreground">Not chosen</span>}</td>
                        <td className="p-2">{batchOf.get(s.id) || "-"}</td>
                      </tr>
                    ))}
                    {shown.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-xs text-muted-foreground">No students to show.</td></tr>}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
