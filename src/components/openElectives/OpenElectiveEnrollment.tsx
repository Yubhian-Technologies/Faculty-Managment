"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { RotateCcw, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import type { Subject } from "@/types";
import { OpenElectiveAssignedTiles, subjectShortLabel, type ElectiveEnrollment } from "@/components/openElectives/OpenElectiveAssignedTiles";

import { groupMatchesTerm } from "@/lib/openElectives/groupRules";
import { inSection, sectionOptions } from "@/lib/openElectives/sectionFilter";
import { semesterOptionLabel, yearOptionLabel } from "@/lib/academic/format";

interface Group { id: string; name: string; catalogId: string; regulation: string; year?: number; semester?: number; subjectIds: string[] }
interface Candidate { id: string; name: string; rollNumber: string; department: string; section: string; year: number }
interface Applied { groupId: string; semester: string; year: string }

// The picked filters are kept for the tab, so coming back from a subject's student page finds them as they were.
const FILTER_KEY = "fms-elective-filters";
/** Set when a subject's student page is opened, so the Subject Allocation page reopens on its Electives tab on the way back. */
export const RETURN_TO_ELECTIVES_KEY = "fms-return-to-electives";

const ALL_SECTIONS = "all";
type TimingRow = { year: number | string; semesters?: { semester: number }[] };

// HOD / Timetable Incharge: choose a year, semester and group, then Load. Each filter offers only what exists for the
// caller's own departments. Tiles show how many students took each subject (a tile opens that subject's student list
// on its own page); the table below lists the students who have not chosen yet - a student takes one subject of a
// group, so an enrolled student leaves this list.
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
  // What Load last asked for: the students load for this, not for every change of a filter.
  const [applied, setApplied] = useState<Applied | null>(null);
  const [loading, setLoading] = useState(false);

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
          // Back from a subject's student page: the list reopens as it was, without another Load.
          setApplied({ groupId: saved.groupId, semester: saved.semester, year: saved.year });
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

  // Loads when Load is chosen (or the tab reopens on kept filters); a stale response (Load chosen again meanwhile) is dropped.
  useEffect(() => {
    if (!applied) return;
    let live = true;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(`/api/college/open-elective-enrollments?${new URLSearchParams({ ...applied })}`);
        const j = (await res.json()) as { academicYear?: string; students?: Candidate[]; enrollments?: ElectiveEnrollment[]; error?: string };
        if (!live) return;
        if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to load students" }); return; }
        setAcademicYear(j.academicYear ?? "");
        setStudents(j.students ?? []);
        setEnrollments(j.enrollments ?? []);
        setPicked(new Set());
      } catch {
        if (live) toast({ variant: "destructive", title: "Unable to load students" });
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [applied, reloadKey]);

  // Changing any filter drops what was loaded for the old one; Load brings the new list.
  function changeFilter(set: () => void) {
    set();
    setApplied(null);
    setSectionPick("");
    setStudents([]);
    setEnrollments([]);
    setPicked(new Set());
    setSubjectId("");
    setAcademicYear("");
  }

  function load() {
    if (!ready) return;
    const next = { groupId, semester, year };
    if (applied && applied.groupId === groupId && applied.semester === semester && applied.year === year) setReloadKey((k) => k + 1);
    else setApplied(next);
  }

  function reset() {
    changeFilter(() => { setYear(""); setSemester(""); setGroupId(""); });
    setSubjects([]);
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
    if (picked.size === 0 || !applied) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-enrollments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: applied.groupId, subjectId: target, semester: Number(applied.semester), studentIds: [...picked] }),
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

  const loaded = !!applied && !!group;
  const resultLine = loading
    ? undefined
    : loaded
      ? `${group.name} · ${group.regulation}${academicYear ? ` · Academic Year ${academicYear}` : ""}. ${enrollments.length} enrolled, ${students.length} yet to choose.`
      : ready
        ? "Choose Load to see the students of this group."
        : "Choose a year, semester and elective group.";

  return (
    <div className="space-y-4">
      <FilterBar
        loading={loading}
        count={resultLine}
        actions={(
          <>
            {(year || semester || groupId) && (
              <Button type="button" variant="outline" onClick={reset} disabled={loading}>
                <RotateCcw className="mr-2 h-4 w-4" />Reset
              </Button>
            )}
            <Button type="button" onClick={load} disabled={!ready || loading} className="whitespace-nowrap">
              <Search className="mr-2 h-4 w-4" />{loading ? "Loading…" : applied ? "Reload" : "Load"}
            </Button>
          </>
        )}
      >
        <FilterField label="Year" className="sm:w-40">
          <Select value={year} onValueChange={(v) => changeFilter(() => { setYear(v); setSemester(""); setGroupId(""); })}>
            <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
            <SelectContent>
              {years.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}
            </SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Semester" className="sm:w-44">
          <Select value={semester} onValueChange={(v) => changeFilter(() => { setSemester(v); setGroupId(""); })} disabled={!year}>
            <SelectTrigger>
              <SelectValue placeholder={!year ? "Pick a year first" : semesterOptions.length ? "Select semester" : "No elective groups"} />
            </SelectTrigger>
            <SelectContent>
              {semesterOptions.map((s) => <SelectItem key={s} value={String(s)}>{semesterOptionLabel(s, semesterOptions)}</SelectItem>)}
            </SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Elective Group" className="sm:w-64">
          <Select value={groupId} onValueChange={(v) => changeFilter(() => setGroupId(v))} disabled={!semester}>
            <SelectTrigger>
              <SelectValue placeholder={!semester ? "Pick a semester first" : termGroups.length ? "Select group" : "No groups for this semester"} />
            </SelectTrigger>
            <SelectContent>
              {termGroups.map((g) => <SelectItem key={g.id} value={g.id}>{g.name} · {g.regulation}</SelectItem>)}
            </SelectContent>
          </Select>
        </FilterField>
        {loaded && sections.length > 0 && (
          <FilterField label="Section" className="sm:w-44">
            <Select value={sectionValue || ALL_SECTIONS} onValueChange={(v) => setSectionPick(v === ALL_SECTIONS ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="All Sections" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SECTIONS}>All Sections</SelectItem>
                {sections.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
        )}
      </FilterBar>

      {loaded && (
        <div className={loading ? "space-y-4 opacity-60 transition-opacity" : "space-y-4"} aria-busy={loading || undefined}>
          <OpenElectiveAssignedTiles
            subjects={subjects}
            enrollments={sectionEnrollments}
            notChosen={sectionStudents.length}
            hrefFor={(sid) => `${basePath}/${applied.groupId}/${sid}?${new URLSearchParams({ year: applied.year, semester: applied.semester, ...(sectionValue ? { section: sectionValue } : {}) })}`}
            onOpen={() => { try { sessionStorage.setItem(RETURN_TO_ELECTIVES_KEY, "1"); } catch { /* storage unavailable */ } }}
          />

          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 w-full space-y-1 sm:w-64">
                  <p className="text-xs font-medium text-muted-foreground">Search</p>
                  <Input placeholder="Name or Regd. No" aria-label="Search students" value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="min-w-0 w-full space-y-1 sm:w-72">
                  <p className="text-xs font-medium text-muted-foreground">Enroll Selected Students In</p>
                  <Select value={subjectId} onValueChange={setSubjectId}>
                    <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                    <SelectContent>
                      {subjects.map((s) => <SelectItem key={s.id} value={s.id}>{subjectShortLabel(s)} · {s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button disabled={busy || !subjectId || picked.size === 0} onClick={() => void submit(subjectId)}>
                  {picked.size ? `Enroll ${picked.size} Student${picked.size === 1 ? "" : "s"}` : "Enroll"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground" role="status">
                {sectionStudents.length} student{sectionStudents.length === 1 ? "" : "s"} yet to choose{search.trim() ? `. ${shown.length} match the search` : ""}.
              </p>

              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="w-8 p-2">
                        <Checkbox
                          aria-label="Select all"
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
                      <tr key={s.id} className="border-b last:border-b-0">
                        <td className="p-2"><Checkbox aria-label={`Select ${s.name}`} checked={picked.has(s.id)} onCheckedChange={(on) => toggle(s.id, !!on)} /></td>
                        <td className="p-2 font-mono">{s.rollNumber || "-"}</td><td className="p-2">{s.name}</td>
                        <td className="p-2">{s.department}</td><td className="p-2">{s.section || "-"}</td><td className="p-2">{s.year}</td>
                      </tr>
                    ))}
                    {shown.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-xs text-muted-foreground">{loading ? "Loading students…" : "No students are waiting to choose."}</td></tr>}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
