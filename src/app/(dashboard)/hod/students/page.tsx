"use client";

import { MentorFilterSelect, type MentorOptions } from "@/components/students/MentorFilterSelect";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { toRoman } from "@/lib/academic/format";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Shuffle, Pencil, ArrowRightLeft, CalendarCheck, Search, Users, Download } from "lucide-react";
import { ExportStudentsDialog } from "@/components/students/ExportStudentsDialog";
import { StudentsPageHeader } from "@/components/students/StudentsPageHeader";
import type { Column } from "@/components/shared/DataTable";
import { Pagination } from "@/components/shared/Pagination";
import { EmptyState } from "@/components/shared/EmptyState";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { yearOptionsForDepartment, yearOptionsForCourse } from "@/components/students/RosterFieldInputs";
import { StudentStrengthDashboard } from "@/components/students/StudentStrengthDashboard";
import { StudentsViewTabs } from "@/components/students/StudentsViewTabs";
import { ApproverInbox } from "@/components/gatePasses/ApproverInbox";
import { LabBatchesBoard } from "@/components/students/LabBatchesBoard";
import { SemesterPromotionPanel } from "@/components/students/SemesterPromotionPanel";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";
import { noOwnSectionsChildren, type DepartmentWithId } from "@/lib/college/academicStructure";
import { yearOrdinalLabel } from "@/lib/college/academicYears";
import { disambiguateSectionLabels, sectionFeedsTarget } from "@/lib/sections/sectionLabel";
import { sectionsAcceptingAll } from "@/lib/students/sectionMove";
import type { Department, Course, AcademicYear } from "@/types";
import type { StudentRow, SectionRow } from "@/components/students/hod/types";
import { EditStudentDialog } from "@/components/students/hod/EditStudentDialog";
import { AssignStudentDialog } from "@/components/students/hod/AssignStudentDialog";
import { selectableYears } from "@/lib/college/courseYears";
import { rollupDepartmentNamesForPick } from "@/lib/departments/departmentTree";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import {
  buildDepartmentPickOptions, departmentPickValue, parseDepartmentPick,
} from "@/lib/departments/departmentPickTree";
import { useSectionDepartmentState } from "@/hooks/useSectionDepartments";
import { Missing, PctCell, StudentQuickPanel, StudentsOverview, TodayStatus, type OverviewStudent } from "@/components/students/hod/StudentsOverview";
import {
  HOD_STUDENTS_LIST_PATH,
  buildHodStudentsListUrl,
  parseHodStudentsListState,
  withHodStudentsBack,
} from "@/lib/students/hodListReturn";


type BulkMode = "move" | "unassign";
// Response of POST /api/college/students/bulk-move (a dry run returns the plan
// without writing anything).
interface BulkPlan {
  moves: { id: string; name: string; rollNumber: string; from: string; to: string }[];
  skipped: { id: string; name: string; reason: string }[];
}

const STATUS_VARIANTS: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  REGULAR: "default",
  DETAINED: "outline",
  GRADUATED: "secondary",
};

// Selection checkboxes on this list (header "select all" + every row) - same
// treatment as hod/faculty/page.tsx's own SELECT_CHECKBOX_CLASS: a bit larger
// than the shared Checkbox default, with a clear 2px black border and a white
// fill so an unchecked box reads against the white table. Applied via
// className here so the shared Checkbox - used across the app - keeps its
// default look everywhere else.
const SELECT_CHECKBOX_CLASS =
  "h-5 w-5 border-2 border-black bg-white hover:border-primary [&_svg]:h-3.5 [&_svg]:w-3.5 " +
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary " +
  "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground";

// Students (view: cards, attendance, mentor, mobile - no allocation tools), Students Allocation (Distribute, select,
// Move / Assign, the incoming lists - a plain list), the live Strength report
// (components/students/StudentStrengthDashboard.tsx), Lab Batches, Semester Promotion and Detained & Discontinued
// (tabs, as on the Principal's Students Data page; their old pages /hod/students/batches, /hod/semester-promotion and
// /hod/detained-students still work) and Gate Passes.
const HOD_VIEWS = [
  { key: "roster", label: "Students" },
  { key: "allocation", label: "Students Allocation" },
  { key: "strength", label: "Student Strength" },
  { key: "labBatches", label: "Lab Batches" },
  { key: "promotion", label: "Semester Promotion" },
  { key: "detained", label: "Detained & Discontinued" },
  { key: "gatePasses", label: "Gate Passes" },
] as const;

function HodStudentsContent() {
  const router = useRouter();
  // The list's state as the address bar describes it: what the list was showing
  // (filters, search, page, page size) when a student's profile was opened from
  // it, or when the page was refreshed. Read once, on arrival; the list then
  // mirrors its own state back into the URL (listUrl below).
  const searchParams = useSearchParams();
  // Opening the page (no saved list in the URL) loads every student of the HOD's departments straight away - the
  // list is paged on the server, so this reads one page, not the department.
  const [restored] = useState(() => {
    const s = parseHodStudentsListState(searchParams);
    return s.load ? s : { ...s, load: true };
  });
  // Only the CURRENT PAGE of the roster (or of the read-only incoming list) is
  // ever held here - never the whole department. The list is fetched on Load
  // and paged on the server (see lib/students/hodPagedList.ts); everything that
  // used to be derived from the full list now has its own on-demand source.
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [unassignedTotal, setUnassignedTotal] = useState(0);
  // A list restored on an incoming (pre-registered) department opens on the Allocation view, where that picker lives.
  const [view, setView] = useState<(typeof HOD_VIEWS)[number]["key"]>(restored.freshmanView !== "none" ? "allocation" : "roster");
  const allocating = view === "allocation";
  const [page, setPage] = useState(restored.page);
  const [pageSize, setPageSize] = useState(restored.pageSize);
  // A restored list loads itself on arrival (no second press of Load), so it
  // starts out loading rather than flashing the empty state.
  const [isFetching, setIsFetching] = useState(restored.load);
  const [search, setSearch] = useState(restored.search);
  // The pickers below are a DRAFT; nothing is read until Load. `applied` is what the last Load asked
  // for (and what the table and the URL show); `nonce` makes a repeat Load re-read.
  type Applied = { view: string; dept: string; core: string; course: string; year: string; search: string; rollFrom: string; rollTo: string; mentor?: string; entry?: string; nonce: number };
  // Mentor filter (lib/students/mentorFilter.ts): "all", NO_MENTOR or a mentor's uid; choices from the last list response.
  const [mentorFilter, setMentorFilter] = useState("all");
  const [mentorName, setMentorName] = useState("");
  const [mentorOptions, setMentorOptions] = useState<MentorOptions | null>(null);
  // Student Type: "all", "regular" or "lateral" (lib/students/principalView.ts studentEntryType).
  const [entryFilter, setEntryFilter] = useState("all");
  const [applied, setApplied] = useState<Applied | null>(() =>
    restored.load
      ? {
        view: restored.freshmanView, dept: restored.deptFilter, core: restored.coreDeptFilter, course: restored.courseFilter,
        year: restored.yearFilter, search: restored.search.trim().toLowerCase(),
        rollFrom: restored.rollFrom, rollTo: restored.rollTo, nonce: 0,
      }
      : null
  );
  const hasLoaded = applied !== null;
  // Overview (number cards, section cards, quick filters) and the per-student figures it brings for the table.
  const [overviewRows, setOverviewRows] = useState<Record<string, OverviewStudent> | null>(null);
  const [overviewFocus, setOverviewFocus] = useState(false);
  const [panelId, setPanelId] = useState<string | null>(null);
  const overviewQuery = useMemo(() => {
    const q = new URLSearchParams();
    if (!applied || applied.view !== "none") return "";
    if (applied.dept !== "all") q.set("department", applied.dept);
    if (applied.core !== "all") q.set("coreDepartment", applied.core);
    if (applied.course !== "all") q.set("course", applied.course);
    if (applied.year !== "all") q.set("year", applied.year);
    return q.toString();
  }, [applied]);
  const appliedView = applied?.view ?? "none";
  // The list request returns every matching id (signed, in display order) plus
  // one page; later pages are fetched by id, so paging reads only that page's
  // documents. Rows already fetched are kept, so revisiting a page is free.
  const orderedIds = useRef<string[]>([]);
  const rowCache = useRef(new Map<string, StudentRow>());
  const pageSizeRef = useRef(restored.pageSize);
  // Set after the page changes a student / section, so the next list read skips the short server-side roster cache.
  const freshNext = useRef(false);
  // The page the first load of a restored list opens on; every later load
  // starts from page 1 again. Cleared once a load has succeeded (not when it
  // starts), so a repeated effect run still asks for the same page.
  const restorePageRef = useRef(restored.load ? restored.page : 1);
  const requestSeq = useRef(0);
  // Department names this HOD's students can be filed under, and the Freshman's
  // Departments currently holding students pre-registered to them - both from
  // the cheap hodMeta request, not from reading the roster.
  const [metaDepartmentNames, setMetaDepartmentNames] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [freshmanDeptOptions, setFreshmanDeptOptions] = useState<string[]>([]);
  // Unassigned students only (section == "") - the Distribute dialog's cohort,
  // fetched when it opens.
  const [unassignedStudents, setUnassignedStudents] = useState<StudentRow[]>([]);
  const [isCohortLoading, setIsCohortLoading] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // One Department pick: sub-departments and core branches are listed under their department.
  const [deptPick, setDeptPick] = useState(
    departmentPickValue(restored.deptFilter === "all" ? "" : restored.deptFilter, restored.coreDeptFilter === "all" ? "" : restored.coreDeptFilter)
  );
  const { department: pickedDept, coreDepartment: pickedCore } = parseDepartmentPick(deptPick);
  const deptFilter = pickedDept || "all";
  const coreDeptFilter = pickedCore || "all";
  // Matches the College Office Students page's own filter row (Course/
  // Department/Year) - this table previously only offered Department, with no
  // way to narrow a large mixed roster down to one course or year at a glance.
  const [courseFilter, setCourseFilter] = useState(restored.courseFilter);
  const [yearFilter, setYearFilter] = useState(restored.yearFilter);
  // "none" = the normal, manageable roster below (this HOD's own students -
  // accessLevel "primary"). Any other value is one of the Freshman's
  // Departments currently holding students pre-registered toward one of this
  // HOD's own departments (Core Dept) - switches the table to a READ-ONLY
  // view of just those. Same data the old, separate "First Year Students"
  // page showed; folded in here as an explicit view switch instead of its own
  // route, and still deliberately view-only (no Assign/Edit) - these aren't
  // this HOD's students to manage until they're actually distributed/
  // promoted into one of their own real sections.
  const [freshmanView, setFreshmanView] = useState(restored.freshmanView);

  const [distributeOpen, setDistributeOpen] = useState(false);
  const [distDept, setDistDept] = useState("");
  // The real branch to route through, when distDept is a shared-first-year
  // grouping department (e.g. "BS-Mathematics") whose sections are filed under
  // the branches it manages (e.g. "cse"), never under itself.
  const [distBranch, setDistBranch] = useState("");
  const [distYear, setDistYear] = useState("");
  // Only asked for when the filtered unassigned cohort itself spans more than
  // one course (distCohortCourseIds below) - a department running two courses
  // (e.g. B.Tech and M.Tech) can have unassigned students pending for both at
  // once, and target sections must be scoped to exactly one (see
  // StudentRecord.courseId's doc-comment).
  const [distCourseId, setDistCourseId] = useState("");
  const [distSectionIds, setDistSectionIds] = useState<string[]>([]);
  const [isDistributing, setIsDistributing] = useState(false);

  const [editTarget, setEditTarget] = useState<StudentRow | null>(null);
  const [editRoll, setEditRoll] = useState("");
  const [editStatus, setEditStatus] = useState("REGULAR");
  const [editLabBatch, setEditLabBatch] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Per-student section assignment - the same move the bulk Distribute dialog
  // does for a whole cohort, but for one student at a time (e.g. placing the
  // handful left over after an uneven bulk split, or moving someone who was
  // sectioned wrong). Reuses students/[id] PATCH's targetSectionId move, which
  // already corrects `department` to the section's own and resolves/clears
  // secondaryDepartment - the single-student counterpart of the bulk fix above.
  const [assignTarget, setAssignTarget] = useState<StudentRow | null>(null);
  const [assignSectionId, setAssignSectionId] = useState("");
  const [isAssigning, setIsAssigning] = useState(false);
  const [isUnassigning, setIsUnassigning] = useState(false);

  // Manual multi-select Move / Assign / Unassign. Selection is tracked by id
  // (with the row it was ticked from - the list is paged, so the row may not be
  // on screen any more) but only ever ACTED ON through the rows matching the
  // current filters (selectedStudents below), so a row hidden by a filter can
  // never be moved by accident.
  const [selectedRows, setSelectedRows] = useState<Map<string, StudentRow>>(new Map());
  const selectedIds = useMemo(() => new Set(selectedRows.keys()), [selectedRows]);
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null);
  const [bulkSectionId, setBulkSectionId] = useState("");
  const [bulkPlan, setBulkPlan] = useState<BulkPlan | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isBulkApplying, setIsBulkApplying] = useState(false);
  // "Select by Regd. No range" - adds every currently-visible (filtered)
  // student whose rollNumber falls between these two, inclusive, to the
  // existing selection (never replaces it, so it composes with ticking
  // individual rows or a previous range). Plain string comparison, not
  // numeric - a real Regd. No is an alphanumeric code (e.g.
  // "23471A0427"), and as long as the two ends share the same prefix/width
  // (the normal case for one section's contiguous block), lexicographic
  // order matches numeric order on the varying suffix.
  // The same two boxes also narrow the list itself: "View Range" (or Load /
  // Refresh) applies them as `applied.rollFrom/rollTo`, so only that block of
  // Regd. Nos is listed. Either end may be left blank for an open range.
  const [rollFrom, setRollFrom] = useState(restored.rollFrom);
  const [rollTo, setRollTo] = useState(restored.rollTo);

  // Filter options and the Freshman's Department switch - the small
  // collections plus one cheap hodMeta request. No student is read here: the
  // roster itself only loads when Load is pressed.
  async function loadMetadata() {
    setIsLoading(true);
    try {
      const [deptsRes, coursesRes, yearsRes, metaRes] = await Promise.all([
        fetchDepartments().then((r) => r.json() as Promise<{ departments: Department[] }>),
        fetch("/api/college/courses").then((r) => r.json() as Promise<{ courses?: Course[] }>).catch(() => ({ courses: [] })),
        fetch("/api/college/academic-years").then((r) => r.json() as Promise<{ academicYears?: AcademicYear[] }>).catch(() => ({ academicYears: [] })),
        fetch("/api/college/students?hodMeta=1").then((r) => r.json() as Promise<{ departmentNames?: string[]; freshmanDepartments?: string[] }>),
      ]);
      setDepartments(deptsRes.departments ?? []);
      setCourses(coursesRes.courses ?? []);
      setAcademicYears(yearsRes.academicYears ?? []);
      setMetaDepartmentNames(metaRes.departmentNames ?? []);
      setFreshmanDeptOptions(metaRes.freshmanDepartments ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load students" });
    } finally {
      setIsLoading(false);
    }
  }

  const sectionsLoaded = useRef(false);
  async function loadSections() {
    try {
      const res = await fetch("/api/college/sections").then((r) => r.json() as Promise<{ sections: SectionRow[] }>);
      setSections(res.sections ?? []);
      sectionsLoaded.current = true;
    } catch {
      toast({ variant: "destructive", title: "Unable to load sections" });
    }
  }

  useEffect(() => {
    // Wrapped so the loader's setState calls aren't synchronously reachable
    // from the effect body (react-hooks/set-state-in-effect).
    // A restored list is already loading itself; its sections (for the Assign /
    // Move / Distribute dialogs) are read the same way Load would have.
    void (async () => {
      await Promise.all([loadMetadata(), restored.load ? loadSections() : Promise.resolve()]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The Department/Course/Year filters (or, in the Freshman's Department view,
  // which department's incoming students) as query params.
  const filterQuery = useCallback((): URLSearchParams => {
    const params = new URLSearchParams();
    if (!applied) return params;
    if (applied.rollFrom) params.set("rollFrom", applied.rollFrom);
    if (applied.rollTo) params.set("rollTo", applied.rollTo);
    if (applied.mentor && applied.mentor !== "all") params.set("mentor", applied.mentor);
    if (applied.entry && applied.entry !== "all") params.set("entry", applied.entry);
    if (applied.view !== "none") {
      params.set("incoming", applied.view);
      return params;
    }
    if (applied.dept !== "all") params.set("department", applied.dept);
    if (applied.core !== "all") params.set("coreDepartment", applied.core);
    if (applied.course !== "all") params.set("course", applied.course);
    if (applied.year !== "all") params.set("year", applied.year);
    return params;
  }, [applied]);

  const executeLoad = useCallback(async (targetPage: number, targetSize: number) => {
    const seq = ++requestSeq.current;
    setIsFetching(true);
    try {
      const params = filterQuery();
      params.set("page", String(targetPage));
      params.set("pageSize", String(targetSize));
      if (applied?.search) params.set("search", applied.search);
      if (freshNext.current) { params.set("fresh", "1"); freshNext.current = false; }
      const res = await fetch(`/api/college/students?${params.toString()}`);
      const json = await res.json() as { students?: StudentRow[]; total?: number; unassignedTotal?: number; orderedIds?: string[]; page?: number; error?: string; mentorOptions?: MentorOptions };
      if (seq !== requestSeq.current) return; // a newer search/filter/refresh superseded this one
      if (json.mentorOptions) setMentorOptions(json.mentorOptions);
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to load students" });
        return;
      }
      const rows = json.students ?? [];
      orderedIds.current = json.orderedIds ?? [];
      rowCache.current = new Map(rows.map((r) => [r.id, r]));
      setStudents(rows);
      setTotal(json.total ?? 0);
      setUnassignedTotal(json.unassignedTotal ?? 0);
      setPage(json.page ?? targetPage);
      restorePageRef.current = 1;
    } catch {
      if (seq === requestSeq.current) toast({ variant: "destructive", title: "Unable to load students" });
    } finally {
      if (seq === requestSeq.current) setIsFetching(false);
    }
  }, [filterQuery, applied]);

  // Load (a new `applied`) fetches the first page again - a filter edit alone never does
  // (the page SIZE is read from a ref so changing it doesn't either).
  // The very first load of a list restored from the URL opens on its saved page.
  useEffect(() => {
    if (!hasLoaded) return;
    void (async () => { await executeLoad(restorePageRef.current, pageSizeRef.current); })();
  }, [hasLoaded, executeLoad]);

  // The list's own URL: what is loaded, with its filters, search, page and page
  // size. Kept in the address bar (no navigation, no reload) so a refresh or the
  // browser's Back button restores the same view, and carried to a student's
  // profile in `?back=` so that page's Back button returns to it.
  const listUrl = useMemo(
    () => buildHodStudentsListUrl({
      load: hasLoaded, freshmanView: appliedView, deptFilter: applied?.dept ?? "all", coreDeptFilter: applied?.core ?? "all",
      courseFilter: applied?.course ?? "all", yearFilter: applied?.year ?? "all", search: applied?.search ?? "",
      rollFrom: applied?.rollFrom ?? "", rollTo: applied?.rollTo ?? "", page, pageSize,
    }),
    [hasLoaded, appliedView, applied, page, pageSize]
  );
  useEffect(() => {
    if (typeof window === "undefined" || window.location.pathname !== HOD_STUDENTS_LIST_PATH) return;
    const current = window.location.pathname + window.location.search;
    if (current !== listUrl) window.history.replaceState(window.history.state, "", listUrl);
  }, [listUrl]);

  // A later page (or a new page size) of the list already loaded: only the ids
  // not already fetched are read.
  async function showPage(nextPage: number, nextSize: number) {
    const tokens = orderedIds.current.slice((nextPage - 1) * nextSize, nextPage * nextSize);
    const missing = tokens.filter((t) => !rowCache.current.has(t.split(".")[0]));
    if (missing.length > 0) {
      const seq = ++requestSeq.current;
      setIsFetching(true);
      try {
        const params = new URLSearchParams({ ids: missing.join(",") });
        if (appliedView !== "none") params.set("incoming", appliedView);
        const res = await fetch(`/api/college/students?${params.toString()}`);
        const json = await res.json() as { students?: StudentRow[]; error?: string };
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          toast({ variant: "destructive", title: json.error ?? "Unable to load students" });
          return;
        }
        for (const r of json.students ?? []) rowCache.current.set(r.id, r);
      } catch {
        if (seq === requestSeq.current) toast({ variant: "destructive", title: "Unable to load students" });
        return;
      } finally {
        if (seq === requestSeq.current) setIsFetching(false);
      }
    }
    pageSizeRef.current = nextSize;
    setStudents(tokens.map((t) => rowCache.current.get(t.split(".")[0])).filter((r): r is StudentRow => !!r));
    setPage(nextPage);
    setPageSize(nextSize);
  }

  const filtersChanged = applied !== null && (
    applied.view !== freshmanView || applied.search !== search.trim().toLowerCase()
    || applied.rollFrom !== rollFrom.trim() || applied.rollTo !== rollTo.trim() || (applied.mentor ?? "all") !== mentorFilter || (applied.entry ?? "all") !== entryFilter
    || (freshmanView === "none" && (applied.dept !== deptFilter || applied.core !== coreDeptFilter
      || applied.course !== courseFilter || applied.year !== yearFilter))
  );

  // The only thing that reads: freeze the pickers as `applied`; the effect above fetches the first page.
  function handleLoad(range?: { rollFrom: string; rollTo: string }) {
    // The sections (for the Assign / Move / Distribute dialogs) are read once,
    // then again after a change - not on every Refresh.
    if (!sectionsLoaded.current) void loadSections();
    restorePageRef.current = 1;
    const from = (range?.rollFrom ?? rollFrom).trim();
    const to = (range?.rollTo ?? rollTo).trim();
    setApplied((prev) => ({
      rollFrom: from,
      rollTo: to,
      mentor: mentorFilter,
      entry: entryFilter,
      view: freshmanView,
      dept: freshmanView === "none" ? deptFilter : "all",
      core: freshmanView === "none" ? coreDeptFilter : "all",
      course: freshmanView === "none" ? courseFilter : "all",
      year: freshmanView === "none" ? yearFilter : "all",
      search: search.trim().toLowerCase(),
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }

  function onSearchChange(value: string) {
    setSearch(value);
  }

  async function refreshMeta() {
    try {
      const meta = await fetch("/api/college/students?hodMeta=1").then((r) => r.json() as Promise<{ departmentNames?: string[]; freshmanDepartments?: string[] }>);
      setMetaDepartmentNames(meta.departmentNames ?? []);
      setFreshmanDeptOptions(meta.freshmanDepartments ?? []);
    } catch { /* the filter options just stay as they were */ }
  }

  // After a change to a student/section: fetch the current page again (the
  // order, the total and the section counts may all have moved).
  async function reload() {
    freshNext.current = true;
    await Promise.all([
      hasLoaded ? executeLoad(page, pageSizeRef.current) : Promise.resolve(),
      loadSections(),
      refreshMeta(),
    ]);
  }

  // The Distribute dialog's cohort: only students not yet in a section, read
  // when the dialog opens.
  async function loadCohort() {
    setIsCohortLoading(true);
    try {
      const res = await fetch("/api/college/students?selectAll=1&unassigned=1");
      const json = await res.json() as { students?: StudentRow[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load unassigned students");
      setUnassignedStudents(json.students ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load unassigned students" });
    } finally {
      setIsCohortLoading(false);
    }
  }

  // Only departments the sub-HOD fully manages (primary sections) can be
  // distributed / sectioned - a genuinely cross-listed (secondary) section
  // belongs to someone else.
  const managedSections = useMemo(
    () => sections.filter((s) => s.accessLevel !== "secondary"),
    [sections]
  );
  // Every real branch owns its own Course document for a programme it runs
  // (see StudentRecord.courseId's doc-comment) - a shared-first-year
  // section's own courseId is picked ad hoc by whoever created it (some use
  // the common department's Course doc, some use the real branch's own -
  // both legitimate), so two sections of the EXACT SAME programme can easily
  // carry different courseId values without being a genuine course mismatch
  // at all. catalogId is the field that's actually shared across every
  // department's own copy - used below (Distribute and Assign) to recognize
  // that case instead of wrongly treating "different Course document" as
  // "different course" and hiding a real, correct section. Mirrors the
  // identical fix in distribute/route.ts and distribute-cohort/route.ts.
  const catalogIdByCourseId = useMemo(
    () => new Map(courses.map((c) => [c.id, c.catalogId])),
    [courses]
  );
  const sameProgramme = useCallback((a: string | undefined, b: string | undefined): boolean => {
    if (!a || !b) return false;
    if (a === b) return true;
    const catA = catalogIdByCourseId.get(a);
    return !!catA && catA === catalogIdByCourseId.get(b);
  }, [catalogIdByCourseId]);
  // Restricted to departments this HOD actually structurally has - built from
  // students they own/manage (accessLevel !== "secondary" - a merely
  // cross-listed, view-only student's OWN department belongs to whoever
  // really runs it, not this HOD) and their OWN `department` field, never
  // `secondaryDepartment` ("Core Dept"). Core Dept is a different, forward-
  // looking dimension - which real branch a shared-first-year student is
  // eventually headed for, not where they currently, structurally sit -  and
  // used to be folded in here too, which let this list roll in every
  // downstream branch ANY visible shared-year cohort happens to be pre-
  // registered toward (e.g. AIML, CIVIL, another sub-department's own managed
  // branch this HOD has no real relationship to) as if it were one of this
  // HOD's own departments. Also synthesizes in a "no own sections"
  // shared-first-year parent (e.g. VISHNU's "BASIC SCIENCE") whenever any of
  // its children already appear - such a parent never itself shows up in
  // student data (it never houses a student directly), so without this it
  // could never be picked at all even though the server-side Department
  // filter already handles it correctly as a rollup target.
  const scopedDepartmentNames = useMemo(() => {
    const names = new Set(metaDepartmentNames);
    const allDepts = departments as DepartmentWithId[];
    for (const d of allDepts) {
      if (!d.name) continue;
      const children = noOwnSectionsChildren(allDepts, d.name);
      if (children && children.some((c) => names.has(c.name))) names.add(d.name);
    }
    return Array.from(names).sort();
  }, [metaDepartmentNames, departments]);

  // Export Students: only the HOD's own departments (the names their students are filed under) and their courses.
  const exportDepartments = useMemo(() => {
    const names = new Set(metaDepartmentNames);
    return departments.filter((d) => names.has(d.name));
  }, [metaDepartmentNames, departments]);
  const exportCourses = useMemo(() => {
    const ids = new Set(exportDepartments.flatMap((d) => [d.id, d.parentDepartmentId].filter(Boolean) as string[]));
    return courses.filter((c) => ids.has(c.departmentId));
  }, [exportDepartments, courses]);

  // Which departments a section is actually filed under.
  const { names: sectionDepartments, loaded: sectionDepartmentsLoaded } = useSectionDepartmentState();

  // Only the departments that resolve to sections - their own, or those of a
  // branch they manage - plus a parent that organises sub-departments (picking
  // it means "all of them"), each sub-department listed under its parent. Falls
  // back to the whole scope when nothing would qualify, so the list is never
  // empty. A scoped name with no department document is kept as typed. See
  // lib/departments/departmentTree.ts.
  const departmentPickOptions = useMemo(() => {
    const docs = scopedDepartmentNames
      .map((n) => departments.find((d) => d.name === n))
      .filter((d): d is NonNullable<typeof d> => !!d);
    const known = new Set(docs.map((d) => d.name));
    const options = buildDepartmentPickOptions(docs, departments, sectionDepartments);
    for (const n of scopedDepartmentNames) {
      if (!known.has(n)) options.push({ value: departmentPickValue(n), label: n, depth: 0, department: n, coreDepartment: "", container: false });
    }
    return options;
  }, [scopedDepartmentNames, departments, sectionDepartments]);

  // The "Freshman's Department" view: students currently held by some OTHER
  // (Freshman's) department who are pre-registered toward one of THIS HOD's own
  // departments - accessLevel "secondary" (students/route.ts's own
  // secondaryQuery: secondaryDepartment matches one of this HOD's own/child
  // department names). View-only: they aren't this HOD's to edit/assign until
  // distributed/promoted into one of their own real sections - drives the
  // Freshman's Department selector below rather than being mixed into the
  // manageable roster. Which departments currently hold any such students
  // (freshmanDeptOptions) comes from hodMeta; the students themselves are the
  // same paged list as the roster, asked for with `incoming`.
  const isFreshmanView = freshmanView !== "none";
  // `unassignedStudents` (state above) is the cohort of unassigned students this
  // HOD can actually section - excludes view-only ("secondary") cross-listed
  // students, e.g. someone else's branch merely pre-registered here. Drives the
  // Department/Year pickers below so a branch with unassigned students but no
  // sections *yet* still shows up (steering the HOD to create sections first)
  // instead of the pickers looking empty.
  const distDepartments = useMemo(
    () => Array.from(new Set(unassignedStudents.map((s) => s.department).filter(Boolean))).sort(),
    [unassignedStudents]
  );
  // The real branches distDept's unassigned students are pre-registered to
  // (e.g. "cse", "IT" under "BS-Mathematics") - present only for a
  // shared-first-year grouping department, since a plain department's
  // students carry no secondaryDepartment at all. Forces the branch pick
  // below before sections (filed under the branch, never the grouping
  // department) can be found.
  const distBranches = useMemo(
    () => Array.from(new Set(
      unassignedStudents.filter((s) => s.department === distDept).map((s) => s.secondaryDepartment).filter(Boolean)
    )).sort() as string[],
    [unassignedStudents, distDept]
  );
  // Which department sections/placement actually resolve against - the chosen
  // branch once one is required and picked, otherwise distDept itself.
  const distTargetDept = distBranches.length > 0 ? distBranch : distDept;
  // The unassigned cohort narrowed to (department, branch) - reused below for
  // both the Year options and, once a year is also picked, the course check.
  const distCohortByDeptBranch = useMemo(
    () => unassignedStudents.filter((s) =>
      s.department === distDept && (distBranches.length === 0 || s.secondaryDepartment === distBranch)
    ),
    [unassignedStudents, distDept, distBranch, distBranches.length]
  );
  const distYears = useMemo(
    () => Array.from(new Set(distCohortByDeptBranch.map((s) => s.year))).sort((a, b) => a - b),
    [distCohortByDeptBranch]
  );
  const distCohortByYear = useMemo(
    () => distCohortByDeptBranch.filter((s) => String(s.year) === distYear),
    [distCohortByDeptBranch, distYear]
  );
  // Distinct courses this (department, branch, year) cohort has actually
  // declared (StudentRecord.courseId - blank/undeclared students are excluded,
  // since they impose no constraint). A department running two courses (e.g.
  // B.Tech and M.Tech) can have unassigned students pending for both at once -
  // target sections must be scoped to exactly one course (a department can run
  // a same-named section under more than one - see StudentRecord.courseId's
  // doc-comment), so a genuinely mixed cohort needs an explicit pick below
  // rather than silently offering every course's sections together.
  const distCohortCourseIds = useMemo(
    () => Array.from(new Set(distCohortByYear.map((s) => s.courseId).filter((c): c is string => !!c))),
    [distCohortByYear]
  );
  // Whether this cohort is genuinely mixed-PROGRAMME, not just spread across
  // more than one Course document of the exact same programme (see
  // catalogIdByCourseId's own doc-comment above) - the thing that actually
  // needs an explicit pick below.
  const distCohortCatalogIds = useMemo(
    () => Array.from(new Set(distCohortCourseIds.map((id) => catalogIdByCourseId.get(id)).filter((c): c is string => !!c))),
    [distCohortCourseIds, catalogIdByCourseId]
  );
  // One representative courseId per genuinely distinct programme, for the
  // Course picker below - without this, two courseIds of the exact same
  // programme (see catalogIdByCourseId's own doc-comment) would show as two
  // identically-labeled "Bachelor of Technology" options.
  const distCohortProgrammeOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: string[] = [];
    for (const cid of distCohortCourseIds) {
      const key = catalogIdByCourseId.get(cid) ?? cid;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push(cid);
    }
    return options;
  }, [distCohortCourseIds, catalogIdByCourseId]);
  // Automatic when the cohort is uniform (0 or 1 distinct PROGRAMME declared -
  // any one of its actual courseIds works, since sameProgramme treats them as
  // interchangeable below), otherwise whatever was explicitly picked via the
  // Course selector.
  const effectiveDistCourseId = distCohortCatalogIds.length <= 1 ? distCohortCourseIds[0] : distCourseId;
  const distTargetSections = useMemo(() => {
    const base = managedSections.filter((s) =>
      sectionFeedsTarget(s, distDept, distBranches.length > 0 ? distBranch : "")
      && String(s.year) === distYear
    );
    // Same softened rule as the per-student Assign dialog's assignTargetSections
    // (see its own comment) - the cohort's declared courseId only disambiguates
    // when the matching sections themselves actually span more than one
    // genuinely different PROGRAMME (catalogId); it must never be able to hide
    // a real section just because it happens to use a different Course
    // document of the exact same programme than however the cohort's own
    // courseId was resolved (see catalogIdByCourseId's own doc-comment).
    const distinctCatalogIds = new Set(base.map((s) => catalogIdByCourseId.get(s.courseId ?? "")).filter(Boolean));
    if (effectiveDistCourseId && distinctCatalogIds.size > 1) {
      const narrowed = base.filter((s) => sameProgramme(s.courseId, effectiveDistCourseId));
      if (narrowed.length > 0) return narrowed.sort((a, b) => a.name.localeCompare(b.name));
    }
    return base.sort((a, b) => a.name.localeCompare(b.name));
  }, [managedSections, distDept, distBranch, distBranches.length, distYear, effectiveDistCourseId, catalogIdByCourseId, sameProgramme]);
  // A department can run the same section name under more than one course
  // (e.g. "IT-A" under both B.Tech and M.Tech) - this list isn't scoped to a
  // single course, so identical-looking checkboxes need the course name added
  // to tell them apart. Sections that are already unique are left as-is.
  const distSectionLabels = useMemo(
    () => disambiguateSectionLabels(distTargetSections, departments),
    [distTargetSections, departments]
  );
  const unassignedCount = useMemo(() => {
    // A mixed-PROGRAMME cohort with no course picked yet isn't actionable -
    // showing "everyone" here would overcount (some belong to a different
    // course). Not triggered merely by more than one Course DOCUMENT being
    // present, same distinction as distTargetSections above.
    if (distCohortCatalogIds.length > 1 && !distCourseId) return 0;
    return distCohortByYear.filter((s) => !effectiveDistCourseId || !s.courseId || sameProgramme(s.courseId, effectiveDistCourseId)).length;
  }, [distCohortByYear, distCohortCatalogIds.length, distCourseId, effectiveDistCourseId, sameProgramme]);

  // Distinct programme names this HOD's departments actually offer - same
  // "distinct names of the raw Course docs" reduction the Office Students
  // page uses for its own Course filter.
  const courseNames = useMemo(
    () => Array.from(new Set(courses.map((c) => c.name?.trim()).filter(Boolean) as string[]))
      .sort((a, b) => a.localeCompare(b)),
    [courses]
  );
  // Fallback years for when neither Department nor Course narrows things
  // down yet - same fallback chain as the Office Students page: prefer what
  // the college has configured, fall back to whatever years already appear
  // on students, then to the years of the longest course this HOD runs.
  const fallbackYears = useMemo(() => {
    const configured = academicYears.map((y) => y.yearNumber).filter(Boolean);
    const fromStudents = Array.from(new Set(students.map((s) => s.year).filter(Boolean)));
    const merged = Array.from(new Set([...configured, ...fromStudents])).sort((a, b) => a - b);
    // The college-wide Academic Years list (Principal-managed, sequential
    // add/remove) has no idea which years any real course actually reaches -
    // it can carry more years than the longest course this HOD's departments
    // offer (e.g. a stray "5th Year" nothing under BTech's 4-year span ever
    // uses), which would otherwise sit in this filter as a dead option that
    // can never match a student. `courses` is already scoped to this HOD's
    // own departments (see /api/college/courses's HOD handling), so its
    // longest `durationYears` is the real ceiling here - the same cap the
    // Principal's own Years Taught editor already enforces at the source.
    return selectableYears(merged, courses);
  }, [academicYears, students, courses]);

  // Department -> Year cascade, same one the Office Students page's own
  // filter bar uses (yearOptionsForDepartment/yearOptionsForCourse) - a
  // department only offers the years it's actually assigned to teach for the
  // chosen course (managerEffectiveYears), so picking a Freshman's Department
  // like "Basic Science - Maths" narrows Year down to just 1st Year instead
  // of still offering every year this HOD's *other*, non-freshman departments
  // happen to reach. Without this, the filter fell back to fallbackYears
  // unconditionally - capped only by the longest course duration anywhere in
  // this HOD's scope, so a pure Freshman's-Department HOD (whose students
  // never leave Year 1) still saw a dead "2nd/3rd/4th Year" option that could
  // never match anything.
  const yearFilterOptions = useMemo(() => {
    if (deptFilter !== "all") {
      return yearOptionsForDepartment(departments, courses, deptFilter, courseFilter === "all" ? "" : courseFilter, fallbackYears);
    }
    return yearOptionsForCourse(courses, courseFilter === "all" ? undefined : courseFilter, fallbackYears);
  }, [deptFilter, courseFilter, departments, courses, fallbackYears]);

  // A parent that organises sub-departments and holds nothing itself (e.g.
  // VISHNU's "BASIC SCIENCE") never houses a student - picking it as a filter
  // rolls up to match its children's students too (rollupDepartmentNames,
  // lib/departments/departmentTree.ts - the same rule the server applies). A
  // no-op for every other department, same exact-match behaviour as before.
  // Until the section list has loaded only the explicit flag is trusted.
  const deptFilterRollupNames = useMemo(
    () => (deptFilter !== "all"
      ? rollupDepartmentNamesForPick(departments, deptFilter, sectionDepartmentsLoaded ? sectionDepartments : null)
      : null),
    [departments, deptFilter, sectionDepartments, sectionDepartmentsLoaded]
  );

  // Which rows the current Department/Course/Year filters keep in view. The
  // filtering itself now happens on the server (the list is fetched with these
  // as params); this is the same rule, used to decide which SELECTED rows are
  // still in view - a row a filter has hidden must never be moved by accident.
  const matchesFilters = useCallback((s: StudentRow) => {
    // The manage table is this HOD's OWN roster only - a merely
    // cross-listed (accessLevel "secondary") student, pre-registered toward
    // one of this HOD's departments while still held by a Freshman's
    // Department elsewhere, isn't theirs to edit/assign yet. Surfaced
    // separately, view-only, via the Freshman's Department selector below.
    if (s.accessLevel === "secondary") return false;
    if (deptFilterRollupNames && !deptFilterRollupNames.includes(s.department)) return false;
    if (coreDeptFilter !== "all" && s.secondaryDepartment !== coreDeptFilter) return false;
    if (courseFilter !== "all" && s.course !== courseFilter) return false;
    if (yearFilter !== "all" && s.year !== Number(yearFilter)) return false;
    return true;
  }, [deptFilterRollupNames, coreDeptFilter, courseFilter, yearFilter]);

  // Sections a single student can be assigned into - their real branch's (if
  // pre-registered to one via secondaryDepartment) or their own department's,
  // for their own year. Same resolution the bulk Distribute dialog uses.
  //
  // The student's own `courseId` (StudentRecord.courseId) is used to
  // disambiguate ONLY when the matching sections themselves actually span
  // more than one distinct course (e.g. a department running both a B.Tech
  // and an independent M.Tech) - never as a hard, unconditional filter. It's
  // merely a best-effort "declared intent" for a student who was never
  // placed into a real section yet (see the field's own doc-comment), and a
  // shared-first-year section's OWN course doc is picked ad hoc by whoever
  // created it (some use the common department's, some use the real
  // branch's own - both are legitimate, and nothing keeps them in sync with
  // however a given student's courseId was resolved at import/add time).
  // Filtering on it unconditionally could silently hide every real,
  // correctly-department/year-matching section a student should actually be
  // assignable to, showing "no sections yet" even though several exist.
  const assignTargetSections = useMemo(() => {
    if (!assignTarget) return [];
    const base = managedSections.filter((s) =>
      sectionFeedsTarget(s, assignTarget.department, assignTarget.secondaryDepartment ?? "")
      && s.year === assignTarget.year
      // Exclude the section the student is already sitting in - listing it
      // as a "Move" target read as "already in this section" and picking
      // it would just be a no-op re-assign.
      && s.name !== assignTarget.section
    );
    // Disambiguates only when the matching sections actually span more than
    // one genuinely different PROGRAMME (catalogId), not merely more than
    // one Course document of the exact same programme - see
    // catalogIdByCourseId's own doc-comment above for why those two docs can
    // legitimately differ for a shared-first-year section.
    const distinctCatalogIds = new Set(base.map((s) => catalogIdByCourseId.get(s.courseId ?? "")).filter(Boolean));
    if (assignTarget.courseId && distinctCatalogIds.size > 1) {
      const narrowed = base.filter((s) => sameProgramme(s.courseId, assignTarget.courseId));
      if (narrowed.length > 0) return narrowed.sort((a, b) => a.name.localeCompare(b.name));
    }
    return base.sort((a, b) => a.name.localeCompare(b.name));
  }, [assignTarget, managedSections, catalogIdByCourseId, sameProgramme]);
  const assignSectionLabels = useMemo(
    () => disambiguateSectionLabels(assignTargetSections, departments),
    [assignTargetSections, departments]
  );

  // ── Manual multi-select ────────────────────────────────────────────────
  // What's ticked AND visible right now - the only students any bulk action
  // touches.
  const selectedStudents = useMemo(
    () => Array.from(selectedRows.values()).filter(matchesFilters),
    [selectedRows, matchesFilters]
  );
  const selectedYears = useMemo(() => Array.from(new Set(selectedStudents.map((s) => s.year))), [selectedStudents]);
  const selectedPlacedCount = selectedStudents.filter((s) => s.section).length;
  // "12 unassigned · 3 in A" - a quick read of where the picked students are now.
  const selectedFromSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of selectedStudents) counts.set(s.section || "Unassigned", (counts.get(s.section || "Unassigned") ?? 0) + 1);
    return Array.from(counts.entries()).map(([label, n]) => (label === "Unassigned" ? `${n} unassigned` : `${n} in ${label}`)).join(" · ");
  }, [selectedStudents]);
  // Sections that can take EVERY selected student: one year, and each section
  // must feed each student's own branch. The server re-checks all of this per
  // student; narrowing here just keeps impossible choices off the list.
  const bulkTargetSections = useMemo(() => {
    return sectionsAcceptingAll(managedSections, selectedStudents).sort((a, b) => a.name.localeCompare(b.name));
  }, [managedSections, selectedStudents]);
  const bulkSectionLabels = useMemo(
    () => disambiguateSectionLabels(bulkTargetSections, departments),
    [bulkTargetSections, departments]
  );

  function toggleSelected(row: StudentRow, checked: boolean) {
    setSelectedRows((prev) => {
      const next = new Map(prev);
      if (checked) next.set(row.id, row); else next.delete(row.id);
      return next;
    });
  }
  function setAllSelected(rows: StudentRow[], checked: boolean) {
    setSelectedRows((prev) => {
      const next = new Map(prev);
      for (const r of rows) { if (checked) next.set(r.id, r); else next.delete(r.id); }
      return next;
    });
  }
  // A student whose row was just changed (assigned, unassigned, edited) leaves
  // the selection - the row it was ticked from is out of date now.
  function dropFromSelection(id: string) {
    setSelectedRows((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }

  // Everything below asks the server for the matching students instead of
  // looking through a downloaded list: the roster is paged, so the rows a bulk
  // selection means are mostly not on screen. Always scoped by the current
  // Department/Course/Year filters (never the search box), as before.
  async function fetchMatching(extra: Record<string, string>): Promise<{ students: StudentRow[]; truncated: boolean }> {
    const params = filterQuery();
    params.set("selectAll", "1");
    for (const [k, v] of Object.entries(extra)) params.set(k, v);
    const res = await fetch(`/api/college/students?${params.toString()}`);
    const json = await res.json() as { students?: StudentRow[]; truncated?: boolean; error?: string };
    if (!res.ok) throw new Error(json.error ?? "Unable to load students");
    return { students: json.students ?? [], truncated: !!json.truncated };
  }

  // Adds every unassigned student matching the current filters to the selection.
  async function selectAllUnassigned() {
    setIsSelecting(true);
    try {
      const { students: matches, truncated } = await fetchMatching({ unassigned: "1" });
      setAllSelected(matches, true);
      toast({
        variant: truncated ? "destructive" : "success",
        title: truncated
          ? `Only the first ${matches.length} unassigned students were selected`
          : `${matches.length} unassigned student${matches.length === 1 ? "" : "s"} selected`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to select students" });
    } finally {
      setIsSelecting(false);
    }
  }

  // Adds every student matching the current filters whose rollNumber falls
  // between rollFrom/rollTo (inclusive, whichever order they were typed in) to
  // the selection, so an HOD can tick e.g. 23471A0401-23471A0460 in one go
  // instead of checking 60 rows by hand, then run the existing Move/Assign
  // bulk action on the result.
  async function selectRollRange() {
    const from = rollFrom.trim().toUpperCase();
    const to = rollTo.trim().toUpperCase();
    if (!from || !to) return;
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    setIsSelecting(true);
    try {
      const { students: matches, truncated } = await fetchMatching({ rollFrom: lo, rollTo: hi });
      if (matches.length === 0) {
        toast({ variant: "destructive", title: `No students found with Regd. Nos between ${lo} and ${hi}` });
        return;
      }
      setAllSelected(matches, true);
      toast({
        variant: truncated ? "destructive" : "success",
        title: truncated
          ? `Only the first ${matches.length} students with Regd. No ${lo} - ${hi} were selected`
          : `${matches.length} student${matches.length === 1 ? "" : "s"} selected (Regd. No ${lo} - ${hi})`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to select students" });
    } finally {
      setIsSelecting(false);
    }
  }

  async function requestBulk(body: Record<string, unknown>): Promise<BulkPlan & { moved: number }> {
    const res = await fetch("/api/college/students/bulk-move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studentIds: selectedStudents.map((s) => s.id), ...body }),
    });
    const json = await res.json() as { error?: string; moves?: BulkPlan["moves"]; skipped?: BulkPlan["skipped"]; moved?: number };
    if (!res.ok) throw new Error(json.error ?? "Request failed");
    return { moves: json.moves ?? [], skipped: json.skipped ?? [], moved: json.moved ?? 0 };
  }

  // Every change is previewed first (a dry run - nothing is written) so the
  // HOD sees exactly who moves and who is skipped, and why, before confirming.
  async function previewBulk(mode: BulkMode, sectionId: string) {
    if (mode === "move" && !sectionId) { setBulkPlan(null); return; }
    setIsPreviewing(true);
    setBulkPlan(null);
    try {
      const plan = await requestBulk(mode === "unassign" ? { unassign: true, dryRun: true } : { targetSectionId: sectionId, dryRun: true });
      setBulkPlan(plan);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to preview" });
    } finally {
      setIsPreviewing(false);
    }
  }

  function openBulk(mode: BulkMode) {
    setBulkMode(mode);
    setBulkSectionId("");
    setBulkPlan(null);
    if (mode === "unassign") void previewBulk("unassign", "");
  }

  function closeBulk() {
    setBulkMode(null);
    setBulkSectionId("");
    setBulkPlan(null);
  }

  async function applyBulk() {
    if (!bulkMode || !bulkPlan || bulkPlan.moves.length === 0) return;
    setIsBulkApplying(true);
    try {
      const result = await requestBulk(bulkMode === "unassign" ? { unassign: true } : { targetSectionId: bulkSectionId });
      const sectionName = bulkTargetSections.find((s) => s.id === bulkSectionId)?.name;
      toast({
        variant: "success",
        title: bulkMode === "unassign"
          ? `Unassigned ${result.moved} student${result.moved === 1 ? "" : "s"}`
          : `Moved ${result.moved} student${result.moved === 1 ? "" : "s"} to Section ${sectionName ?? ""}`.trim(),
        description: result.skipped.length > 0 ? `${result.skipped.length} skipped - left as they were.` : undefined,
      });
      setSelectedRows(new Map());
      closeBulk();
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to move students" });
    } finally {
      setIsBulkApplying(false);
    }
  }

  // Existing lab-batch labels already in use in this student's own section -
  // offered as datalist suggestions so a second student gets typed in as
  // exactly "Batch 1" again rather than a near-miss ("batch1", "Batch  1")
  // that would silently exclude them from that batch's attendance roster
  // (labBatch match is case/whitespace-insensitive, but only once it's an
  // exact word-for-word match otherwise - see sectionRoster.ts).
  // They're read from the student's own section when the Edit dialog opens (a
  // section is a few dozen students), and kept per section until one of its
  // students is saved - the full roster is no longer loaded to derive them.
  const labBatchCache = useRef(new Map<string, string[]>());
  const [editLabBatchSuggestions, setEditLabBatchSuggestions] = useState<string[]>([]);
  async function loadLabBatchSuggestions(student: StudentRow) {
    if (!student.section) { setEditLabBatchSuggestions([]); return; }
    const key = `${student.department}|${student.section}|${student.year}`;
    const cached = labBatchCache.current.get(key);
    if (cached) { setEditLabBatchSuggestions(cached); return; }
    setEditLabBatchSuggestions([]);
    try {
      const res = await fetch(`/api/college/students?section=${encodeURIComponent(student.section)}&year=${student.year}`);
      const json = await res.json() as { students?: StudentRow[] };
      const labels = (json.students ?? [])
        .filter((s) => s.department === student.department && s.section === student.section && s.year === student.year)
        .map((s) => (s.labBatch as string | undefined)?.trim())
        .filter((v): v is string => !!v);
      const suggestions = Array.from(new Set(labels)).sort();
      labBatchCache.current.set(key, suggestions);
      setEditLabBatchSuggestions(suggestions);
    } catch { /* suggestions are only a convenience */ }
  }

  // Mirrors the Office Students page's own onCourseFilterChange/
  // onDeptFilterChange: dropping a previously-picked Year that no longer
  // applies once Department/Course narrows the cascade, rather than leaving
  // a stale value selected that can now match nothing.
  function onCourseFilterChange(value: string) {
    const nextYearOptions = deptFilter !== "all"
      ? yearOptionsForDepartment(departments, courses, deptFilter, value === "all" ? "" : value, fallbackYears)
      : yearOptionsForCourse(courses, value === "all" ? undefined : value, fallbackYears);
    if (yearFilter !== "all" && !nextYearOptions.includes(Number(yearFilter))) setYearFilter("all");
    setCourseFilter(value);
  }

  function onDeptPickChange(value: string) {
    const { department } = parseDepartmentPick(value);
    const nextYearOptions = department
      ? yearOptionsForDepartment(departments, courses, department, courseFilter === "all" ? "" : courseFilter, fallbackYears)
      : yearOptionsForCourse(courses, courseFilter === "all" ? undefined : courseFilter, fallbackYears);
    if (yearFilter !== "all" && !nextYearOptions.includes(Number(yearFilter))) setYearFilter("all");
    setDeptPick(value);
  }

  function toggleDistSection(id: string, checked: boolean) {
    setDistSectionIds((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  }

  function openEdit(student: StudentRow) {
    void loadLabBatchSuggestions(student);
    setEditTarget(student);
    setEditRoll(student.rollNumber ?? "");
    setEditStatus(student.status ?? "REGULAR");
    setEditLabBatch((student.labBatch as string | undefined) ?? "");
  }

  function openAssign(student: StudentRow) {
    setAssignTarget(student);
    setAssignSectionId("");
  }

  async function handleAssign() {
    if (!assignTarget || !assignSectionId) return;
    setIsAssigning(true);
    try {
      const res = await fetch(`/api/college/students/${assignTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetSectionId: assignSectionId }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to assign section");
      toast({ variant: "success", title: `${assignTarget.name} assigned` });
      dropFromSelection(assignTarget.id);
      setAssignTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to assign section" });
    } finally {
      setIsAssigning(false);
    }
  }

  // Removes a student from their current section back to "Unassigned" -
  // keeps the student record (Regd. No, department, course intact),
  // unlike the row's separate delete action which removes them outright.
  async function handleUnassign() {
    if (!assignTarget) return;
    setIsUnassigning(true);
    try {
      const res = await fetch(`/api/college/students/${assignTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unassign: true }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to unassign");
      toast({ variant: "success", title: `${assignTarget.name} unassigned` });
      dropFromSelection(assignTarget.id);
      setAssignTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to unassign" });
    } finally {
      setIsUnassigning(false);
    }
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    setIsSavingEdit(true);
    try {
      const res = await fetch(`/api/college/students/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rollNumber: editRoll.trim(), status: editStatus, labBatch: editLabBatch.trim() }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to update student");
      toast({ variant: "success", title: "Student updated" });
      labBatchCache.current.delete(`${editTarget.department}|${editTarget.section}|${editTarget.year}`);
      dropFromSelection(editTarget.id);
      setEditTarget(null);
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update student" });
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleDistribute() {
    if (!distDept || (distBranches.length > 0 && !distBranch) || !distYear || distSectionIds.length === 0) {
      toast({ variant: "destructive", title: "Pick a department, year, and at least one section" });
      return;
    }
    setIsDistributing(true);
    try {
      const res = await fetch("/api/college/students/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department: distDept,
          ...(distBranch ? { secondaryDepartment: distBranch } : {}),
          year: Number(distYear),
          sectionIds: distSectionIds,
        }),
      });
      const json = await res.json() as {
        error?: string;
        moved?: number;
        sections?: { sectionName: string; studentCount: number }[];
        invalidStudents?: { id: string; name?: string }[];
      };
      if (!res.ok) {
        if (res.status === 409) throw new Error(json.error ?? "Another distribution is already running for this department - try again shortly");
        if (json.invalidStudents?.length) {
          throw new Error(
            `${json.invalidStudents.length} student(s) have a missing/blank name - fix them before distributing: ${
              json.invalidStudents.map((s) => s.name || s.id).join(", ")
            }`
          );
        }
        throw new Error(json.error ?? "Unable to distribute");
      }
      const summary = (json.sections ?? []).map((s) => `${s.sectionName}: ${s.studentCount}`).join(", ");
      toast({ variant: "success", title: `Distributed ${json.moved} students`, description: summary });
      setDistributeOpen(false);
      setDistCourseId("");
      setDistSectionIds([]);
      setSelectedRows(new Map());
      void reload();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to distribute" });
    } finally {
      setIsDistributing(false);
    }
  }

  // The header tick covers the page on screen (the list is paged); "Select all N
  // unassigned" and the roll-number range reach beyond it.
  const allInViewSelected = students.length > 0 && students.every((s) => selectedIds.has(s.id));
  const someInViewSelected = students.some((s) => selectedIds.has(s.id)) && !allInViewSelected;

  const columns: Column<StudentRow>[] = [
    {
      key: "select",
      excludeFromCsv: true,
      className: "w-10",
      header: (
        <Checkbox
          checked={allInViewSelected ? true : someInViewSelected ? "indeterminate" : false}
          onCheckedChange={(checked) => setAllSelected(students, checked === true)}
          aria-label="Select all students in view"
          className={SELECT_CHECKBOX_CLASS}
        />
      ),
      // The row itself navigates on click - keep the tick from doing that too.
      render: (r) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selectedIds.has(r.id)}
            onCheckedChange={(checked) => toggleSelected(r, checked === true)}
            aria-label={`Select ${r.name}`}
            className={SELECT_CHECKBOX_CLASS}
          />
        </div>
      ),
    },
    { key: "rollNumber", header: "Regd. No", render: (r) => <span className="font-medium">{r.rollNumber || "—"}</span> },
    { key: "name", header: "Name" },
    {
      key: "section",
      header: "Section",
      render: (r) =>
        r.section
          ? <span className="whitespace-nowrap">{[toRoman(r.year), r.section].filter(Boolean).join(" - ")}</span>
          : <Badge variant="outline" className="text-amber-600 border-amber-300">Unassigned</Badge>,
    },
    // From the overview (the same figures as the HOD dashboard): today's mark, semester %, mentor, mobile.
    { key: "today", header: "Today", excludeFromCsv: true, render: (r) => <TodayStatus s={overviewRows?.[r.id]} /> },
    { key: "attendancePct", header: "Attendance", excludeFromCsv: true, render: (r) => <PctCell p={overviewRows?.[r.id]?.p} /> },
    { key: "mentor", header: "Counsellor", hideOnMobile: true, excludeFromCsv: true, render: (r) => !overviewRows ? <span className="text-muted-foreground/40">-</span> : overviewRows[r.id]?.m ? <span className="text-sm">{overviewRows[r.id]!.m}</span> : <Missing>Not assigned</Missing> },
    { key: "mobile", header: "Mobile", hideOnMobile: true, excludeFromCsv: true, render: (r) => !overviewRows ? <span className="text-muted-foreground/40">-</span> : overviewRows[r.id]?.mob ? <span className="text-sm tabular-nums">{overviewRows[r.id]!.mob}</span> : <Missing>Missing</Missing> },
    {
      key: "status",
      header: "Status",
      render: (r) => <Badge variant={STATUS_VARIANTS[r.status] ?? "secondary"}>{r.status}</Badge>,
    },
    {
      key: "labBatch",
      header: "Lab Batch",
      hideOnMobile: true,
      // Which split-lab sub-group this student sits in (see
      // StudentRecord.labBatch's own doc-comment) - blank until the HOD
      // manually assigns one via the row's Edit action.
      render: (r) => r.labBatch
        ? <span className="text-sm text-muted-foreground">{r.labBatch}</span>
        : <span className="text-sm text-muted-foreground/40">—</span>,
    },
    {
      key: "actions",
      header: "",
      render: (r) => (
        // stopPropagation - the row itself opens the full read-only profile
        // on click (onRowClick below), which these actions must not trigger.
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push(withHodStudentsBack(`/hod/students/${r.id}/attendance?name=${encodeURIComponent(r.name)}`, listUrl))}
            title="View attendance history"
          >
            <CalendarCheck className="h-3.5 w-3.5" />
          </Button>
          {allocating && (
            <Button variant="ghost" size="sm" onClick={() => openAssign(r)} title={r.section ? "Move to a different section" : "Assign to a section"}>
              <ArrowRightLeft className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => openEdit(r)} title="Set Regd. No, status and lab batch">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  // The read-only incoming list has no select / action columns.
  // Lab Batch only when someone in view has one; the overview's columns only on the department roster.
  const anyLabBatch = students.some((r) => !!r.labBatch);
  const overviewKeys = new Set(["today", "attendancePct", "mentor", "mobile"]);
  const baseColumns = columns.filter((c) => (c.key !== "labBatch" || anyLabBatch) && (!isFreshmanView || !overviewKeys.has(c.key)));
  // Students view: no tick boxes (selecting is for allocation); Allocation view: a plain list without the overview's
  // attendance / mentor / mobile columns.
  const viewColumns = allocating ? baseColumns.filter((c) => !overviewKeys.has(c.key)) : baseColumns.filter((c) => c.key !== "select");
  const visibleColumns = isFreshmanView ? viewColumns.filter((c) => c.key !== "actions" && c.key !== "select") : viewColumns;

  // Leaving Allocation: the incoming (pre-registered) list and any ticked students belong to it.
  function changeView(next: (typeof HOD_VIEWS)[number]["key"]) {
    // Coming back from a tab that changes students (lab batch, semester, detained / discontinued): read the list again.
    if ((next === "roster" || next === "allocation") && (view === "labBatches" || view === "promotion" || view === "detained")) {
      setApplied((prev) => prev && { ...prev, nonce: prev.nonce + 1 });
    }
    setView(next);
    if (next === "allocation") return;
    setSelectedRows(new Map());
    if (freshmanView !== "none") setFreshmanView("none");
  }

  // Search and filters, shown directly above the student list (below the number and section cards on Students).
  const listToolbar = (
    <FilterBar
      count={hasLoaded ? `${total} ${total === 1 ? "student" : "students"}${filtersChanged ? ". Filters changed, choose Apply Filters to update." : ""}` : undefined}
      actions={
        <Button type="button" onClick={() => handleLoad()} disabled={isFetching || isLoading} className="whitespace-nowrap">
          {isFetching ? "Loading…" : filtersChanged ? "Apply Filters" : hasLoaded ? "Refresh" : "Load"}
        </Button>
      }
    >
      <FilterField label="Search" className="sm:w-auto sm:min-w-56 sm:flex-1">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Regd. No or name"
            aria-label="Search students"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
            className="pl-9"
            autoComplete="off"
          />
        </div>
      </FilterField>
      {!isFreshmanView && (
        <>
          <FilterField label="Course" className="sm:w-auto sm:min-w-44 sm:flex-1">
            <Select value={courseFilter} onValueChange={onCourseFilterChange}>
              <SelectTrigger><SelectValue placeholder="All Courses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Courses</SelectItem>
                {courseNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Department" className="sm:w-auto sm:min-w-56 sm:flex-1">
            <DepartmentPickSelect value={deptPick} onChange={onDeptPickChange} options={departmentPickOptions} className="w-full" />
          </FilterField>
          <FilterField label="Year" className="sm:w-auto sm:min-w-32 sm:flex-1">
            <Select value={yearFilter} onValueChange={setYearFilter}>
              <SelectTrigger><SelectValue placeholder="All Years" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Years</SelectItem>
                {yearFilterOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOrdinalLabel(y)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Student Type" className="sm:w-auto sm:min-w-40 sm:flex-1">
            <Select value={entryFilter} onValueChange={setEntryFilter}>
              <SelectTrigger aria-label="Student Type"><SelectValue placeholder="All Types" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="regular">Regular</SelectItem>
                <SelectItem value="lateral">Lateral</SelectItem>
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Mentor" className="sm:w-auto sm:min-w-44 sm:flex-1">
            <MentorFilterSelect value={mentorFilter} onChange={(v, n) => { setMentorFilter(v); setMentorName(n); }} options={mentorOptions} pickedName={mentorName} className="w-full" />
          </FilterField>
        </>
      )}
    </FilterBar>
  );

  // Same header - title, description and tab strip - for both views, so
  // switching tabs moves and resizes nothing; only the active pill changes.
  const studentsHeader = (
    <StudentsPageHeader
      title="Students Data"
      description={
        view === "labBatches"
          ? "Split the students of each section into lab batches for practicals."
          : view === "promotion"
          ? "Move students who finished a semester to the next one. Detained and discontinued students stay behind."
          : view === "detained"
          ? "Detain, discontinue or reinstate students."
          : undefined
      }
      tabs={<StudentsViewTabs tabs={HOD_VIEWS} value={view} onChange={changeView} />}
      actions={
        view === "roster" || view === "allocation" || view === "strength" ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}><Download className="mr-2 h-4 w-4" />Export</Button>
            <ExportStudentsDialog open={exportOpen} onOpenChange={setExportOpen} mode="hod" departments={exportDepartments} courses={exportCourses} mergeCourseColumn />
          </>
        ) : undefined
      }
    />
  );

  if (view === "labBatches" || view === "promotion" || view === "detained") {
    return (
      <div className="space-y-6">
        {studentsHeader}
        {view === "labBatches" ? <LabBatchesBoard showHeader={false} /> : view === "promotion" ? <SemesterPromotionPanel /> : <DetainedRegister />}
      </div>
    );
  }

  if (view === "gatePasses") {
    return (
      <div className="space-y-6">
        {studentsHeader}
        <ApproverInbox showDepartment />
      </div>
    );
  }

  if (view === "strength") {
    return (
      <div className="space-y-6">
        {studentsHeader}
        <StudentStrengthDashboard />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {studentsHeader}

      {/* Distribute lives in the body, not the header, so the header above is
          identical to the Strength view's. */}
        {allocating && !isFreshmanView && (
        <div className="flex justify-end">
        <Dialog
          open={distributeOpen}
          onOpenChange={(open) => {
            setDistributeOpen(open);
            if (open) {
              // The cohort of unassigned students (and the sections to put
              // them in) is read now, not with the roster.
              void loadCohort();
              if (!sectionsLoaded.current) void loadSections();
            }
            if (!open) { setDistBranch(""); setDistCourseId(""); setDistSectionIds([]); }
          }}
        >
          <DialogTrigger asChild>
            <Button><Shuffle className="h-4 w-4 mr-2" />Distribute Unassigned</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Distribute Unassigned Students</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Every student in the sections you pick - unassigned plus already-sectioned - is sorted by
                surname (first word of their name) and split evenly across those sections, earliest surnames
                first. Re-running this can move a student who was already in one of the picked sections to
                another, so the whole group stays in surname order as new students are imported later.
                Sections you don&apos;t pick, and Regd. Nos, are left untouched.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Department</Label>
                  <Select
                    value={distDept}
                    onValueChange={(v) => { setDistDept(v); setDistBranch(""); setDistYear(""); setDistCourseId(""); setDistSectionIds([]); }}
                    disabled={isCohortLoading}
                  >
                    <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                    <SelectContent>
                      {distDepartments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {/* Only a shared-first-year grouping department (e.g.
                    "BS-Mathematics") has branches here - its sections are
                    filed under the real branch (cse, IT, ...), never under
                    itself, so the branch has to be picked before sections
                    can be found at all. A plain department skips straight
                    to Year, unchanged from before. */}
                {distBranches.length > 0 ? (
                  <div className="space-y-2">
                    <Label>Core Department</Label>
                    <Select
                      value={distBranch}
                      onValueChange={(v) => { setDistBranch(v); setDistYear(""); setDistCourseId(""); setDistSectionIds([]); }}
                    >
                      <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                      <SelectContent>
                        {distBranches.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label>Year</Label>
                    <Select value={distYear} onValueChange={(v) => { setDistYear(v); setDistCourseId(""); setDistSectionIds([]); }} disabled={!distDept}>
                      <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
                      <SelectContent>
                        {distYears.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {distBranches.length > 0 && (
                <div className="space-y-2">
                  <Label>Year</Label>
                  <Select
                    value={distYear}
                    onValueChange={(v) => { setDistYear(v); setDistCourseId(""); setDistSectionIds([]); }}
                    disabled={!distBranch}
                  >
                    <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
                    <SelectContent>
                      {distYears.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* Only shown when this (department, branch, year) cohort
                  itself has unassigned students declared for more than one
                  genuinely different PROGRAMME - the common case (one
                  programme, or none declared, even if spread across more
                  than one Course document of that same programme - see
                  catalogIdByCourseId's own doc-comment) skips straight to
                  Target Sections. */}
              {distDept && (distBranches.length === 0 || distBranch) && distYear && distCohortCatalogIds.length > 1 && (
                <div className="space-y-2">
                  <Label>Course</Label>
                  <Select
                    value={distCourseId}
                    onValueChange={(v) => { setDistCourseId(v); setDistSectionIds([]); }}
                  >
                    <SelectTrigger><SelectValue placeholder="Select course" /></SelectTrigger>
                    <SelectContent>
                      {distCohortProgrammeOptions.map((cid) => (
                        <SelectItem key={cid} value={cid}>{courses.find((c) => c.id === cid)?.name ?? cid}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">This department has unassigned students in more than one course. Choose the course to distribute.</p>
                </div>
              )}

              {distDept && (distBranches.length === 0 || distBranch) && distYear && (distCohortCatalogIds.length <= 1 || distCourseId) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Target Sections</Label>
                    <span className="text-xs text-muted-foreground">{unassignedCount} unassigned to divide</span>
                  </div>
                  {distTargetSections.length > 0 ? (
                    <div className="flex flex-wrap gap-3 border rounded-md px-3 py-2">
                      {distTargetSections.map((s) => (
                        <label key={s.id} className="flex items-center gap-1.5 text-sm">
                          <Checkbox
                            checked={distSectionIds.includes(s.id)}
                            onCheckedChange={(checked) => toggleDistSection(s.id, !!checked)}
                          />
                          {distSectionLabels.get(s.id) ?? s.name}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground border rounded-md px-3 py-2">
                      No sections for {distTargetDept} Year {distYear}
                      {effectiveDistCourseId ? ` (${courses.find((c) => c.id === effectiveDistCourseId)?.name ?? "this course"})` : ""}
                      {" "}yet - create them under Sections first.
                    </p>
                  )}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDistributeOpen(false)}>Cancel</Button>
              <Button
                onClick={() => void handleDistribute()}
                loading={isDistributing}
                disabled={unassignedCount === 0 || distSectionIds.length === 0}
              >
                Distribute
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
        )}

      {/* Freshman's Department view switch - only shown once there's actually
          someone pre-registered toward this HOD to view. Picking one swaps
          the table below to a read-only preview of just that department's
          held students; "My Students" returns to the normal, manageable
          roster. */}
      {allocating && freshmanDeptOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted p-3">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">Freshman&apos;s Department</span>
          <Select value={freshmanView} onValueChange={setFreshmanView}>
            <SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">My Students</SelectItem>
              {freshmanDeptOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
          {isFreshmanView && (
            <span className="text-xs text-muted-foreground">
              These students are pre-registered to your department but still held by {freshmanView}. View only until they are distributed or promoted.
            </span>
          )}
        </div>
      )}

      {allocating && !isFreshmanView && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted p-3" data-testid="bulk-action-bar">
          {selectedStudents.length > 0 ? (
            <>
              <span className="text-sm font-medium">{selectedStudents.length} selected</span>
              <span className="text-xs text-muted-foreground">{selectedFromSummary}</span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => openBulk("move")}>
                  <ArrowRightLeft className="h-3.5 w-3.5 mr-1.5" />Move / Assign to section
                </Button>
                {selectedPlacedCount > 0 && (
                  <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => openBulk("unassign")}>
                    Unassign
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setSelectedRows(new Map())}>Clear</Button>
              </div>
            </>
          ) : (
            <>
              <span className="text-xs text-muted-foreground">
                Tick students to move or assign them to a section together.
              </span>
              {hasLoaded && unassignedTotal > 0 && (
                <Button size="sm" variant="outline" className="ml-auto" onClick={() => void selectAllUnassigned()} disabled={isSelecting}>
                  Select all {unassignedTotal} unassigned
                </Button>
              )}
            </>
          )}
          <div className="flex w-full flex-wrap items-center gap-2 border-t pt-2 mt-1">
            <span className="shrink-0 text-xs text-muted-foreground">Select by Regd. No. range</span>
            <Input
              aria-label="From Regd. No."
              value={rollFrom}
              onChange={(e) => setRollFrom(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
              className="h-8 w-36"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              aria-label="To Regd. No."
              value={rollTo}
              onChange={(e) => setRollTo(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
              className="h-8 w-36"
            />
            {/* View Range lists only that block of Regd. Nos (either end may be
                blank); Select Range ticks them in the list as before. */}
            <Button size="sm" disabled={(!rollFrom.trim() && !rollTo.trim()) || isFetching || isLoading} onClick={() => handleLoad()}>
              View Range
            </Button>
            <Button size="sm" variant="outline" disabled={!rollFrom.trim() || !rollTo.trim() || isSelecting} onClick={() => void selectRollRange()}>
              Select Range
            </Button>
            {(rollFrom || rollTo) && (
              <Button
                size="sm"
                variant="ghost"
                disabled={isFetching || isLoading}
                onClick={() => {
                  setRollFrom("");
                  setRollTo("");
                  if (applied?.rollFrom || applied?.rollTo) handleLoad({ rollFrom: "", rollTo: "" });
                }}
              >
                Clear range
              </Button>
            )}
            {(applied?.rollFrom || applied?.rollTo) && (
              <span className="text-xs text-muted-foreground">
                Showing Regd. No {applied.rollFrom || "start"} - {applied.rollTo || "end"}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Same toolbar and table as before, but the rows are one server-side page
          (fetched on Load) rather than a download of the whole department. */}
      <div className="space-y-4">
        {!allocating && hasLoaded && overviewQuery !== null && appliedView === "none" && (
          // Keyed by the filters: a new filter starts from the full list (no quick filter / section picked).
          <StudentsOverview key={overviewQuery} query={overviewQuery} reloadKey={applied} onData={setOverviewRows} onFocusChange={setOverviewFocus} onOpen={setPanelId}
            beforeList={overviewFocus ? listToolbar : undefined} />
        )}
        {!(overviewFocus && !allocating && appliedView === "none") && listToolbar}


        {overviewFocus && !allocating && appliedView === "none" ? null : !hasLoaded ? (
          <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-16 text-center">
            <Users className="h-10 w-10 text-muted-foreground mb-3" />
            <p className="text-base font-medium">No Students Loaded</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">Set the filters above, then choose Load.</p>
          </div>
        ) : isFetching && students.length === 0 ? (
          <TableSkeleton rows={5} cols={visibleColumns.length} />
        ) : students.length === 0 ? (
          <EmptyState
            title={appliedView !== "none" ? "No incoming students here" : "No students yet"}
            description={
              appliedView !== "none"
                ? `No students are currently held by ${appliedView} and pre-registered to your department(s).`
                : "Once the College Office imports your branches' students, they show up here to be sectioned."
            }
          />
        ) : (
          <div className={cn("rounded-xl border overflow-hidden transition-opacity", isFetching && "opacity-60")}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    {visibleColumns.map((col) => (
                      <th
                        key={col.key}
                        className={cn(
                          "px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap",
                          col.hideOnMobile && "hidden md:table-cell",
                          col.className
                        )}
                      >
                        {col.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {students.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => (isFreshmanView ? router.push(withHodStudentsBack(`/hod/students/${row.id}`, listUrl)) : setPanelId(row.id))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (isFreshmanView) router.push(withHodStudentsBack(`/hod/students/${row.id}`, listUrl));
                          else setPanelId(row.id);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      className="bg-background hover:bg-muted/30 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
                    >
                      {visibleColumns.map((col) => (
                        <td
                          key={col.key}
                          className={cn("px-4 py-3 whitespace-nowrap", col.hideOnMobile && "hidden md:table-cell", col.className)}
                        >
                          {col.render ? col.render(row) : String(row[col.key] ?? "-")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <StudentQuickPanel
          showDownloadProfile
          key={panelId ?? "none"}
          studentId={panelId}
          info={panelId ? overviewRows?.[panelId] ?? null : null}
          onClose={() => setPanelId(null)}
          onOpenProfile={(id) => router.push(withHodStudentsBack(`/hod/students/${id}`, listUrl))}
          onOpenAttendance={(id) => router.push(withHodStudentsBack(`/hod/students/${id}/attendance?name=${encodeURIComponent(overviewRows?.[id]?.n ?? "")}`, listUrl))}
          onMove={(() => { const row = panelId ? students.find((r) => r.id === panelId) : undefined; return row ? () => { setPanelId(null); openAssign(row); } : undefined; })()}
        />

        {hasLoaded && total > 10 && !(overviewFocus && !allocating && appliedView === "none") && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => void showPage(p, pageSize)}
            onPageSizeChange={(size) => void showPage(1, size)}
            disabled={isFetching}
          />
        )}
      </div>

      <EditStudentDialog
        editTarget={editTarget} setEditTarget={setEditTarget}
        editRoll={editRoll} setEditRoll={setEditRoll}
        editStatus={editStatus} setEditStatus={setEditStatus}
        editLabBatch={editLabBatch} setEditLabBatch={setEditLabBatch}
        editLabBatchSuggestions={editLabBatchSuggestions}
        isSavingEdit={isSavingEdit} handleSaveEdit={handleSaveEdit}
      />

      <Dialog open={bulkMode !== null} onOpenChange={(open) => { if (!open && !isBulkApplying) closeBulk(); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {bulkMode === "unassign"
                ? `Unassign ${selectedStudents.length} student${selectedStudents.length === 1 ? "" : "s"}`
                : `Move / Assign ${selectedStudents.length} student${selectedStudents.length === 1 ? "" : "s"}`}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">Currently: {selectedFromSummary || "—"}</p>

            {bulkMode === "move" && (
              <div className="space-y-2">
                <Label>Move to section</Label>
                <Select
                  value={bulkSectionId}
                  onValueChange={(v) => { setBulkSectionId(v); void previewBulk("move", v); }}
                  disabled={bulkTargetSections.length === 0}
                >
                  <SelectTrigger><SelectValue placeholder="Select section" /></SelectTrigger>
                  <SelectContent>
                    {bulkTargetSections.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {(bulkSectionLabels.get(s.id) ?? s.name)} · {s.studentCount ?? 0} student{(s.studentCount ?? 0) === 1 ? "" : "s"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedYears.length > 1 ? (
                  <p className="text-xs text-amber-600">
                    The selected students are from different years. Filter by Year so every selected student is in the same year, then try again.
                  </p>
                ) : bulkTargetSections.length === 0 ? (
                  <p className="text-xs text-amber-600">
                    No section can take all the selected students; they may belong to different branches, or no section exists for them yet. Select students of one branch, or create the section first.
                  </p>
                ) : null}
              </div>
            )}

            {isPreviewing && <p className="text-sm text-muted-foreground">Checking…</p>}

            {bulkPlan && (
              <div className="space-y-3" data-testid="bulk-preview">
                <p className="text-sm">
                  <strong>{bulkPlan.moves.length}</strong> will be {bulkMode === "unassign" ? "unassigned" : "moved"}
                  {bulkPlan.skipped.length > 0 && <> · <strong className="text-amber-600">{bulkPlan.skipped.length}</strong> skipped</>}
                </p>
                {bulkPlan.moves.length > 0 && (
                  <div className="max-h-44 overflow-y-auto rounded-md border divide-y text-sm">
                    {bulkPlan.moves.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <span className="truncate"><span className="font-mono text-xs text-muted-foreground mr-2">{m.rollNumber || "—"}</span>{m.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{m.from || "Unassigned"} → {m.to || "Unassigned"}</span>
                      </div>
                    ))}
                  </div>
                )}
                {bulkPlan.skipped.length > 0 && (
                  <div className="max-h-32 overflow-y-auto rounded-md border border-amber-200 bg-amber-50/50 divide-y divide-amber-100 text-sm">
                    {bulkPlan.skipped.map((s) => (
                      <div key={s.id} className="px-3 py-1.5">
                        <span className="font-medium">{s.name}</span>
                        <span className="text-xs text-muted-foreground"> — {s.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
                {bulkPlan.skipped.length > 0 && bulkPlan.moves.length > 0 && (
                  <p className="text-xs text-muted-foreground">Skipped students are not changed.</p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeBulk} disabled={isBulkApplying}>Cancel</Button>
            <Button
              onClick={() => void applyBulk()}
              loading={isBulkApplying}
              disabled={isPreviewing || !bulkPlan || bulkPlan.moves.length === 0}
              variant={bulkMode === "unassign" ? "destructive" : "default"}
            >
              {bulkMode === "unassign" ? "Unassign" : "Move"}{bulkPlan && bulkPlan.moves.length > 0 ? ` ${bulkPlan.moves.length}` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AssignStudentDialog
        assignTarget={assignTarget} setAssignTarget={setAssignTarget}
        assignSectionId={assignSectionId} setAssignSectionId={setAssignSectionId}
        assignTargetSections={assignTargetSections} assignSectionLabels={assignSectionLabels}
        isAssigning={isAssigning} isUnassigning={isUnassigning}
        handleAssign={handleAssign} handleUnassign={handleUnassign}
      />
    </div>
  );
}

export default function HodStudentsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading students...</div>}>
      <HodStudentsContent />
    </Suspense>
  );
}
