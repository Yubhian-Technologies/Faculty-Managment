"use client";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/shared/PageHeader";
import { MenteeList } from "@/components/mentoring/MenteeList";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadButton } from "@/components/shared/LoadButton";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import type { MenteeSummary, MentorOption } from "@/types/mentoring";
import { yearOptionLabel } from "@/lib/academic/format";

type View = "assign" | "browse" | "mine";
const VIEWS: { key: View; label: string }[] = [
  { key: "assign", label: "Assign Students" },
  { key: "browse", label: "Students & Counsellors" },
  { key: "mine", label: "My Counselees" },
];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "Unable to load this");
  return data;
}

type SortKey = "roll" | "mentor";

/** The list as the server sent it (Regd. No order), or grouped by mentor - mentor name A-Z, then Regd. No; students without a mentor last. */
function sortedBy<T extends { rollNumber: string; mentorUid?: string; mentorName?: string }>(list: T[], key: SortKey, mentorLabel: (s: T) => string): T[] {
  if (key === "roll") return list;
  return [...list].sort((a, b) => {
    if (!a.mentorName !== !b.mentorName) return a.mentorName ? -1 : 1;
    const byMentor = mentorLabel(a).localeCompare(mentorLabel(b));
    return byMentor || compareRollNumbers(a.rollNumber, b.rollNumber);
  });
}

function SortControl({ value, onChange }: { value: SortKey; onChange: (k: SortKey) => void }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground mb-1">Sort by</p>
      <div className="flex gap-1.5">
        <Button size="sm" variant={value === "roll" ? "default" : "outline"} onClick={() => onChange("roll")}>Regd. No</Button>
        <Button size="sm" variant={value === "mentor" ? "default" : "outline"} onClick={() => onChange("mentor")}>Counsellor</Button>
      </div>
    </div>
  );
}

export default function HodMentoringPage() {
  const [view, setView] = useState<View>("assign");
  const [mentors, setMentors] = useState<MentorOption[]>([]);
  const [mentorsError, setMentorsError] = useState<string | null>(null);

  const loadMentors = useCallback(() => {
    getJson<{ mentors: MentorOption[] }>("/api/college/mentoring/mentors")
      .then((d) => setMentors(d.mentors))
      .catch((e: Error) => setMentorsError(e.message));
  }, []);
  useEffect(() => { loadMentors(); }, [loadMentors]);

  return (
    <div>
      <PageHeader
        title="Counselling"
        description="Assign faculty counsellors to students and track their academic progress, attendance, examination results, and internal assessment performance."
      />
      <div className="flex flex-wrap gap-1 border-b mb-4">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            className={`px-3 py-2 text-sm font-medium -mb-px border-b-2 ${view === v.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      {mentorsError && <p className="text-sm text-red-600 mb-3">{mentorsError}</p>}
      {view === "assign" && <AssignView onChanged={loadMentors} />}
      {view === "browse" && <BrowseView mentors={mentors} />}
      {view === "mine" && <MyMenteesView />}
    </div>
  );
}

interface PickerGroup { heading?: string; options: { value: string; label: string }[] }

/** The counsellor dropdown with a search box (matches the text shown: name, department). */
function CounsellorPicker({ groups, value, onChange, disabled, placeholder }: {
  groups: PickerGroup[]; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = groups.flatMap((g) => g.options).find((o) => o.value === value);
  const q = search.trim().toLowerCase();
  const visible = groups
    .map((g) => ({ ...g, options: g.options.filter((o) => o.label.toLowerCase().includes(q)) }))
    .filter((g) => g.options.length > 0);

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label="Counsellor" disabled={disabled} className="w-full justify-between font-normal">
          <span className={`truncate ${selected ? "" : "text-muted-foreground"}`}>{selected?.label ?? placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[90vw] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search counsellor…" value={search} onValueChange={setSearch} autoFocus />
          <CommandList className="max-h-64">
            <CommandEmpty>No counsellor found.</CommandEmpty>
            {visible.map((g, i) => (
              <Fragment key={g.heading ?? i}>
                {g.heading && <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.heading}</div>}
                {g.options.map((o) => (
                  <CommandItem key={o.value} value={o.value} onSelect={() => { onChange(o.value); setOpen(false); setSearch(""); }}>
                    <Check className={`mr-2 h-4 w-4 shrink-0 ${o.value === value ? "opacity-100" : "opacity-0"}`} />
                    <span>{o.label}</span>
                  </CommandItem>
                ))}
              </Fragment>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

type MentorFilter = "all" | "unassigned" | "assigned";
const MENTOR_FILTERS: { key: MentorFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unassigned", label: "Not assigned" },
  { key: "assigned", label: "Assigned" },
];

interface AssignSection { id: string; name: string; year: number; department: string; courseId: string; courseName: string }

// Course -> Year -> Section, then the mentor, then tick the students (search by name or Regd. No).
// Only sections whose year this HOD runs are offered (a year another department runs is that HOD's to
// assign). The mentor list puts the faculty who teach the chosen class first. A student who already has
// a mentor shows only when the filter asks for them, and cannot be ticked: remove that mentor first
// (the mentoring record stays).
function AssignView({ onChanged }: { onChanged: () => void }) {
  // Settings > Website Display Name > "Student mentoring": the mentor shown by Display Name - display only.
  const { nameFor } = useFacultyDisplayNames();
  const [sections, setSections] = useState<AssignSection[]>([]);
  const [courseKey, setCourseKey] = useState("");
  const [yearKey, setYearKey] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [mentors, setMentors] = useState<MentorOption[]>([]);
  const [mentorUid, setMentorUid] = useState("");
  const [students, setStudents] = useState<MenteeSummary[] | null>(null);
  const [search, setSearch] = useState("");
  const [mentorFilter, setMentorFilter] = useState<MentorFilter>("unassigned");
  const [sortKey, setSortKey] = useState<SortKey>("roll");
  // Change Counsellor: also tick students who already have one and move them to the counsellor picked.
  const [moveAssigned, setMoveAssigned] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    getJson<{ sections: AssignSection[] }>("/api/college/mentoring/sections")
      .then((d) => setSections(d.sections))
      .catch((e: Error) => toast({ variant: "destructive", title: e.message }));
  }, []);

  const courseOf = (s: AssignSection) => s.courseName || "-";
  const courseNames = useMemo(() => [...new Set(sections.map(courseOf))].sort((a, b) => a.localeCompare(b)), [sections]);
  const yearOptions = useMemo(
    () => [...new Set(sections.filter((s) => courseOf(s) === courseKey).map((s) => s.year))].sort((a, b) => a - b),
    [sections, courseKey]
  );
  const sectionOptions = useMemo(
    () => sections.filter((s) => courseOf(s) === courseKey && String(s.year) === yearKey),
    [sections, courseKey, yearKey]
  );
  // Two departments can each run a section with the same name, so the department is shown when names repeat.
  const sectionLabel = (s: AssignSection) => (sectionOptions.filter((o) => o.name === s.name).length > 1 ? `${s.name} · ${s.department}` : s.name);

  const loadStudents = useCallback(async (id: string) => {
    setStudents(null);
    try {
      const d = await getJson<{ students: MenteeSummary[] }>(`/api/college/mentoring/students?sectionId=${encodeURIComponent(id)}`);
      setStudents(d.students);
    } catch (e) {
      setStudents([]);
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load students" });
    }
  }, []);

  const loadMentors = useCallback((id: string) => {
    getJson<{ mentors: MentorOption[] }>(`/api/college/mentoring/mentors?sectionId=${encodeURIComponent(id)}`)
      .then((d) => setMentors(d.mentors))
      .catch((e: Error) => toast({ variant: "destructive", title: e.message }));
  }, []);

  function pickSection(id: string) {
    setSectionId(id);
    setPicked(new Set());
    setMentorUid("");
    setSearch("");
    void loadStudents(id);
    loadMentors(id);
  }

  function resetBelow() {
    setSectionId("");
    setStudents(null);
    setMentors([]);
    setMentorUid("");
    setPicked(new Set());
  }

  const shown = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = (students ?? []).filter((s) => {
      if (mentorFilter === "assigned" && !s.mentorUid) return false;
      if (mentorFilter === "unassigned" && s.mentorUid) return false;
      if (q && !s.rollNumber.toUpperCase().includes(q) && !s.name.toUpperCase().includes(q)) return false;
      return true;
    });
    return sortedBy(list, sortKey, (s) => nameFor("mentoring", { uid: s.mentorUid }, s.mentorName ?? ""));
  }, [students, search, mentorFilter, sortKey, nameFor]);

  const pickable = useMemo(() => shown.filter((s) => moveAssigned || !s.mentorUid), [shown, moveAssigned]);
  const withoutCounsellor = useMemo(() => (students ?? []).filter((s) => !s.mentorUid).length, [students]);
  const allTicked = pickable.length > 0 && pickable.every((s) => picked.has(s.id));
  const teachingMentors = mentors.filter((m) => m.teaches);
  const otherMentors = mentors.filter((m) => !m.teaches);
  // Each mentor's mentees in THIS section (the list loaded for it), not their whole-college total.
  const inSection = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of students ?? []) if (s.mentorUid) counts.set(s.mentorUid, (counts.get(s.mentorUid) ?? 0) + 1);
    return counts;
  }, [students]);
  const mentorLabel = (m: MentorOption) => {
    const name = `${nameFor("mentoring", { uid: m.uid }, m.name)}${m.isSelf ? " (You)" : ""}${m.otherDepartment && m.department ? ` (${m.department})` : ""}`;
    if (!students) return name;
    const n = inSection.get(m.uid) ?? 0;
    return `${name} · ${n} counselee${n === 1 ? "" : "s"} in this section`;
  };

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setPicked((prev) => {
      const next = new Set(prev);
      if (allTicked) pickable.forEach((s) => next.delete(s.id));
      else pickable.forEach((s) => next.add(s.id));
      return next;
    });
  }

  async function post(body: unknown) {
    const res = await fetch("/api/college/mentoring/assign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = (await res.json().catch(() => ({}))) as { assigned?: string[]; skipped?: { id: string; reason: string }[]; error?: string };
    if (!res.ok) throw new Error(d.error || "Unable to save the change");
    return d;
  }

  async function assign() {
    if (!mentorUid || picked.size === 0) return;
    setAssigning(true);
    try {
      const d = await post({ mentorUid, studentIds: [...picked], ...(moveAssigned ? { replace: true } : {}) });
      const n = d.assigned?.length ?? 0;
      const skipped = d.skipped?.length ?? 0;
      toast({
        variant: skipped > 0 ? "destructive" : "success",
        title: `${n} student${n === 1 ? "" : "s"} assigned${skipped > 0 ? `, ${skipped} skipped (${d.skipped![0].reason})` : ""}`,
      });
      setPicked(new Set());
      onChanged();
      loadMentors(sectionId);
      await loadStudents(sectionId);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to assign the students" });
    } finally {
      setAssigning(false);
    }
  }

  async function removeMentor(studentId: string) {
    setRemoving(true);
    try {
      await post({ mentorUid: null, studentIds: [studentId] });
      toast({ title: "Counsellor removed - the counselling record stays with the student" });
      loadMentors(sectionId);
      await loadStudents(sectionId);
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to remove the counsellor" });
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <p className="text-xs text-muted-foreground mb-1">Course</p>
              <Select value={courseKey} onValueChange={(v) => { setCourseKey(v); setYearKey(""); resetBelow(); }}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {courseNames.map((c) => <SelectItem key={c} value={c}>{c === "-" ? "No course set" : c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-36">
              <p className="text-xs text-muted-foreground mb-1">Year</p>
              <Select value={yearKey} disabled={!courseKey} onValueChange={(v) => { setYearKey(v); resetBelow(); }}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-56">
              <p className="text-xs text-muted-foreground mb-1">Section</p>
              <Select value={sectionId} disabled={!yearKey} onValueChange={pickSection}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {sectionOptions.map((o) => <SelectItem key={o.id} value={o.id}>{sectionLabel(o)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-full max-w-xs">
              <p className="text-xs text-muted-foreground mb-1">Counsellor</p>
              <CounsellorPicker
                value={mentorUid}
                onChange={setMentorUid}
                disabled={!sectionId}
                placeholder={sectionId ? "Select" : "Select the section first"}
                groups={[
                  { heading: "Teaching this class", options: teachingMentors.map((m) => ({ value: m.uid, label: mentorLabel(m) })) },
                  { heading: "Other faculty of the department", options: otherMentors.map((m) => ({ value: m.uid, label: mentorLabel(m) })) },
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {!sectionId && <p className="text-sm text-muted-foreground">{sections.length === 0 ? "No sections of yours to assign." : <><span className="font-medium text-foreground">No Section Selected.</span> Select a course, year, and section to view students and assign faculty counsellors.</>}</p>}
      {sectionId && !students && <p className="text-sm text-muted-foreground">Loading…</p>}

      {sectionId && students && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64">
              <p className="text-xs text-muted-foreground mb-1">Search</p>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or Regd. No" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">Counsellor status</p>
              <div className="flex gap-1.5">
                {MENTOR_FILTERS.map((f) => (
                  <Button key={f.key} size="sm" variant={mentorFilter === f.key ? "default" : "outline"} onClick={() => setMentorFilter(f.key)}>{f.label}</Button>
                ))}
              </div>
            </div>
            <SortControl value={sortKey} onChange={setSortKey} />
          </div>

          <div className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm ${withoutCounsellor > 0 ? "border-amber-300 bg-amber-50 text-amber-900" : "border-green-300 bg-green-50 text-green-900"}`}>
            <span>
              {withoutCounsellor > 0
                ? `${withoutCounsellor} of ${students.length} student${students.length === 1 ? "" : "s"} in this section ${withoutCounsellor === 1 ? "has" : "have"} no counsellor.`
                : "Every student in this section has a counsellor."}
            </span>
            {withoutCounsellor > 0 && mentorFilter !== "unassigned" && (
              <Button size="sm" variant="outline" onClick={() => { setMentorFilter("unassigned"); setMoveAssigned(false); }}>Show Only These</Button>
            )}
            <label className="ml-auto flex items-center gap-2 text-xs">
              <Checkbox checked={moveAssigned} onCheckedChange={(v) => { setMoveAssigned(v === true); setPicked(new Set()); }} aria-label="Move students who already have a counsellor" />
              Change Counsellor: also move students who already have one
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{shown.length} of {students.length} student{students.length === 1 ? "" : "s"} · {picked.size} selected</p>
            <Button onClick={() => void assign()} loading={assigning} disabled={!mentorUid || picked.size === 0 || assigning} title={mentorUid ? undefined : "Pick the counsellor first"}>
              {picked.size > 0 ? `Assign ${picked.size} student${picked.size === 1 ? "" : "s"}` : "Assign"}
            </Button>
          </div>

          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{students.length === 0 ? "No students in this section." : "No students match."}</p>
          ) : (
            <Card>
              <CardContent className="pt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-muted-foreground border-b">
                    <th className="py-2 pr-3 w-8">
                      <Checkbox checked={allTicked} disabled={pickable.length === 0} onCheckedChange={toggleAll} aria-label={moveAssigned ? "Select all shown" : "Select all shown without a counsellor"} />
                    </th>
                    <th className="py-2 pr-3 font-medium">Regd. No</th>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 font-medium">Counsellor</th>
                  </tr></thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="py-2 pr-3">
                          <Checkbox checked={picked.has(s.id)} disabled={!!s.mentorUid && !moveAssigned} onCheckedChange={() => toggle(s.id)} aria-label={`Select ${s.name}`} />
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{s.rollNumber || "—"}</td>
                        <td className="py-2 pr-3">
                          <Link href={`/hod/counselling/${s.id}`} className="hover:underline">{s.name}</Link>
                        </td>
                        <td className="py-2">
                          {s.mentorName ? (
                            <span className="inline-flex items-center gap-2">
                              <Badge variant="secondary">{nameFor("mentoring", { uid: s.mentorUid }, s.mentorName)}</Badge>
                              <button type="button" disabled={removing} onClick={() => void removeMentor(s.id)} className="text-xs text-destructive hover:underline disabled:opacity-50">Remove</button>
                            </span>
                          ) : <span className="text-muted-foreground">Not assigned</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

// One place to look students and mentors up: filter by course, year, section and mentor (all optional),
// by assigned / not assigned, or just search a name or Regd. No. Every row opens the student's
// mentoring details. Shows any student the HOD may view (the shared first year included).
function BrowseView({ mentors }: { mentors: MentorOption[] }) {
  // Settings > Website Display Name > "Student mentoring": the mentor shown by Display Name - display only.
  const { nameFor } = useFacultyDisplayNames();
  const [sections, setSections] = useState<AssignSection[]>([]);
  const [courseKey, setCourseKey] = useState("all");
  const [yearKey, setYearKey] = useState("all");
  const [sectionId, setSectionId] = useState("all");
  const [mentorUid, setMentorUid] = useState("all");
  const [mentorFilter, setMentorFilter] = useState<MentorFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("roll");
  const [search, setSearch] = useState("");
  const [fetched, setFetched] = useState<{ key: string; students: MenteeSummary[] } | null>(null);
  const [sectionsLoaded, setSectionsLoaded] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  // The class, counsellor and search filters edit a draft; the students are read when Load is chosen.
  const liveFilters = useMemo(() => ({ courseKey, yearKey, sectionId, mentorUid, search }), [courseKey, yearKey, sectionId, mentorUid, search]);
  const { applied, dirty, load } = useAppliedFilters(liveFilters);

  useEffect(() => {
    getJson<{ sections: AssignSection[] }>("/api/college/mentoring/sections?for=view")
      .then((d) => setSections(d.sections))
      .catch((e: Error) => toast({ variant: "destructive", title: `Unable to load your classes: ${e.message}` }))
      .finally(() => setSectionsLoaded(true));
  }, []);

  const courseOf = (s: AssignSection) => s.courseName || "-";
  const courseNames = useMemo(() => [...new Set(sections.map(courseOf))].sort((a, b) => a.localeCompare(b)), [sections]);
  const inCourse = useMemo(() => sections.filter((s) => courseKey === "all" || courseOf(s) === courseKey), [sections, courseKey]);
  const yearOptions = useMemo(() => [...new Set(inCourse.map((s) => s.year))].sort((a, b) => a - b), [inCourse]);
  const sectionOptions = useMemo(() => inCourse.filter((s) => yearKey === "all" || String(s.year) === yearKey), [inCourse, yearKey]);
  const sectionLabel = (s: AssignSection) => `${s.name} · ${s.department}${yearKey === "all" ? ` · Y${s.year}` : ""}`;

  const q = applied.search.trim();
  const narrowed = applied.courseKey !== "all" || applied.yearKey !== "all" || applied.sectionId !== "all";
  const appliedOptions = useMemo(
    () => sections.filter((s) => (applied.courseKey === "all" || courseOf(s) === applied.courseKey) && (applied.yearKey === "all" || String(s.year) === applied.yearKey)),
    [sections, applied.courseKey, applied.yearKey],
  );
  // What to ask the server for: the chosen section(s) when the class is narrowed, else the mentor's
  // mentees, else a name / Regd. No search. Everything else is a filter over what comes back.
  const plan = useMemo(() => {
    const classUrl = (id: string) => `/api/college/mentoring/students?for=view&sectionId=${encodeURIComponent(id)}`;
    if (applied.sectionId !== "all") return { key: `s:${applied.sectionId}`, urls: [classUrl(applied.sectionId)] };
    if (narrowed) {
      const ids = appliedOptions.map((s) => s.id);
      return { key: `c:${ids.join(",")}`, urls: ids.map(classUrl) };
    }
    if (applied.mentorUid !== "all") return { key: `m:${applied.mentorUid}`, urls: [`/api/college/mentoring/students?mentorUid=${encodeURIComponent(applied.mentorUid)}`] };
    if (q.length >= 3) return { key: `q:${q}`, urls: [`/api/college/mentoring/search?q=${encodeURIComponent(q)}`] };
    return null;
  }, [applied.sectionId, applied.mentorUid, narrowed, appliedOptions, q]);

  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    const t = setTimeout(() => {
      Promise.all(plan.urls.map((u) => getJson<{ students: MenteeSummary[] }>(u)))
        .then((all) => { if (!cancelled) setFetched({ key: plan.key, students: all.flatMap((d) => d.students) }); })
        .catch((e: Error) => { if (!cancelled) { setFetched({ key: plan.key, students: [] }); toast({ variant: "destructive", title: e.message }); } });
    }, 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [plan, refreshKey]);

  const loading = !!plan && fetched?.key !== plan.key;
  const rows = useMemo(() => {
    if (!plan || fetched?.key !== plan.key) return [];
    const needle = q.toUpperCase();
    const list = fetched.students.filter((s) => {
      if (applied.mentorUid !== "all" && s.mentorUid !== applied.mentorUid) return false;
      if (mentorFilter === "assigned" && !s.mentorUid) return false;
      if (mentorFilter === "unassigned" && s.mentorUid) return false;
      if (applied.yearKey !== "all" && String(s.year) !== applied.yearKey) return false;
      if (needle && !s.rollNumber.toUpperCase().includes(needle) && !s.name.toUpperCase().includes(needle)) return false;
      return true;
    });
    return sortedBy(list, sortKey, (s) => nameFor("mentoring", { uid: s.mentorUid }, s.mentorName ?? ""));
  }, [plan, fetched, applied.mentorUid, applied.yearKey, mentorFilter, q, sortKey, nameFor]);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-52">
              <p className="text-xs text-muted-foreground mb-1">Course</p>
              <Select value={courseKey} onValueChange={(v) => { setCourseKey(v); setYearKey("all"); setSectionId("all"); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Courses</SelectItem>
                  {courseNames.map((c) => <SelectItem key={c} value={c}>{c === "-" ? "No course set" : c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-32">
              <p className="text-xs text-muted-foreground mb-1">Year</p>
              <Select value={yearKey} onValueChange={(v) => { setYearKey(v); setSectionId("all"); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Years</SelectItem>
                  {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-52">
              <p className="text-xs text-muted-foreground mb-1">Section</p>
              <Select value={sectionId} onValueChange={setSectionId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sections</SelectItem>
                  {sectionOptions.map((o) => <SelectItem key={o.id} value={o.id}>{sectionLabel(o)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-56">
              <p className="text-xs text-muted-foreground mb-1">Counsellor</p>
              <CounsellorPicker
                value={mentorUid}
                onChange={setMentorUid}
                placeholder="Any counsellor"
                groups={[{ options: [
                  { value: "all", label: "Any counsellor" },
                  ...mentors.map((m) => ({ value: m.uid, label: `${nameFor("mentoring", { uid: m.uid }, m.name)}${m.isSelf ? " (You)" : ""}${m.otherDepartment && m.department ? ` (${m.department})` : ""} · ${m.menteeCount}` })),
                ] }]}
              />
            </div>
            <LoadButton dirty={dirty} loading={loading} onClick={() => { load(); setFetched(null); setRefreshKey((k) => k + 1); }} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64">
              <p className="text-xs text-muted-foreground mb-1">Search</p>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or Regd. No" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">Counsellor status</p>
              <div className="flex gap-1.5">
                {MENTOR_FILTERS.map((f) => (
                  <Button key={f.key} size="sm" variant={mentorFilter === f.key ? "default" : "outline"} onClick={() => setMentorFilter(f.key)}>{f.label}</Button>
                ))}
              </div>
            </div>
            <SortControl value={sortKey} onChange={setSortKey} />
          </div>
        </CardContent>
      </Card>

      {sectionsLoaded && sections.length === 0 && (
        <p className="text-sm text-amber-700">No classes were found for your department, so the Course, Year and Section lists are empty. Search by name or Regd. No meanwhile.</p>
      )}
      {!plan && <p className="text-sm text-muted-foreground">No Students Loaded. Set a course, year, section or counsellor, or type 3 or more characters of a name or Regd. No, then choose Load.</p>}
      {loading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {plan && !loading && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{rows.length} student{rows.length === 1 ? "" : "s"}</p>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No student matches.</p>
          ) : (
            <Card>
              <CardContent className="pt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-muted-foreground border-b">
                    <th className="py-2 pr-3 font-medium">Regd. No</th>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Year</th>
                    <th className="py-2 pr-3 font-medium">Section</th>
                    <th className="py-2 font-medium">Counsellor</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((s) => (
                      <tr key={s.id} className="border-b last:border-0 hover:bg-muted/40">
                        <td className="py-2 pr-3 tabular-nums">{s.rollNumber || "—"}</td>
                        <td className="py-2 pr-3"><Link href={`/hod/counselling/${s.id}`} className="font-medium text-primary hover:underline">{s.name}</Link></td>
                        <td className="py-2 pr-3">{s.year}</td>
                        <td className="py-2 pr-3">{s.section || "—"}</td>
                        <td className="py-2">{s.mentorName ? <Badge variant="secondary">{nameFor("mentoring", { uid: s.mentorUid }, s.mentorName)}</Badge> : <span className="text-muted-foreground">Not assigned</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function MyMenteesView() {
  // Settings > Website Display Name > "Student mentoring": the mentor shown by Display Name - display only.
  const { nameFor } = useFacultyDisplayNames();
  const [students, setStudents] = useState<MenteeSummary[] | null>(null);
  useEffect(() => {
    getJson<{ students: MenteeSummary[] }>("/api/college/mentoring/my-mentees")
      .then((d) => setStudents(d.students))
      .catch((e: Error) => { setStudents([]); toast({ variant: "destructive", title: e.message }); });
  }, []);
  if (!students) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <MenteeList students={students} basePath="/hod/counselling" empty="No students have been assigned to you for counselling." />;
}
