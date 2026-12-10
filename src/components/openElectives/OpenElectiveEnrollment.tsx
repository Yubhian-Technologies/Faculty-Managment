"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";
import { OpenElectiveAssignedTiles, subjectShortLabel, type ElectiveEnrollment } from "@/components/openElectives/OpenElectiveAssignedTiles";

import { groupMatchesTerm } from "@/lib/openElectives/groupRules";
import { inSection, sectionOptions } from "@/lib/openElectives/sectionFilter";

interface Group { id: string; name: string; catalogId: string; regulation: string; year?: number; semester?: number; subjectIds: string[] }
interface Candidate { id: string; name: string; rollNumber: string; department: string; section: string; year: number }

// The picked filters are kept for the tab, so coming back from a subject's student page finds them as they were.
const FILTER_KEY = "fms-elective-filters";
/** Set when a subject's student page is opened, so the Subject Allocation page reopens on its Electives tab on the way back. */
export const RETURN_TO_ELECTIVES_KEY = "fms-return-to-electives";

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
type TimingRow = { year: number | string; semesters?: { semester: number }[] };

// HOD / Timetable Incharge: choose a year, semester and group - the students load only once all three are
// picked, and each filter offers only what exists for the caller's own departments. Tiles show how many students
// took each subject (a tile opens that subject's student list on its own page); the table below lists the students
// who have not chosen yet - a student takes one subject of a group, so an enrolled student leaves this list.
export function OpenElectiveEnrollment() {
  const pathname = usePathname();
  const basePath = pathname.startsWith("/panel") ? "/panel/open-electives" : "/hod/open-electives";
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
  const [years, setYears] = useState<number[]>([]);
  const [filtersRestored, setFiltersRestored] = useState(false);
  const [sectionPick, setSectionPick] = useState("");

  const [timings, setTimings] = useState<TimingRow[]>([]);
  const group = groups.find((g) => g.id === groupId);
  // Semesters offered = those an elective group exists for in the picked year (a group made for a year and semester),
  // plus the year's own Course-Year Timings when an older group with no year / semester is still there.
  const semesterOptions = useMemo(() => {
    const y = Number(year);
    if (!y) return [];
    const set = new Set<number>();
    for (const g of groups) if (g.year === y && g.semester) set.add(g.semester);
    if (groups.some((g) => !g.year || !g.semester)) {
      for (const t of timings) if (Number(t.year) === y) for (const x of t.semesters ?? []) set.add(Number(x.semester));
    }
    return [...set].sort((p, q) => p - q);
  }, [groups, timings, year]);
  const ready = !!groupId && !!semester && !!year;
  // Electives differ by year and semester, so only the groups made for the picked ones are offered (an older group with
  // no year / semester is offered for every one).
  const termGroups = useMemo(
    () => (year && semester ? groups.filter((g) => groupMatchesTerm(g, Number(year), Number(semester))) : []),
    [groups, year, semester],
  );

  useEffect(() => {
    void fetch("/api/college/open-elective-enrollments?options=1").then((r) => r.json()).then((j) => setYears(j.years ?? [])).catch(() => setYears([]));
    void fetch("/api/college/course-year-timings").then((r) => r.json()).then((j) => setTimings(j.timings ?? [])).catch(() => setTimings([]));
    void fetch("/api/college/open-elective-groups").then((r) => r.json()).then((j) => {
      const all = (j.groups ?? []) as Group[];
      setGroups(all);
      try {
        const saved = JSON.parse(sessionStorage.getItem(FILTER_KEY) ?? "null") as { year?: string; semester?: string; groupId?: string; section?: string } | null;
        if (saved?.year && saved.semester && saved.groupId && all.some((g) => g.id === saved.groupId)) {
          setYear(saved.year); setSemester(saved.semester); setGroupId(saved.groupId); setSectionPick(saved.section ?? "");
        }
      } catch { /* nothing kept, or unreadable: start empty */ }
      setFiltersRestored(true);
    }).catch(() => { setFiltersRestored(true); toast({ variant: "destructive", title: "Unable to load elective groups" }); });
  }, []);

  useEffect(() => {
    if (!filtersRestored) return;
    try { sessionStorage.setItem(FILTER_KEY, JSON.stringify({ year, semester, groupId, section: sectionPick })); } catch { /* storage unavailable */ }
  }, [filtersRestored, year, semester, groupId, sectionPick]);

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
    setSectionPick("");
    setStudents([]);
    setEnrollments([]);
    setPicked(new Set());
    setSubjectId("");
  }

  // Sections that really hold students of this group (waiting or enrolled); the picked one narrows the tiles and the table.
  const sections = useMemo(() => sectionOptions([...students, ...enrollments]), [students, enrollments]);
  const sectionValue = sections.some((o) => o.value === sectionPick) ? sectionPick : "";
  const sectionStudents = useMemo(() => inSection(students, sectionValue), [students, sectionValue]);
  const sectionEnrollments = useMemo(() => inSection(enrollments, sectionValue), [enrollments, sectionValue]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? sectionStudents.filter((s) => `${s.name} ${s.rollNumber}`.toLowerCase().includes(q)) : sectionStudents;
  }, [sectionStudents, search]);

  function toggle(id: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  }

  async function submit(target: string) {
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
        title: `${j.enrolled ?? 0} student${j.enrolled === 1 ? "" : "s"} enrolled.${skipped.length ? ` ${skipped.length} skipped: ${skipped[0].reason}.` : ""}`,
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
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="text-xs">Semester
            <select className={`${SELECT_CLASS} mt-1 block`} value={semester} disabled={!year}
              onChange={(e) => changeFilter(() => { setSemester(e.target.value); setGroupId(""); })}>
              <option value="">{!year ? "Pick a year first" : semesterOptions.length ? "Select semester" : "No elective groups for this year"}</option>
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
          {ready && group && (
            <label className="text-xs">Section
              <select className={`${SELECT_CLASS} mt-1 block`} value={sectionValue} onChange={(e) => setSectionPick(e.target.value)}>
                <option value="">All sections</option>
                {sections.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          {academicYear && <p className="pb-2 text-xs text-muted-foreground">Academic Year {academicYear}</p>}
        </CardContent>
      </Card>

      {!ready && (
        <p className="text-sm text-muted-foreground">Select the year, semester and elective group to load the students.</p>
      )}

      {ready && group && (
        <>
          <OpenElectiveAssignedTiles
            subjects={subjects}
            enrollments={sectionEnrollments}
            notChosen={sectionStudents.length}
            hrefFor={(sid) => `${basePath}/${groupId}/${sid}?${new URLSearchParams({ year, semester, ...(sectionValue ? { section: sectionValue } : {}) })}`}
            onOpen={() => { try { sessionStorage.setItem(RETURN_TO_ELECTIVES_KEY, "1"); } catch { /* storage unavailable */ } }}
          />

          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Input className="h-9 w-56" placeholder="Search name or Regd. No" value={search} onChange={(e) => setSearch(e.target.value)} />
                <select className={SELECT_CLASS} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  <option value="">Enroll selected in...</option>
                  {subjects.map((s) => <option key={s.id} value={s.id}>{subjectShortLabel(s)} · {s.name}</option>)}
                </select>
                <Button disabled={busy || !subjectId || picked.size === 0} onClick={() => void submit(subjectId)}>Enroll {picked.size || ""}</Button>
                <span className="text-xs text-muted-foreground">{sectionStudents.length} student{sectionStudents.length === 1 ? "" : "s"} yet to choose</span>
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
                      <th className="p-2">Section</th><th className="p-2">Year</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.id} className="border-b">
                        <td className="p-2"><Checkbox checked={picked.has(s.id)} onCheckedChange={(on) => toggle(s.id, !!on)} /></td>
                        <td className="p-2">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td>
                        <td className="p-2">{s.department}</td><td className="p-2">{s.section || "-"}</td><td className="p-2">{s.year}</td>
                      </tr>
                    ))}
                    {shown.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-xs text-muted-foreground">No students are waiting to choose.</td></tr>}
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
