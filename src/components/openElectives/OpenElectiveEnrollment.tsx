"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";

interface Group { id: string; name: string; catalogId: string; regulation: string; subjectIds: string[] }
interface Candidate { id: string; name: string; rollNumber: string; department: string; section: string; year: number }
interface Enrollment { studentId: string; subjectId: string }

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";

// HOD / Timetable Incharge: pick an Open Elective group, then tick the students who take each subject.
// The list holds every student the caller may enroll - any section, any of their departments.
export function OpenElectiveEnrollment() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupId, setGroupId] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [semester, setSemester] = useState("1");
  const [year, setYear] = useState("");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<Candidate[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const group = groups.find((g) => g.id === groupId);

  useEffect(() => {
    void fetch("/api/college/open-elective-groups").then((r) => r.json()).then((j) => setGroups(j.groups ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load elective groups" }));
  }, []);

  useEffect(() => {
    if (!group) return;
    void fetch(`/api/college/subjects?${new URLSearchParams({ catalogId: group.catalogId, regulation: group.regulation })}`)
      .then((r) => r.json()).then((j) => setSubjects(((j.subjects ?? []) as Subject[]).filter((s) => group.subjectIds.includes(s.id))))
      .catch(() => toast({ variant: "destructive", title: "Unable to load subjects" }));
  }, [group]);

  const load = useCallback(async () => {
    if (!groupId) return;
    try {
      const qs = new URLSearchParams({ groupId, semester, ...(year ? { year } : {}) });
      const res = await fetch(`/api/college/open-elective-enrollments?${qs}`);
      const j = (await res.json()) as { academicYear?: string; students?: Candidate[]; enrollments?: Enrollment[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to load students" }); return; }
      setAcademicYear(j.academicYear ?? "");
      setStudents(j.students ?? []);
      setEnrollments(j.enrollments ?? []);
      setPicked(new Set());
    } catch {
      toast({ variant: "destructive", title: "Unable to load students" });
    }
  }, [groupId, semester, year]);
  useEffect(() => { void load(); }, [load]);

  const codeOf = useMemo(() => new Map(subjects.map((s) => [s.id, s.code])), [subjects]);
  const pickOf = useMemo(() => new Map(enrollments.map((e) => [e.studentId, e.subjectId])), [enrollments]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of enrollments) m.set(e.subjectId, (m.get(e.subjectId) ?? 0) + 1);
    return m;
  }, [enrollments]);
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
      await load();
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-xs">Elective Group
            <select className={`${SELECT_CLASS} mt-1 block`} value={groupId} onChange={(e) => { setGroupId(e.target.value); setSubjectId(""); }}>
              <option value="">Select</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name} · {g.regulation}</option>)}
            </select>
          </label>
          {academicYear && <p className="pb-2 text-xs text-muted-foreground">Academic Year {academicYear}</p>}
          <label className="text-xs">Semester
            <select className={`${SELECT_CLASS} mt-1 block`} value={semester} onChange={(e) => setSemester(e.target.value)}>
              {Array.from({ length: 8 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
          <label className="text-xs">Year
            <select className={`${SELECT_CLASS} mt-1 block`} value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">All</option>
              {[1, 2, 3, 4].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </CardContent>
      </Card>

      {group && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {subjects.map((s) => (
              <span key={s.id} className="rounded-md border px-2 py-1">{s.code} · {s.name}: <b>{counts.get(s.id) ?? 0}</b> enrolled</span>
            ))}
          </div>

          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Input className="h-9 w-56" placeholder="Search name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
                <select className={SELECT_CLASS} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  <option value="">Enroll selected in...</option>
                  {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                </select>
                <Button disabled={busy || !subjectId || picked.size === 0} onClick={() => void submit(subjectId)}>Enroll {picked.size || ""}</Button>
                <Button variant="outline" disabled={busy || picked.size === 0} onClick={() => void submit(null)}>Remove Pick</Button>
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
                      <th className="p-2">Section</th><th className="p-2">Year</th><th className="p-2">Current Pick</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.id} className="border-b">
                        <td className="p-2"><Checkbox checked={picked.has(s.id)} onCheckedChange={(on) => toggle(s.id, !!on)} /></td>
                        <td className="p-2">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td>
                        <td className="p-2">{s.department}</td><td className="p-2">{s.section || "-"}</td><td className="p-2">{s.year}</td>
                        <td className="p-2">{pickOf.has(s.id) ? codeOf.get(pickOf.get(s.id)!) ?? "?" : <span className="text-muted-foreground">Not chosen</span>}</td>
                      </tr>
                    ))}
                    {shown.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-xs text-muted-foreground">No students to show.</td></tr>}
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
