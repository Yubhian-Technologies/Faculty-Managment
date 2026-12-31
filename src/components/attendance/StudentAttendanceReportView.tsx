"use client";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { downloadCSV, toCSV } from "@/lib/utils/csv";
import { formatPercent } from "@/lib/studentAttendance/percentage";
import { applyStudentFilters, NO_FILTERS, type StudentReportFilters } from "@/lib/studentAttendance/reportFilters";
import { offeredYears } from "@/lib/college/departmentYears";
import { managedCoreCandidates, rollupDepartmentNames } from "@/lib/departments/departmentTree";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import { buildDepartmentPickOptions, departmentPickValue, dropEmptyFeederGroups, parseDepartmentPick } from "@/lib/departments/departmentPickTree";
import type { Course, Department, SectionListItem } from "@/types";
import { semesterLabel, semestersInYear, yearOfSemester } from "@/lib/college/courseYears";
import { useCourseSemesterPlan } from "@/hooks/useCourseSemesterPlan";
import { useAuth } from "@/hooks/useAuth";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { ExportMenu, RegisterDialog, StudentDetailDialog, type ExportKind } from "@/components/attendance/StudentReportExtras";
import type { DayCell, PeriodMark } from "@/lib/studentAttendance/dayRegister";
import { subjectColumnSpans } from "@/lib/subjects/subjectOrder";
import {
  buildDetailedWorkbook, buildRegisterWorkbook, buildShortageWorkbook, buildSubjectWorkbook, classesNeeded, detailedFlatTable,
  detailedPrintHtml, downloadDetailedDocx, downloadRegisterDocx, downloadShortageDocx, fileSafe, logoSrcOf, printHtml, registerPrintHtml, saveWorkbook, shortagePrintHtml, subjectLabel, subjectStats,
  type ExportCollege, type ExportMeta, type ExportSection, type RegisterSection,
} from "@/lib/studentAttendance/sectionReportExport";
import { CascadeSelect } from "@/components/shared/CascadeFilters";
import { classLevels } from "@/lib/filters/classLevels";

const ALL = "__all__";
// Below this a student is in shortage; colours the percentages in the tables.
const SHORTAGE_PERCENT = 75;

// With two or more batches ticked, the list is split under a heading per batch
// (alphabetical, "Not assigned" last); with one or none it stays a single list,
// signalled by batch === null.
function groupByBatch<T extends { labBatch?: string }>(rows: T[], batches: string[] | null): { batch: string | null; rows: T[] }[] {
  if (!batches || batches.length < 2) return [{ batch: null, rows }];
  const names = Array.from(new Set(rows.map((r) => r.labBatch ?? ""))).sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  return names.map((batch) => ({ batch, rows: rows.filter((r) => (r.labBatch ?? "") === batch) }));
}

// Percentage as a coloured pill: green at/above the shortage line, amber within
// ten points under it, red below that.
function pctBadge(p: number | null, strong = false) {
  if (p == null) return <span className="text-muted-foreground">-</span>;
  const tone = p >= SHORTAGE_PERCENT ? "bg-green-100 text-green-800" : p >= SHORTAGE_PERCENT - 10 ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
  return <span className={`inline-block min-w-14 rounded-full px-2 py-0.5 text-xs tabular-nums ${strong ? "font-semibold" : "font-medium"} ${tone}`}>{formatPercent(p)}</span>;
}

interface SubjectCol { subjectId: string; subjectName: string; subjectCode: string; shortCode?: string; type?: string; isNonTeachingLoad?: boolean }
interface ReportStudent {
  studentId: string;
  rollNumber: string;
  name: string;
  labBatch?: string;
  absentDays?: number;
  bySubject: Record<string, { held: number; attended: number; percentage: number | null; permission?: number }>;
  overall: { held: number; attended: number; percentage: number | null; permission?: number };
}
type RangeMode = "daily" | "period" | "monthly" | "tillNow";
interface RangeChoice { mode: RangeMode; date: string; from: string; to: string; month: string }
const TILL_NOW: RangeChoice = { mode: "tillNow", date: "", from: "", to: "", month: "" };
const RANGE_LABELS: Record<RangeMode, string> = { daily: "Daily", period: "Period", monthly: "Monthly", tillNow: "Till now (overall)" };
interface SectionReport { section: SectionListItem; subjects: SubjectCol[]; students: ReportStudent[] }
type ReportView = "subjects" | "summary";
const NO_COLLEGE: ExportCollege = { name: "", address: "", phone: "", logoUrl: "" };

/** The query string for a report range (shared by the report, the register and the student panel). */
function rangeParams(params: URLSearchParams, r: RangeChoice) {
  if (r.mode === "daily") { params.set("from", r.date); params.set("to", r.date); }
  else if (r.mode === "period") { params.set("from", r.from); params.set("to", r.to); }
  else if (r.mode === "monthly") { params.set("from", `${r.month}-01`); params.set("to", `${r.month}-31`); }
  else params.set("tillNow", "true");
}

/** The last day of a "YYYY-MM" month. */
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
/** Today in India as "YYYY-MM-DD". */
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

// Student attendance report: Course -> Department -> Semester -> Section,
// every one mandatory ("All sections" is an explicit choice, never a blank),
// then Load Report. There is no Year filter - the semester carries it. Semesters
// are the running numbers the course-year timings store (year 1 = 1-2, year 2 =
// 3-4 ... year 4 = 7-8), so a department only offers the semesters of the years
// it actually has sections in: the freshman department 1-2, a core department
// 3-8. Shows each student's attendance % till today, per subject and overall,
// for the chosen section - or every section of that department/semester's year
// when "All sections" is picked. Options come from the one /api/college/sections
// call, which already returns only what the signed-in role may see (an HOD only
// gets their own department tree).

/** A section as the faculty "Class Attendance" tab picks it, with the semester it is in today. */
type PickableSection = SectionListItem & { currentSemester?: number | null; previous?: boolean };

export function StudentAttendanceReportView({ title = "Student Attendance", scoped, onlyOwnYears, inchargeOnly, teaching, includePrevious = false }: {
  title?: string;
  /** Load only the sections the viewer is class incharge of, even if they also hold a wider role (the faculty "My class" tab). */
  inchargeOnly?: boolean;
  /** The viewer only sees their own slice (an HOD, a class incharge): a filter level with a single option is picked for them and hidden. */
  scoped?: boolean;
  /** Offer only the semesters of years the viewer actually has a section in (a class incharge), not every semester the department runs. */
  onlyOwnYears?: boolean;
  /** A faculty member's own classes: one Class pick (the sections they teach) and a Semester, instead of the Course / Department cascade. */
  teaching?: boolean;
  /** `teaching` only: also offer classes taught only in finished semesters. */
  includePrevious?: boolean;
}) {
  const [loadedSections, setSections] = useState<PickableSection[]>([]);
  const sections = useMemo(() => loadedSections.filter((s) => includePrevious || !s.previous), [loadedSections, includePrevious]);
  const [isLoadingSections, setIsLoadingSections] = useState(true);
  const [courseDocs, setCourseDocs] = useState<Course[]>([]);
  const [pickedCourse, setCourse] = useState("");
  // One Department pick: a department, or - listed under it - one of the core branches it holds a shared year for.
  const [pickedDeptPick, setDeptPick] = useState("");
  const { department: pickedDepartment, coreDepartment: pickedCoreDepartment } = parseDepartmentPick(pickedDeptPick);
  // The running semester number as a string, e.g. "3".
  const [semesterKey, setSemesterKey] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [reports, setReports] = useState<SectionReport[] | null>(null);
  const [loading, setLoading] = useState(false);
  // The last Load/Apply failure, kept on screen (a toast disappears in seconds
  // and is easy to miss) until the next attempt succeeds.
  const [loadError, setLoadError] = useState("");
  // What the report on screen was actually loaded/filtered with. The checkboxes
  // below are a DRAFT until "Apply filter" - editing them changes nothing yet.
  const [applied, setApplied] = useState<{ filters: StudentReportFilters; range: RangeChoice; hosteller: "yes" | "no" | null }>({ filters: NO_FILTERS, range: TILL_NOW, hosteller: null });
  const [absenteesOn, setAbsenteesOn] = useState(false);
  const [rangeOn, setRangeOn] = useState(false);
  const [range, setRange] = useState<RangeChoice>(TILL_NOW);
  const [subjectOn, setSubjectOn] = useState(false);
  const [pickedSubjects, setPickedSubjects] = useState<string[]>([]);
  const [batchOn, setBatchOn] = useState(false);
  const [pickedBatches, setPickedBatches] = useState<string[]>([]);
  const [departmentDocs, setDepartmentDocs] = useState<Department[]>([]);
  const [percentOn, setPercentOn] = useState(false);
  const [minPercent, setMinPercent] = useState("");
  const [maxPercent, setMaxPercent] = useState("");
  const [daysOn, setDaysOn] = useState(false);
  const [minDays, setMinDays] = useState("");
  const [hostellers, setHostellers] = useState(false);
  const [dayScholars, setDayScholars] = useState(false);
  const { user } = useAuth();
  const [view, setView] = useState<ReportView>("subjects");
  const [college, setCollege] = useState<ExportCollege>(NO_COLLEGE);
  const [exporting, setExporting] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [detail, setDetail] = useState<{ sectionId: string; studentId: string } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(teaching ? "/api/college/class-work-records/sections?report=1" : inchargeOnly ? "/api/college/sections?inchargeOnly=1" : "/api/college/sections");
        if (!res.ok) throw new Error("Unable to load sections");
        const json = (await res.json()) as { sections?: (PickableSection & { sectionId?: string; label?: string })[] };
        const list = teaching
          ? (json.sections ?? []).map((s) => ({ ...s, id: s.sectionId ?? "", name: s.label ?? "" }))
          : json.sections ?? [];
        setSections(list.filter((s) => !!s.id));
        // Course length (years) decides how far up the semester list goes. Best
        // effort: without it the list stops at the highest year with a section.
        try {
          const [c, d] = await Promise.all([
            fetch("/api/college/courses").then((r) => r.json() as Promise<{ courses?: Course[] }>),
            fetchDepartments().then((r) => r.json() as Promise<{ departments?: Department[] }>),
          ]);
          setCourseDocs(c.courses ?? []);
          setDepartmentDocs(d.departments ?? []);
        } catch { /* falls back to the sections' own years */ }
      } catch {
        toast({ variant: "destructive", title: "Unable to load sections" });
      } finally {
        setIsLoadingSections(false);
      }
    })();
  }, [inchargeOnly, teaching]);

  const courseKey = (s: SectionListItem) => s.courseName || s.courseId || "";
  const courses = useMemo(() => Array.from(new Set(sections.map(courseKey).filter(Boolean))).sort(), [sections]);
  // An HOD only sees their own tree, so a level with a single option is not a
  // choice: the Course filter appears only when there are several courses, the
  // Department filter only when there are sub-departments. Everyone else (the
  // Principal) always picks explicitly.
  const only = <T,>(options: T[], picked: T | ""): T | "" => (picked !== "" ? picked : scoped && options.length === 1 ? options[0] : "");
  const pickedClass = teaching ? sections.find((s) => s.id === sectionId) : undefined;
  const course = teaching ? (pickedClass ? courseKey(pickedClass) : "") : only(courses, pickedCourse);
  const inCourse = useMemo(() => sections.filter((s) => courseKey(s) === course), [sections, course]);
  // Derived from the SECTIONS for an HOD/faculty, because /api/college/sections
  // is role-scoped and the departments list is not - building this from the
  // department list for them would show one HOD the whole college.
  //
  // Principal/College Office/College Admin see the college's real department
  // list instead. Deriving theirs from sections too meant a department with no
  // sections yet simply was not offered - Basic Science and its sub-departments
  // were missing from the picker at a college that plainly has them.
  const departmentOptions = useMemo(() => {
    const fromSections = Array.from(new Set(inCourse.map((s) => s.department).filter(Boolean)));
    // Only departments that actually resolve to sections - their own, or those of a branch they manage -
    // plus a parent that organises sub-departments (picking it means "all of them"), each sub-department and
    // each core branch listed under its department. Listing every configured department offered choices that
    // could only ever come back empty. An HOD/faculty sees only what their own sections are filed under.
    const byName = [...departmentDocs].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    const candidates = scoped ? byName.filter((d) => fromSections.includes((d.name ?? "").trim())) : byName;
    const built = buildDepartmentPickOptions(candidates, departmentDocs, fromSections);
    // College-wide roles: drop the shared-year group when the feeder holds no sections of its own.
    // An HOD keeps theirs - a Basic Science HOD needs it to reach the branches they manage.
    const options = scoped ? built : dropEmptyFeederGroups(built, fromSections);
    if (scoped) {
      const known = new Set(options.map((o) => o.department));
      for (const name of fromSections.sort()) {
        if (!known.has(name)) options.push({ value: departmentPickValue(name), label: name, depth: 0, department: name, coreDepartment: "", container: false });
      }
    }
    return options.filter((o) => o.department);
  }, [inCourse, departmentDocs, scoped]);
  const departments = useMemo(() => departmentOptions.filter((o) => !o.coreDepartment).map((o) => o.department), [departmentOptions]);
  const department = teaching ? (pickedClass?.department ?? "") : course ? only(departments, pickedDepartment) : "";
  const coreDepartment = department && pickedDepartment === department ? pickedCoreDepartment : "";
  const showCourse = !scoped || courses.length !== 1;
  const showDepartment = !scoped || departments.length !== 1;
  // A section's courseId can be a duplicate Course doc merged into the one the
  // courses API returns, so match on the merged ids and the names too.
  const courseOf = (x: SectionListItem) =>
    courseDocs.find((c) => c.id === x.courseId || c.mergedCourseIds?.includes(x.courseId)
      || (!!x.courseName && c.name.toLowerCase() === x.courseName.toLowerCase()));

  // Years are assigned per course where a department runs more than one, so
  // everything below resolves against the catalogue THIS course belongs to.
  // Read off the course's own sections (not the department's - a freshman
  // department may have none) and falling back to the picked course doc.
  const catalogId = useMemo(
    () => inCourse.map(courseOf).find((c) => !!c?.catalogId)?.catalogId
      ?? courseDocs.find((c) => c.name.toLowerCase() === course.toLowerCase())?.catalogId,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inCourse, courseDocs, course]
  );

  const deptDoc = useMemo(() => departmentDocs.find((d) => d.name === department), [departmentDocs, department]);

  // The picked course's own Course doc (its semester setup decides the semester options below).
  const courseDoc = useMemo(
    () => inCourse.map(courseOf).find((c) => !!c) ?? courseDocs.find((c) => c.name.toLowerCase() === course.toLowerCase()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inCourse, courseDocs, course]
  );
  const semesterPlan = useCourseSemesterPlan(courseDoc);

  // The years this department actually runs, per Principal/College Admin's
  // Departments screen - its own, or its parent's for a sub-department that
  // carries none. See lib/college/departmentYears.ts for why.
  const assignedYears = useMemo(
    () => offeredYears(deptDoc, departmentDocs, catalogId, []),
    [deptDoc, departmentDocs, catalogId]
  );

  // The sections this department's report covers. Normally just its own, but a
  // department that MANAGES branches for a shared year owns no sections under
  // its own name at all: Basic Science - Physics manages IT and ECE, and the
  // year-1 sections it runs are filed as "Information Technology" (BSP-IT-A).
  // Matching on the department name alone left every such picker empty.
  //
  // Borrowed sections are limited to the years the manager is assigned, so
  // Basic Science - Physics gets IT's year 1 and never IT's years 2-4, which
  // belong to IT's own HOD.
  const inDepartment = useMemo(() => {
    // A parent that holds nothing itself (a container) covers its
    // sub-departments' sections too; every other department is its own name only.
    const sectionNames = inCourse.map((x) => x.department).filter(Boolean);
    const rolled = new Set(department ? rollupDepartmentNames(departmentDocs, department, sectionNames.includes(department)) : []);
    const own = inCourse.filter((x) => rolled.has(x.department) || x.department === department);
    // What it manages - its own, its sub-departments', and the sub-branches of
    // any managed branch that is itself split up (a managed "AI" whose sections
    // are filed under AIDS/AIML).
    const managed = managedCoreCandidates(departmentDocs, deptDoc);
    if (managed.length === 0 || assignedYears.length === 0) return own;
    const managedSet = new Set(managed);
    const yearSet = new Set(assignedYears);
    const borrowed = inCourse.filter(
      (x) => x.department !== department
        && managedSet.has(x.department)
        && yearSet.has(Number(x.year))
        // Narrowed to one branch when the Office picked one.
        && (!coreDepartment || x.department === coreDepartment)
    );
    return [...own, ...borrowed];
  }, [inCourse, department, departmentDocs, deptDoc, assignedYears, coreDepartment]);

  // A department offers the semesters of the years it is assigned. One given
  // years 2-4 offers 2-1 .. 4-2 and never 1-1; a freshman department given only
  // year 1 offers 1-1 and 1-2.
  //
  // This used to span year 1 (or 2) up to the COURSE's duration and offer every
  // semester in between, so a department running one year still listed all
  // eight - the picker said far more than the department teaches.
  //
  // Falls back to the years its sections are actually in when nothing is
  // assigned - a department configured before assignedYears existed, or one
  // left blank, still gets a usable list instead of an empty one.
  const semesterOptions = useMemo(() => {
    if (teaching) {
      return pickedClass
        ? semestersInYear(semesterPlan, Number(pickedClass.year)).map((sem) => ({ key: String(sem), label: semesterLabel(semesterPlan, sem) }))
        : [];
    }
    const sectionYears = Array.from(new Set(
      inDepartment.map((x) => Number(x.year)).filter((y) => Number.isFinite(y) && y >= 1)
    ));
    let years = assignedYears.length > 0 ? assignedYears : sectionYears;
    if (years.length === 0) return [];
    // Faculty see only the years they personally hold a section in.
    if (onlyOwnYears) years = years.filter((y) => sectionYears.includes(y));

    // Which semesters a year has, and how they are numbered, come from the course's own semester setup
    // (semesterPlan); a course without one gets the labelled two-per-year fallback.
    return Array.from(new Set(years))
      .sort((a, b) => a - b)
      .flatMap((y) => semestersInYear(semesterPlan, y).map((sem) => ({ key: String(sem), label: semesterLabel(semesterPlan, sem) })));
  }, [inDepartment, assignedYears, onlyOwnYears, semesterPlan, teaching, pickedClass]);
  // The year the picked semester belongs to.
  const semesterYear = semesterKey ? yearOfSemester(semesterPlan, Number(semesterKey)) : 0;
  const sectionOptions = useMemo(
    () => (teaching
      ? (pickedClass ? [pickedClass] : [])
      : inDepartment.filter((x) => Number(x.year) === semesterYear).sort((a, b) => a.name.localeCompare(b.name))),
    [inDepartment, semesterYear, teaching, pickedClass]
  );

  // Any change to a filter invalidates the report already on screen.
  function reset() {
    setReports(null);
    setLoadError("");
    setApplied({ filters: NO_FILTERS, range: TILL_NOW, hosteller: null });
    setAbsenteesOn(false); setRangeOn(false); setRange(TILL_NOW);
    setSubjectOn(false); setPickedSubjects([]); setBatchOn(false); setPickedBatches([]);
    setPercentOn(false); setMinPercent(""); setMaxPercent(""); setDaysOn(false); setMinDays("");
    setHostellers(false); setDayScholars(false);
  }
  function pickCourse(v: string) { setCourse(v); setDeptPick(""); setSemesterKey(""); setSectionId(""); reset(); }
  function pickDepartment(v: string) { setDeptPick(v); setSemesterKey(""); setSectionId(""); reset(); }
  function pickSemester(v: string) { setSemesterKey(v); setSectionId(""); reset(); }
  function pickSection(v: string) { setSectionId(v); reset(); }
  // A class brings its own year, so its current semester is pre-picked.
  function pickClass(v: string) {
    const current = sections.find((s) => s.id === v)?.currentSemester;
    setSectionId(v);
    setSemesterKey(current != null ? String(current) : "");
    reset();
  }

  const ready = !!course && !!department && !!semesterKey && !!sectionId;

  // Both or neither ticked means everyone; one narrows to that kind of student.
  const hostellerParam = hostellers === dayScholars ? null : hostellers ? "yes" : "no";

  async function fetchReports(r: RangeChoice, hosteller: "yes" | "no" | null): Promise<SectionReport[]> {
    const targets = sectionId === ALL ? sectionOptions : sectionOptions.filter((x) => x.id === sectionId);
    return Promise.all(targets.map(async (section): Promise<SectionReport> => {
      const params = new URLSearchParams({ sectionId: section.id, semester: semesterKey });
      rangeParams(params, r);
      if (hosteller) params.set("hosteller", hosteller);
      const res = await fetch(`/api/college/section-attendance-report?${params.toString()}`);
      const json = (await res.json()) as { subjects?: SubjectCol[]; students?: ReportStudent[]; college?: ExportCollege; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load report");
      if (json.college) setCollege(json.college);
      return { section, subjects: json.subjects ?? [], students: json.students ?? [] };
    }));
  }

  async function load() {
    if (!ready) return;
    setLoading(true);
    setLoadError("");
    try {
      setReports(await fetchReports(TILL_NOW, null));
      setApplied({ filters: NO_FILTERS, range: TILL_NOW, hosteller: null });
    } catch (e) {
      setReports(null);
      const message = e instanceof Error ? e.message : "Unable to load report";
      setLoadError(message);
      toast({ variant: "destructive", title: message });
    } finally {
      setLoading(false);
    }
  }

  // Subjects and lab batches the filters can offer come from the loaded report.
  const subjectOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of reports ?? []) for (const s of r.subjects) m.set(s.subjectId, s.subjectName);
    return Array.from(m.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [reports]);
  const batchOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of reports ?? []) for (const s of r.students) set.add(s.labBatch ?? "");
    return Array.from(set).sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  }, [reports]);

  function toggle(list: string[], set: (v: string[]) => void, v: string, on: boolean) {
    set(on ? [...list, v] : list.filter((x) => x !== v));
  }

  async function applyFilter() {
    const chosen: RangeChoice = rangeOn ? range : TILL_NOW;
    if (chosen.mode === "daily" && !chosen.date) { toast({ variant: "destructive", title: "Pick the day" }); return; }
    if (chosen.mode === "period" && (!chosen.from || !chosen.to || chosen.from > chosen.to)) {
      toast({ variant: "destructive", title: "Pick a valid From and To date" }); return;
    }
    if (chosen.mode === "monthly" && !chosen.month) { toast({ variant: "destructive", title: "Pick the month" }); return; }
    const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    // A ticked filter with nothing filled in used to be silently skipped, which
    // looked like "Apply filter did nothing" - say what is missing instead.
    const missing =
      subjectOn && pickedSubjects.length === 0 ? "Tick at least one subject" :
      batchOn && pickedBatches.length === 0 ? "Tick at least one batch" :
      percentOn && num(minPercent) == null && num(maxPercent) == null ? "Enter a From % and/or To %" :
      percentOn && num(minPercent) != null && num(maxPercent) != null && num(minPercent)! > num(maxPercent)! ? "From % can't be more than To %" :
      daysOn && num(minDays) == null ? "Enter the number of days absent" : "";
    if (missing) { toast({ variant: "destructive", title: missing }); return; }
    const filters: StudentReportFilters = {
      absentees: absenteesOn,
      subjectIds: subjectOn && pickedSubjects.length > 0 ? pickedSubjects : null,
      batches: batchOn && pickedBatches.length > 0 ? pickedBatches : null,
      minPercent: percentOn ? num(minPercent) : null,
      maxPercent: percentOn ? num(maxPercent) : null,
      minAbsentDays: daysOn ? num(minDays) : null,
    };
    setLoading(true);
    setLoadError("");
    try {
      const fresh = await fetchReports(chosen, hostellerParam);
      setReports(fresh);
      setApplied({ filters, range: chosen, hosteller: hostellerParam });
      const count = fresh.reduce((n, r) => n + applyStudentFilters(r.students, filters).length, 0);
      toast({ title: `Filter applied - ${count} student${count === 1 ? "" : "s"}` });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to apply filter";
      setLoadError(message);
      toast({ variant: "destructive", title: message });
    } finally {
      setLoading(false);
    }
  }

  // The filtered view of what is loaded - exactly what the table shows and the CSV exports.
  const shownReports = useMemo(
    () => (reports ?? []).map((r) => ({
      ...r,
      columns: applied.filters.subjectIds ? r.subjects.filter((s) => applied.filters.subjectIds!.includes(s.subjectId)) : r.subjects,
      rows: applyStudentFilters(r.students, applied.filters),
    })),
    [reports, applied]
  );

  const rangeText = applied.range.mode === "daily" ? `Day ${applied.range.date}`
    : applied.range.mode === "period" ? `${applied.range.from} to ${applied.range.to}`
    : applied.range.mode === "monthly" ? `Month ${applied.range.month}`
    : "Till now";

  // One line saying exactly which filters the tables below are showing.
  const appliedChips = useMemo(() => {
    const f = applied.filters;
    const parts: string[] = [];
    if (f.absentees) parts.push("Absentees only");
    if (applied.range.mode !== "tillNow") parts.push(rangeText);
    if (f.subjectIds) parts.push(`Subjects: ${subjectOptions.filter((x) => f.subjectIds!.includes(x.id)).map((x) => x.name).join(", ")}`);
    if (f.batches) parts.push(`Batch: ${f.batches.map((b) => b || "Not assigned").join(", ")}`);
    if (f.minPercent != null || f.maxPercent != null) parts.push(`Attendance ${f.minPercent ?? 0}% to ${f.maxPercent ?? 100}%`);
    if (f.minAbsentDays != null) parts.push(`Absent ${f.minAbsentDays}+ days`);
    if (applied.hosteller) parts.push(applied.hosteller === "yes" ? "Hostellers" : "Day scholars");
    return parts;
  }, [applied, subjectOptions, rangeText]);

  const semesterText = semesterOptions.find((o) => o.key === semesterKey)?.label ?? semesterKey;
  const withBatch = !!applied.filters.batches;

  // What every export is built from: exactly the rows and columns on screen.
  const exportSections = useMemo<ExportSection[]>(
    () => shownReports.map((r) => ({
      name: r.section.name,
      batch: r.section.batch,
      subjects: r.columns,
      rows: groupByBatch(r.rows, applied.filters.batches).flatMap((g) => g.rows),
    })),
    [shownReports, applied.filters.batches]
  );

  const exportMeta = useCallback((): ExportMeta => ({
    college,
    course,
    department: coreDepartment ? `${department} (${coreDepartment})` : department,
    semester: semesterText,
    period: rangeText,
    filters: appliedChips.filter((c) => c !== rangeText),
    generatedBy: user?.name ?? "",
    generatedAt: new Date(),
    threshold: SHORTAGE_PERCENT,
  }), [college, course, department, coreDepartment, semesterText, rangeText, appliedChips, user?.name]);

  const baseName = () => fileSafe(`Attendance_${course}_${semesterText}_${exportSections.map((s) => s.name).join("-")}`);

  function exportCsv() {
    const blocks: (string | number)[][] = [
      ["Student Attendance Report"],
      ["Course", course],
      ["Department", department],
      ["Semester", semesterText],
      ["Section", exportSections.map((r) => r.name).join(", ")],
      ["Period", rangeText],
      ["Filters applied", appliedChips.filter((c) => c !== rangeText).join("; ") || "None"],
      ["Date", new Date().toLocaleDateString("en-GB")],
    ];
    for (const sec of exportSections) {
      const t = detailedFlatTable(sec, SHORTAGE_PERCENT, withBatch);
      blocks.push([], t.headers, ...t.rows);
    }
    downloadCSV(toCSV(blocks.map((r) => r.map(String))), `${baseName()}.csv`);
  }

  async function handleExport(kind: ExportKind) {
    if (!reports) return;
    if (kind === "register") { setRegisterOpen(true); return; }
    if (exportSections.every((s) => s.rows.length === 0)) { toast({ variant: "destructive", title: "No students to export." }); return; }
    const meta = exportMeta();
    setExporting(true);
    try {
      if (kind === "csv") exportCsv();
      else if (kind === "detailed-xlsx") await saveWorkbook((X) => buildDetailedWorkbook(X, meta, exportSections, withBatch), `${baseName()}.xlsx`);
      else if (kind === "detailed-docx") await downloadDetailedDocx(meta, exportSections, withBatch, `${baseName()}.docx`);
      else if (kind === "shortage-xlsx") await saveWorkbook((X) => buildShortageWorkbook(X, meta, exportSections), `${baseName()}_Shortage.xlsx`);
      else if (kind === "shortage-docx") await downloadShortageDocx(meta, exportSections, `${baseName()}_Shortage.docx`);
      else if (kind === "subjects-xlsx") await saveWorkbook((X) => buildSubjectWorkbook(X, meta, exportSections), `${baseName()}_Subjects.xlsx`);
      else {
        const html = kind === "detailed-print"
          ? detailedPrintHtml(meta, exportSections, withBatch, logoSrcOf(college))
          : shortagePrintHtml(meta, exportSections, logoSrcOf(college));
        if (!printHtml(html)) toast({ variant: "destructive", title: "Unable to open the print window. Allow pop-ups for this site and try again." });
      }
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? `Unable to export: ${e.message}` : "Unable to export the report." });
    } finally {
      setExporting(false);
    }
  }

  // The register's default range: the report's own dates, else this month up to today.
  const registerDefaults = useMemo(() => {
    const r = applied.range;
    if (r.mode === "daily") return { from: r.date, to: r.date };
    if (r.mode === "period") return { from: r.from, to: r.to };
    if (r.mode === "monthly") return { from: `${r.month}-01`, to: monthEnd(r.month) };
    const today = todayIst();
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }, [applied.range]);

  async function runRegister(from: string, to: string, format: "xlsx" | "docx" | "print") {
    setExporting(true);
    try {
      const sections: RegisterSection[] = await Promise.all(shownReports.map(async (r) => {
        const params = new URLSearchParams({ sectionId: r.section.id, semester: semesterKey, from, to, detail: "days" });
        if (applied.hosteller) params.set("hosteller", applied.hosteller);
        const res = await fetch(`/api/college/section-attendance-report?${params.toString()}`);
        const json = (await res.json()) as { dates?: string[]; students?: RegisterSection["students"]; error?: string };
        if (!res.ok) throw new Error(json.error ?? "Unable to load the register");
        // The same students the report shows (its filters apply), in the same order.
        const order = new Map(groupByBatch(r.rows, applied.filters.batches).flatMap((g) => g.rows).map((x, i) => [x.studentId, i]));
        const students = (json.students ?? []).filter((x) => order.has(x.studentId)).sort((a, b) => order.get(a.studentId)! - order.get(b.studentId)!);
        return { name: r.section.name, dates: json.dates ?? [], students };
      }));
      const meta = { ...exportMeta(), period: from === to ? `Day ${from}` : `${from} to ${to}` };
      if (format === "xlsx") await saveWorkbook((X) => buildRegisterWorkbook(X, meta, sections), `${baseName()}_Register_${from}_${to}.xlsx`);
      else if (format === "docx") await downloadRegisterDocx(meta, sections, `${baseName()}_Register_${from}_${to}.docx`);
      else if (!printHtml(registerPrintHtml(meta, sections, logoSrcOf(college)))) {
        toast({ variant: "destructive", title: "Unable to open the print window. Allow pop-ups for this site and try again." });
      }
      setRegisterOpen(false);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to prepare the register." });
    } finally {
      setExporting(false);
    }
  }

  // The student panel's day-by-day list, over the report's own range.
  const detailSection = detail ? shownReports.find((r) => r.section.id === detail.sectionId) : undefined;
  const detailStudent = detailSection?.rows.find((x) => x.studentId === detail?.studentId);
  const loadPeriods = useCallback(async (studentId: string): Promise<PeriodMark[]> => {
    if (!detail) return [];
    const params = new URLSearchParams({ sectionId: detail.sectionId, semester: semesterKey, detail: "days", studentId });
    rangeParams(params, applied.range);
    const res = await fetch(`/api/college/section-attendance-report?${params.toString()}`);
    const json = (await res.json()) as { students?: { periods?: PeriodMark[]; days?: Record<string, DayCell> }[]; error?: string };
    if (!res.ok) throw new Error(json.error ?? "Unable to load the day-by-day attendance.");
    const periods = json.students?.[0]?.periods ?? [];
    // Only the subjects the report shows.
    const ids = applied.filters.subjectIds;
    return ids ? periods.filter((p) => ids.includes(p.subjectId)) : periods;
  }, [detail, semesterKey, applied.range, applied.filters.subjectIds]);

  // Back to everyone, till now: clears every draft filter and reloads.
  async function clearFilters() {
    setAbsenteesOn(false); setRangeOn(false); setRange(TILL_NOW);
    setSubjectOn(false); setPickedSubjects([]); setBatchOn(false); setPickedBatches([]);
    setPercentOn(false); setMinPercent(""); setMaxPercent(""); setDaysOn(false); setMinDays("");
    setHostellers(false); setDayScholars(false);
    await load();
  }

  // Headline numbers for what the tables below currently show.
  const stats = useMemo(() => {
    let students = 0, withPercent = 0, sum = 0, low = 0;
    for (const r of shownReports) {
      for (const row of r.rows) {
        students += 1;
        const pct = row.shown.percentage;
        if (pct != null) { withPercent += 1; sum += pct; if (pct < SHORTAGE_PERCENT) low += 1; }
      }
    }
    // Classes held (the most any student of a section had, added over sections) and the subjects with the most shortage.
    const held = shownReports.reduce((n, r) => n + Math.max(0, ...r.rows.map((x) => x.shown.held)), 0);
    const short = new Map<string, { label: string; below: number }>();
    for (const r of shownReports) {
      const st = subjectStats({ name: r.section.name, subjects: r.columns, rows: r.rows }, SHORTAGE_PERCENT);
      for (const sub of r.columns) {
        const cur = short.get(sub.subjectId) ?? { label: subjectLabel(sub), below: 0 };
        cur.below += st[sub.subjectId]?.below ?? 0;
        short.set(sub.subjectId, cur);
      }
    }
    const worst = Array.from(short.values()).filter((x) => x.below > 0).sort((a, b) => b.below - a.below).slice(0, 3);
    return { students, sections: shownReports.length, average: withPercent ? sum / withPercent : null, low, held, worst };
  }, [shownReports]);

  const filterTile = (id: string, label: string, hint: string, checked: boolean, onChange: (v: boolean) => void, body?: React.ReactNode) => (
    <div className={`rounded-lg border p-3 transition-colors ${checked ? "border-primary/40 bg-primary/5" : "bg-card"}`}>
      <div className="flex items-start gap-2.5">
        <Checkbox id={id} className="mt-0.5" checked={checked} onCheckedChange={(v) => onChange(v === true)} />
        <div className="min-w-0">
          <Label htmlFor={id} className="cursor-pointer text-sm font-medium leading-none">{label}</Label>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      {checked && body && <div className="mt-3 space-y-2 border-t pt-3 sm:pl-6">{body}</div>}
    </div>
  );
  const optionRow = (id: string, label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <div key={id} className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal">{label}</Label>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{teaching
          ? "Select a class you teach to view the attendance of all its subjects. A date range can be applied once the report is loaded."
          : "Select the course, semester, and section to view the attendance report."}</p>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          {isLoadingSections ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => <div key={i} className="h-16 animate-pulse rounded-md border bg-muted/30" />)}
            </div>
          ) : sections.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sections are available to you yet.</p>
          ) : teaching ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <CascadeSelect items={sections} levels={classLevels} getId={(x) => x.id ?? ""} value={sectionId} onChange={pickClass} idPrefix="sar-class" className="contents" />
              <div className="space-y-1.5">
                <Label>Semester</Label>
                <Select value={semesterKey} onValueChange={(v) => { setSemesterKey(v); reset(); }} disabled={!sectionId}>
                  <SelectTrigger><SelectValue placeholder="Select a semester" /></SelectTrigger>
                  <SelectContent>{semesterOptions.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {showCourse && <div className="space-y-1.5">
                <Label>Course</Label>
                <Select value={course} onValueChange={pickCourse}>
                  <SelectTrigger><SelectValue placeholder="Select a course" /></SelectTrigger>
                  <SelectContent>{courses.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>}
              {showDepartment && <div className="space-y-1.5">
                <Label>Department</Label>
                <DepartmentPickSelect
                  value={coreDepartment ? departmentPickValue(department, coreDepartment) : department}
                  onChange={pickDepartment} options={departmentOptions} hideAll disabled={!course}
                  placeholder="Select a department" className="w-full"
                />
              </div>}
              <div className="space-y-1.5">
                <Label>Semester</Label>
                <Select value={semesterKey} onValueChange={pickSemester} disabled={!department}>
                  <SelectTrigger><SelectValue placeholder="Select a semester" /></SelectTrigger>
                  <SelectContent>{semesterOptions.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Section</Label>
                <Select value={sectionId} onValueChange={pickSection} disabled={!semesterKey}>
                  <SelectTrigger><SelectValue placeholder="Select a section" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All Sections</SelectItem>
                    {sectionOptions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}{s.batch ? ` · ${s.batch}` : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => void load()} disabled={!ready || loading}>{loading && !reports ? "Loading…" : "Load Report"}</Button>
            {!ready && !isLoadingSections && sections.length > 0 && (
              <p className="text-xs text-muted-foreground">{teaching ? "Select a class and semester to load the report." : "Select a course, department, semester and section to load the report."}</p>
            )}
          </div>
        </CardContent>
      </Card>

      {reports && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Filters</CardTitle>
            <p className="text-xs text-muted-foreground">Select the filters you need, enter their values, then choose Apply Filter.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filterTile("f-absentees", "Absentees only", "Students who missed at least one period", absenteesOn, setAbsenteesOn)}

              {filterTile("f-range", "Date range", "Daily, period, monthly or overall", rangeOn, setRangeOn, (
                <>
                  <Select value={range.mode} onValueChange={(v) => setRange({ ...range, mode: v as RangeMode })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(RANGE_LABELS) as RangeMode[]).map((m) => <SelectItem key={m} value={m}>{RANGE_LABELS[m]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {range.mode === "daily" && <Input type="date" aria-label="Day" value={range.date} onChange={(e) => setRange({ ...range, date: e.target.value })} />}
                  {range.mode === "monthly" && <Input type="month" aria-label="Month" value={range.month} onChange={(e) => setRange({ ...range, month: e.target.value })} />}
                  {range.mode === "period" && (
                    <div className="grid grid-cols-2 gap-2">
                      <Input type="date" aria-label="From" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} />
                      <Input type="date" aria-label="To" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
                    </div>
                  )}
                </>
              ))}

              {filterTile("f-subject", "Subject-wise", "Show and calculate on chosen subjects only", subjectOn, setSubjectOn, (
                <>
                  {subjectOptions.length === 0 && <p className="text-xs text-muted-foreground">No subjects.</p>}
                  {subjectOptions.map((sub) => optionRow(`f-sub-${sub.id}`, sub.name, pickedSubjects.includes(sub.id), (on) => toggle(pickedSubjects, setPickedSubjects, sub.id, on)))}
                </>
              ))}

              {filterTile("f-batch", "Batch-wise", "Lab batch of the student", batchOn, setBatchOn, (
                <>{batchOptions.map((b) => optionRow(`f-batch-${b || "none"}`, b || "Not assigned", pickedBatches.includes(b), (on) => toggle(pickedBatches, setPickedBatches, b, on)))}</>
              ))}

              {filterTile("f-percent", "Attendance % range", "From and to, both inclusive", percentOn, setPercentOn, (
                <div className="grid grid-cols-2 gap-2">
                  <Input type="number" min={0} max={100} placeholder="From %" aria-label="From %" value={minPercent} onChange={(e) => setMinPercent(e.target.value)} />
                  <Input type="number" min={0} max={100} placeholder="To %" aria-label="To %" value={maxPercent} onChange={(e) => setMaxPercent(e.target.value)} />
                </div>
              ))}

              {filterTile("f-days", "Absent for days", "Whole days absent, at least this many", daysOn, setDaysOn, (
                <div className="flex items-center gap-2">
                  <Input type="number" min={1} className="w-24" aria-label="Days absent" value={minDays} onChange={(e) => setMinDays(e.target.value)} />
                  <span className="text-sm text-muted-foreground">or more days</span>
                </div>
              ))}

              <div className="rounded-lg border bg-card p-3 md:col-span-2 xl:col-span-3">
                <p className="text-sm font-medium leading-none">Students</p>
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                  {optionRow("f-all", "All", hostellers === dayScholars, (on) => { if (on) { setHostellers(false); setDayScholars(false); } })}
                  {optionRow("f-host", "Hostellers", hostellers && !dayScholars, (on) => { setHostellers(on); if (on) setDayScholars(false); })}
                  {optionRow("f-day", "Day scholars", dayScholars && !hostellers, (on) => { setDayScholars(on); if (on) setHostellers(false); })}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void applyFilter()} disabled={loading}>{loading ? "Applying…" : "Apply filter"}</Button>
              <Button variant="outline" onClick={() => void clearFilters()} disabled={loading}>Clear filters</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {loadError && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          Unable to load the report: {loadError}
        </div>
      )}
      {loading && !reports && <div className="h-24 animate-pulse rounded-md border bg-muted/30" />}
      {reports && reports.length === 0 && (
        <p className="text-sm text-muted-foreground">No sections for this selection.</p>
      )}

      {reports && reports.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">Showing:</span>
            {appliedChips.length === 0
              ? <Badge variant="secondary">Everyone · till now</Badge>
              : appliedChips.map((c) => <Badge key={c} variant="in_progress">{c}</Badge>)}
            {/* View switch and Export, hard right, directly above the tables they act on. */}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <SegmentedTabs
                value={view}
                onChange={(k) => setView(k as ReportView)}
                options={[{ key: "subjects", label: "Subject-wise" }, { key: "summary", label: "Summary" }]}
              />
              <ExportMenu onPick={(k) => void handleExport(k)} busy={exporting} threshold={SHORTAGE_PERCENT} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            {[
              { label: "Students", value: String(stats.students) },
              { label: "Sections", value: String(stats.sections) },
              { label: "Classes Held", value: String(stats.held) },
              { label: "Average Attendance", value: stats.average == null ? "-" : `${stats.average.toFixed(1)}%` },
              { label: `Below ${SHORTAGE_PERCENT}%`, value: String(stats.low), tone: stats.low > 0 ? "text-red-600" : "" },
              { label: "Most Shortage In", value: stats.worst.length ? stats.worst.map((w) => `${w.label} (${w.below})`).join(", ") : "-", small: true },
            ].map((t) => (
              <div key={t.label} className="rounded-lg border bg-card px-4 py-3">
                <p className="text-xs text-muted-foreground">{t.label}</p>
                <p className={`mt-1 font-semibold tabular-nums ${t.small ? "text-sm leading-snug" : "text-2xl"} ${t.tone ?? ""}`}>{t.value}</p>
              </div>
            ))}
          </div>
        </>
      )}

      {shownReports.map((r) => {
        let serial = 0;
        const subjectsView = view === "subjects";
        const stat = subjectStats({ name: r.section.name, subjects: r.columns, rows: r.rows }, SHORTAGE_PERCENT);
        const tailCols = subjectsView ? 6 : 7;
        const colCount = 3 + (subjectsView ? r.columns.length : 0) + tailCols;
        const spans = subjectsView ? subjectColumnSpans(r.columns, (s) => ({ type: s.type, isNonTeachingLoad: s.isNonTeachingLoad, name: s.subjectName })) : [];
        // With block headings above the subjects the header is two rows; the other columns span both.
        const headRows = spans.length > 0 ? 2 : 1;
        const th = "px-3 py-2.5 font-medium";
        // Regd. No and Name stay in view while the subject columns scroll sideways.
        // The pinned columns need a SOLID background (bg-inherit took the row's see-through hover tint, and the header
        // row has none of its own), or the subject columns show through them while the table scrolls sideways.
        const stick1 = "sticky left-0 z-[1] w-12 min-w-12 bg-background group-hover/row:bg-slate-50";
        const stick2 = "sticky left-12 z-[1] w-32 min-w-32 bg-background group-hover/row:bg-slate-50";
        const stick3 = "sticky left-44 z-[1] min-w-44 bg-background group-hover/row:bg-slate-50 shadow-[1px_0_0_0_var(--border)]";
        const headStick = "!bg-muted z-[2]";
        return (
        <Card key={r.section.id} className="overflow-hidden">
          <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 border-b bg-muted/30 py-3">
            <CardTitle className="text-base">Section {r.section.name}{r.section.batch ? <span className="ml-2 font-normal text-muted-foreground">{r.section.batch}</span> : null}</CardTitle>
            <span className="text-xs text-muted-foreground">{rangeText} · {r.rows.length} student{r.rows.length === 1 ? "" : "s"}</span>
          </CardHeader>
          <CardContent className="max-h-[70vh] overflow-auto p-0">
            {r.rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">No students match these filters.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th rowSpan={headRows} className={`${th} ${stick1} ${headStick}`}>S.No</th>
                    <th rowSpan={headRows} className={`${th} ${stick2} ${headStick}`}>Regd. No</th>
                    <th rowSpan={headRows} className={`${th} ${stick3} ${headStick}`}>Name</th>
                    {spans.map((b) => (
                      <th key={b.label} colSpan={b.count} scope="colgroup" className="border-x border-b px-3 py-2 text-center font-semibold text-foreground">{b.label}</th>
                    ))}
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`}>{subjectsView ? "Total" : "Attended / Held"}</th>
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`} title="Periods on a permission (counted as attended)">Permission</th>
                    {!subjectsView && <th className={`${th} whitespace-nowrap text-center`}>Absent Periods</th>}
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`}>Days Absent</th>
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`}>Overall</th>
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`} title={`Further classes to attend, missing none, to reach ${SHORTAGE_PERCENT}%`}>To {SHORTAGE_PERCENT}%</th>
                    <th rowSpan={headRows} className={`${th} whitespace-nowrap text-center`}>Batch</th>
                  </tr>
                  {spans.length > 0 && (
                    <tr>
                      {r.columns.map((sub) => (
                        <th key={sub.subjectId} title={`${sub.subjectName}${sub.subjectCode ? ` (${sub.subjectCode})` : ""}`} className={`${th} whitespace-nowrap text-center normal-case`}>{subjectLabel(sub)}</th>
                      ))}
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y">
                  {groupByBatch(r.rows, applied.filters.batches).map((g) => (
                    <Fragment key={g.batch ?? "all"}>
                      {g.batch != null && (
                        <tr className="bg-primary/5">
                          <th colSpan={colCount} scope="colgroup" className="px-4 py-2 text-left text-sm font-semibold">
                            {g.batch || "Not assigned"}
                            <span className="ml-2 text-xs font-normal text-muted-foreground">{g.rows.length} student{g.rows.length === 1 ? "" : "s"}</span>
                          </th>
                        </tr>
                      )}
                      {g.rows.map((st) => {
                        const low = st.shown.percentage != null && st.shown.percentage < SHORTAGE_PERCENT;
                        const needed = classesNeeded(st.shown.attended, st.shown.held, SHORTAGE_PERCENT);
                        return (
                        <tr key={st.studentId} className="group/row bg-background hover:bg-slate-50">
                          <td className={`px-3 py-2 tabular-nums ${stick1}`}>{++serial}</td>
                          <td className={`whitespace-nowrap px-3 py-2 tabular-nums ${stick2}`}>{st.rollNumber}</td>
                          <td className={`px-3 py-2 ${stick3}`}>
                            <button type="button" onClick={() => setDetail({ sectionId: r.section.id, studentId: st.studentId })}
                              className={`text-left font-medium underline-offset-2 hover:underline ${low ? "text-red-600" : ""}`} title="Open this student's day-by-day attendance">
                              {st.name}
                            </button>
                          </td>
                          {subjectsView && r.columns.map((sub) => {
                            const v = st.bySubject[sub.subjectId];
                            return (
                              <td key={sub.subjectId} className="whitespace-nowrap px-2 py-2 text-center">
                                {v && v.held > 0 ? (
                                  <div className="flex flex-col items-center gap-0.5">
                                    {pctBadge(v.percentage)}
                                    <span className="text-[11px] tabular-nums text-muted-foreground">{v.attended}/{v.held}</span>
                                    {!!v.permission && <span className="text-[11px] tabular-nums text-amber-700">Perm. {v.permission}</span>}
                                  </div>
                                ) : <span className="text-muted-foreground">-</span>}
                              </td>
                            );
                          })}
                          <td className="whitespace-nowrap px-3 py-2 text-center tabular-nums">{st.shown.attended}/{st.shown.held}</td>
                          <td className="px-3 py-2 text-center tabular-nums">{st.shown.permission}</td>
                          {!subjectsView && <td className="px-3 py-2 text-center tabular-nums">{st.shown.held - st.shown.attended}</td>}
                          <td className="px-3 py-2 text-center tabular-nums">{st.absentDays ?? 0}</td>
                          <td className="px-3 py-2 text-center">{pctBadge(st.shown.percentage, true)}</td>
                          <td className={`px-3 py-2 text-center tabular-nums ${needed ? "font-medium text-amber-700" : "text-muted-foreground"}`}>{needed == null ? "-" : needed || "-"}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-center text-xs text-muted-foreground">{st.labBatch || "-"}</td>
                        </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
                {subjectsView && r.columns.length > 0 && (
                  <tfoot className="border-t-2 bg-muted/50 text-xs">
                    {[
                      { label: "Classes Held", value: (id: string) => String(stat[id]?.held ?? 0) },
                      { label: "Class Average", value: (id: string) => (stat[id]?.average == null ? "-" : `${stat[id].average!.toFixed(1)}%`) },
                      { label: `Below ${SHORTAGE_PERCENT}%`, value: (id: string) => String(stat[id]?.below ?? 0), tone: (id: string) => ((stat[id]?.below ?? 0) > 0 ? "text-red-600" : "") },
                    ].map((f) => (
                      <tr key={f.label}>
                        <th colSpan={3} scope="row" className="sticky left-0 z-[1] bg-muted px-3 py-2 text-right font-medium">{f.label}</th>
                        {r.columns.map((sub) => (
                          <td key={sub.subjectId} className={`px-2 py-2 text-center font-medium tabular-nums ${f.tone?.(sub.subjectId) ?? ""}`}>{f.value(sub.subjectId)}</td>
                        ))}
                        <td colSpan={tailCols} />
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
            )}
          </CardContent>
        </Card>
        );
      })}

      <RegisterDialog
        open={registerOpen}
        onOpenChange={setRegisterOpen}
        defaultFrom={registerDefaults.from}
        defaultTo={registerDefaults.to}
        busy={exporting}
        onRun={(from, to, format) => void runRegister(from, to, format)}
      />
      {detail && detailStudent && detailSection && (
        <StudentDetailDialog
          key={`${detail.sectionId}:${detail.studentId}`}
          student={{ ...detailStudent, section: detailSection.section.name }}
          subjects={detailSection.columns}
          threshold={SHORTAGE_PERCENT}
          rangeText={rangeText}
          loadPeriods={loadPeriods}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
