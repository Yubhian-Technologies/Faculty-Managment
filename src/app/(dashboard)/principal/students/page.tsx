"use client";

import { MentorFilterSelect, type MentorOptions } from "@/components/students/MentorFilterSelect";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { Suspense, useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Search, Upload, Users } from "lucide-react";
import { ExportStudentsDialog } from "@/components/students/ExportStudentsDialog";
import Link from "next/link";
import { useAuthStore } from "@/store/authStore";
import { StudentsPageHeader } from "@/components/students/StudentsPageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Pagination } from "@/components/shared/Pagination";
import { toast } from "@/hooks/useToast";
import { departmentsOfferingCourse, yearOptionsForDepartment, yearOptionsForCourse } from "@/components/students/RosterFieldInputs";
import { LIST_ROSTER_FIELDS, rosterFieldDisplay } from "@/lib/students/rosterFields";
import { courseYearLabel, studentEntryType } from "@/lib/students/principalView";
import { StudentDepartmentCell } from "@/components/students/StudentDepartmentCell";
import { PROMOTION_MODES, PromotionTab, type PromotionMode } from "@/components/students/PromotionTab";
import { CollegeReport } from "@/components/gatePasses/CollegeReport";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";
import { StudentStrengthDashboard } from "@/components/students/StudentStrengthDashboard";
import { StudentsViewTabs } from "@/components/students/StudentsViewTabs";
import { GraduatedStudentsView } from "@/components/students/GraduatedStudentsView";
import type { StudentListItem, Department, AcademicYear, Course } from "@/types";
import { selectableYears } from "@/lib/college/courseYears";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import {
  buildDepartmentPickOptions, DEPARTMENT_PICK_ALL, departmentPickValue, dropEmptyFeederGroups, isDepartmentPickOffered, parseDepartmentPick,
} from "@/lib/departments/departmentPickTree";
import { sectionDepartmentNames, useCollegeSectionList } from "@/hooks/useSectionDepartments";
import { rollupDepartmentNamesForPick } from "@/lib/departments/departmentTree";
import { keepSectionPick, sectionFilterOptions, UNASSIGNED_SECTION } from "@/lib/students/sectionFilter";
import { useListUrlSync } from "@/hooks/useListUrlSync";
import { StudentQuickPanel, StudentsOverview, type OverviewStudent } from "@/components/students/hod/StudentsOverview";
import { buildListUrl, readListChoice, readListInt, readListString, withListBack } from "@/lib/listReturn";

const DEFAULT_PAGE_SIZE = 20;
const PAGE_SIZES = [10, 20, 30, 50]; // Pagination's options
const LIST_PATH = "/principal/students";
const ENTRY_TYPES = ["regular", "lateral"] as const;
// Course, Department, Section and Current year of Study are one column here ("Course and Year of Study").
const COLUMNS = LIST_ROSTER_FIELDS.filter((f) => f.key !== "department" && f.key !== "year");

// Promotion and Graduated Students used to be separate sidebar tabs; they now
// live here as sub-tabs (top-right pills, next to the page title) so all
// student-lifecycle actions sit under one "Students" entry in the nav.
const STUDENT_TABS = [
  { key: "roster", label: "All Students" },
  { key: "strength", label: "Student Strength" },
  { key: "promotion", label: "Promotion" },
  { key: "detained", label: "Detained & Discontinued" },
  { key: "gatePasses", label: "Gate Passes" },
  { key: "graduates", label: "Graduated" },
] as const;
type StudentTabKey = (typeof STUDENT_TABS)[number]["key"];

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

// Read-only, college-wide counterpart to college-office/students/page.tsx -
// same fetch shape (page/pageSize/search/department/course/year against
// /api/college/students, already unscoped for PRINCIPAL/VICE_PRINCIPAL - see
// UNSCOPED_ROLES in that route) and the same LIST_ROSTER_FIELDS table
// (already includes "Core Department", i.e. secondaryDepartment, so a
// freshman-year student held under a feeder department shows up correctly
// here too - see StudentRecord.secondaryDepartment's own doc-comment).
// No Add/Edit/Delete here - Principal browses; the department (HOD) and Office
// own the roster itself. Export (ExportStudentsDialog, read only) is offered.
function PrincipalStudentsContent() {
  const router = useRouter();
  // What the list was showing (tab, filters, search, page) when a student was
  // opened from it, or when the page was refreshed - read once, on arrival; the
  // list then mirrors its own state back into the URL (listUrl below).
  const searchParams = useSearchParams();
  const [restored] = useState(() => ({
    // Opens loaded (whole college), like the HOD page; ?load=0 keeps it empty.
    load: searchParams.get("load") !== "0",
    tab: readListChoice(searchParams, "tab", STUDENT_TABS.map((t) => t.key), "roster"),
    search: readListString(searchParams, "q", ""),
    department: readListString(searchParams, "department", "all"),
    coreDepartment: readListString(searchParams, "coreDepartment", "all"),
    course: readListString(searchParams, "course", "all"),
    year: /^\d+$/.test(searchParams.get("year") ?? "") ? (searchParams.get("year") as string) : "all",
    section: readListString(searchParams, "section", "all"),
    mentor: readListString(searchParams, "mentor", "all"),
    type: readListChoice<string>(searchParams, "type", ENTRY_TYPES, "all"),
    promo: readListChoice(searchParams, "promo", PROMOTION_MODES, "year") as PromotionMode,
    page: readListInt(searchParams, "page", 1),
    pageSize: readListInt(searchParams, "pageSize", DEFAULT_PAGE_SIZE, { allowed: PAGE_SIZES }),
  }));
  const [activeTab, setActiveTab] = useState<StudentTabKey>(restored.tab);
  const [promotionMode, setPromotionMode] = useState<PromotionMode>(restored.promo);
  // Promotion and Detained move students, so the list is re-read when it is opened again after either.
  const listStale = useRef(restored.tab === "promotion" || restored.tab === "detained");
  const isCollegeAdmin = useAuthStore((st) => st.user?.realRole === "COLLEGE_ADMIN");
  const [students, setStudents] = useState<StudentListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [years, setYears] = useState<number[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseNames, setCourseNames] = useState<string[]>([]);
  const [isMetadataLoading, setIsMetadataLoading] = useState(true);
  // A restored list loads itself on arrival (once the filter options are in), so
  // it starts out loading rather than flashing the empty state.
  const [isFetching, setIsFetching] = useState(restored.load);

  // The pickers below are a DRAFT: nothing is read until Load. `applied` is what the last Load
  // asked for (and what the URL and the table show); `nonce` makes a repeat Load re-read.
  const [search, setSearch] = useState(restored.search);
  // One Department pick: sub-departments and core branches sit under their department.
  const [deptPick, setDeptPick] = useState(
    departmentPickValue(restored.department === "all" ? "" : restored.department, restored.coreDepartment === "all" ? "" : restored.coreDepartment)
  );
  const { department: pickedDept, coreDepartment: pickedCore } = parseDepartmentPick(deptPick);
  const deptFilter = pickedDept || "all";
  const coreDeptFilter = pickedCore || "all";
  const [yearFilter, setYearFilter] = useState<string>(restored.year);
  const [courseFilter, setCourseFilter] = useState<string>(restored.course);
  const [sectionPick, setSectionPick] = useState<string>(restored.section);
  // Mentor filter (lib/students/mentorFilter.ts): choices from the last list response.
  const [mentorFilter, setMentorFilter] = useState<string>(restored.mentor);
  const [mentorName, setMentorName] = useState("");
  const [mentorOptions, setMentorOptions] = useState<MentorOptions | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>(restored.type);
  type Applied = { search: string; dept: string; core: string; course: string; year: string; section: string; type: string; mentor: string; nonce: number };
  const [applied, setApplied] = useState<Applied | null>(() =>
    restored.load
      ? { search: restored.search.trim().toLowerCase(), dept: restored.department, core: restored.coreDepartment, course: restored.course, year: restored.year, section: restored.section, type: restored.type, mentor: restored.mentor, nonce: 0 }
      : null
  );
  const hasLoaded = applied !== null;
  // The HOD Students overview over the whole college (number cards, section cards, quick filters), for the
  // applied Course / Year / Department; the search box and Section pick narrow only the list below.
  const [overviewRows, setOverviewRows] = useState<Record<string, OverviewStudent> | null>(null);
  const [overviewFocus, setOverviewFocus] = useState(false);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [page, setPage] = useState(restored.page);
  const [pageSize, setPageSize] = useState(restored.pageSize);

  const loadMetadata = useCallback(async () => {
    try {
      const [deptsRes, yearsRes, coursesRes] = await Promise.all([
        fetchDepartments().then((r) => r.json() as Promise<{ departments: Department[] }>),
        fetch("/api/college/academic-years").then((r) => r.json() as Promise<{ academicYears?: AcademicYear[] }>).catch(() => ({ academicYears: [] })),
        fetch("/api/college/courses").then((r) => r.json() as Promise<{ courses?: Course[] }>).catch(() => ({ courses: [] })),
      ]);
      setDepartments(deptsRes.departments ?? []);
      const loadedCourses = coursesRes.courses ?? [];
      setCourses(loadedCourses);
      setCourseNames(
        Array.from(new Set(loadedCourses.map((c) => c.name?.trim()).filter(Boolean) as string[]))
          .sort((a, b) => a.localeCompare(b))
      );
      const configured = (yearsRes.academicYears ?? []).map((y) => y.yearNumber).filter(Boolean);
      setYears(selectableYears(configured, loadedCourses));
    } catch {
      toast({ variant: "destructive", title: "Unable to load filter options" });
    } finally {
      setIsMetadataLoading(false);
    }
  }, []);

  // The ids of the list as last loaded: turning a page then reads only that page's students. Load / Refresh
  // re-reads everything.
  const loadedIds = useRef<{ filters: unknown; ids: string[] } | null>(null);

  const executeLoad = useCallback(async (targetPage = page, targetPageSize = pageSize) => {
    setIsFetching(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(targetPage));
      params.set("pageSize", String(targetPageSize));
      params.set("sem", "1");
      if (!applied) return;
      if (applied.search) params.set("search", applied.search);
      if (applied.dept !== "all") params.set("department", applied.dept);
      if (applied.core !== "all") params.set("coreDepartment", applied.core);
      if (applied.course !== "all") params.set("course", applied.course);
      if (applied.section !== "all") params.set("section", applied.section);
      if (applied.mentor !== "all") params.set("mentor", applied.mentor);
      if (applied.type !== "all") params.set("entry", applied.type);
      if (applied.year !== "all") params.set("year", applied.year);
      // "All years" for a department means the years it actually teaches - a
      // department filter matches Core Department too, so without this a branch
      // teaching years 2-4 also returned its feeder's 1st years.
      else if (applied.dept !== "all") {
        const configured = yearOptionsForDepartment(departments, courses, applied.dept, applied.course === "all" ? "" : applied.course, years);
        if (configured.length > 0) params.set("years", configured.join(","));
      }

      const known = loadedIds.current?.filters === applied ? loadedIds.current.ids : null;
      const pageIds = known?.slice((targetPage - 1) * targetPageSize, targetPage * targetPageSize);
      params.set("withIds", "1");
      const res = await fetch(pageIds?.length ? `/api/college/students?sem=1&pageIds=${pageIds.join(",")}` : `/api/college/students?${params.toString()}`);
      const json = await res.json() as { students?: StudentListItem[]; total?: number; orderedIds?: string[]; error?: string; mentorOptions?: MentorOptions };
      if (json.mentorOptions) setMentorOptions(json.mentorOptions);
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to load students" });
        return;
      }
      const data = json.students ?? [];
      if (json.orderedIds) loadedIds.current = { filters: applied, ids: json.orderedIds };
      const grandTotal = json.total ?? (pageIds?.length ? known!.length : 0);
      if (data.length === 0 && targetPage > 1 && grandTotal > 0) {
        const lastPage = Math.max(1, Math.ceil(grandTotal / targetPageSize));
        setPage(lastPage);
        return;
      }
      setStudents(data);
      setTotal(grandTotal);
    } catch {
      toast({ variant: "destructive", title: "Unable to load students" });
    } finally {
      setIsFetching(false);
    }
  }, [page, pageSize, applied, departments, courses, years]);

  // Load filter metadata once on mount
  useEffect(() => {
    void (async () => { await loadMetadata(); })();
  }, [loadMetadata]);

  // Re-reads on Load (a new `applied`) and on page / page size - never on a filter edit.
  // Waits for the filter options (a restored list is "loaded" before they arrive):
  // the department's configured years, part of the query, come from them.
  useEffect(() => {
    if (!hasLoaded || isMetadataLoading) return;
    void executeLoad(page, pageSize);
  }, [hasLoaded, isMetadataLoading, page, pageSize, applied, executeLoad]);

  const overviewQuery = useMemo(() => {
    if (!applied || isMetadataLoading) return null;
    const q = new URLSearchParams();
    if (applied.dept !== "all") q.set("department", applied.dept);
    if (applied.core !== "all") q.set("coreDepartment", applied.core);
    if (applied.course !== "all") q.set("course", applied.course);
    if (applied.year !== "all") q.set("year", applied.year);
    else if (applied.dept !== "all") {
      const configured = yearOptionsForDepartment(departments, courses, applied.dept, applied.course === "all" ? "" : applied.course, years);
      if (configured.length > 0) q.set("years", configured.join(","));
    }
    return q.toString();
  }, [applied, isMetadataLoading, departments, courses, years]);

  // The list's own URL: tab, what is loaded, filters, search, page and page size.
  // Kept in the address bar so a refresh or the browser's Back button restores the
  // view, and carried to a student's profile in `?back=` for its Back button.
  const listUrl = useMemo(
    () => buildListUrl(
      LIST_PATH,
      {
        tab: activeTab, load: hasLoaded, department: applied?.dept ?? "all", coreDepartment: applied?.core ?? "all", course: applied?.course ?? "all",
        year: applied?.year ?? "all", section: applied?.section ?? "all", mentor: applied?.mentor ?? "all", type: applied?.type ?? "all", q: applied?.search ?? "", page, pageSize,
        promo: activeTab === "promotion" ? promotionMode : "year",
      },
      { tab: "roster", department: "all", coreDepartment: "all", course: "all", year: "all", section: "all", mentor: "all", type: "all", page: 1, pageSize: DEFAULT_PAGE_SIZE, promo: "year" }
    ),
    [activeTab, promotionMode, hasLoaded, applied, page, pageSize]
  );
  useListUrlSync(listUrl, LIST_PATH);

  // Which departments a section is actually filed under - the Department filter
  // is drawn from these, not from the whole department list.
  const { sections: collegeSections, loaded: sectionsLoaded } = useCollegeSectionList();
  const sectionDepartments = useMemo(() => sectionDepartmentNames(collegeSections), [collegeSections]);

  const activeDepartments = useMemo(
    () => departments.filter((d) => d.isActive).sort((a, b) => a.name.localeCompare(b.name)),
    [departments]
  );

  // Only the departments that resolve to sections - their own, or those of a branch they manage - plus a
  // parent that organises sub-departments; each sub-department and each core branch is listed beneath the
  // department that owns it (one field, no separate Core department). See lib/departments/departmentPickTree.ts.
  const departmentPickOptions = useMemo(() => {
    const offered = courseFilter === "all"
      ? activeDepartments
      : (() => {
        const offeringIds = new Set(departmentsOfferingCourse(departments, courses, courseFilter).map((d) => d.id));
        return activeDepartments.filter((d) => offeringIds.has(d.id));
      })();
    return dropEmptyFeederGroups(buildDepartmentPickOptions(offered, departments, sectionDepartments), sectionDepartments);
  }, [courseFilter, activeDepartments, departments, courses, sectionDepartments]);

  const yearFilterOptions = useMemo(() => {
    if (deptFilter !== "all") {
      return yearOptionsForDepartment(departments, courses, deptFilter, courseFilter === "all" ? "" : courseFilter, years);
    }
    return yearOptionsForCourse(courses, courseFilter === "all" ? undefined : courseFilter, years);
  }, [deptFilter, courseFilter, departments, courses, years]);

  // Section names to offer: every section of the college, narrowed only by the
  // picked Department (rolled up like the list's own Department filter) and
  // Year. A pick the narrowing no longer offers drops back to "All sections".
  const sectionOptions = useMemo(
    () => sectionFilterOptions(collegeSections, {
      departments: !sectionsLoaded || deptFilter === "all" ? [] : rollupDepartmentNamesForPick(departments, deptFilter, sectionDepartments),
      year: yearFilter,
    }),
    [collegeSections, sectionsLoaded, deptFilter, departments, sectionDepartments, yearFilter]
  );
  const sectionFilter = keepSectionPick(sectionPick, sectionOptions, sectionsLoaded);

  function onSearchChange(value: string) {
    setSearch(value);
  }

  function onCourseFilterChange(value: string) {
    const nextOptions = value === "all"
      ? activeDepartments
      : activeDepartments.filter((d) => new Set(departmentsOfferingCourse(departments, courses, value).map((o) => o.id)).has(d.id));
    const nextPickOptions = dropEmptyFeederGroups(buildDepartmentPickOptions(nextOptions, departments, sectionDepartments), sectionDepartments);
    const pickStillValid = isDepartmentPickOffered(nextPickOptions, deptPick);
    if (!pickStillValid) setDeptPick(DEPARTMENT_PICK_ALL);
    const nextDept = pickStillValid ? deptFilter : "all";
    const nextYearOptions = nextDept === "all"
      ? yearOptionsForCourse(courses, value === "all" ? undefined : value, years)
      : yearOptionsForDepartment(departments, courses, nextDept, value === "all" ? "" : value, years);
    if (yearFilter !== "all" && !nextYearOptions.includes(Number(yearFilter))) setYearFilter("all");
    setCourseFilter(value);
  }

  function onDeptPickChange(value: string) {
    const { department } = parseDepartmentPick(value);
    const nextYearOptions = !department
      ? yearOptionsForCourse(courses, courseFilter === "all" ? undefined : courseFilter, years)
      : yearOptionsForDepartment(departments, courses, department, courseFilter === "all" ? "" : courseFilter, years);
    if (yearFilter !== "all" && !nextYearOptions.includes(Number(yearFilter))) setYearFilter("all");
    setDeptPick(value);
  }

  function onYearFilterChange(value: string) {
    setYearFilter(value);
  }

  function handlePageChange(newPage: number) {
    setPage(newPage);
  }

  function handlePageSizeChange(newPageSize: number) {
    setPageSize(newPageSize);
    setPage(1);
  }

  const filtersChanged = applied !== null && (
    applied.search !== search.trim().toLowerCase() || applied.dept !== deptFilter || applied.core !== coreDeptFilter
    || applied.course !== courseFilter || applied.year !== yearFilter || applied.section !== sectionFilter || applied.mentor !== mentorFilter || applied.type !== typeFilter
  );

  // The only thing that reads: freeze the pickers as `applied`; the effect above fetches.
  function handleLoad() {
    setPage(1);
    setApplied((prev) => ({
      search: search.trim().toLowerCase(), dept: deptFilter, core: coreDeptFilter, course: courseFilter, year: yearFilter, section: sectionFilter, type: typeFilter, mentor: mentorFilter,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }

  // Search and filters, shown directly above the student list (below the number and section cards).
  const filters = (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleLoad();
            }
          }}
          placeholder="Search by name, Regd. No or email"
          aria-label="Search students"
          className="pl-9"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Select value={courseFilter} onValueChange={onCourseFilterChange}>
          <SelectTrigger className="min-w-44 flex-1"><SelectValue placeholder="All courses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All courses</SelectItem>
            {courseNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={yearFilter} onValueChange={onYearFilterChange}>
          <SelectTrigger className="min-w-32 flex-1"><SelectValue placeholder="All years" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {yearFilterOptions.map((y) => <SelectItem key={y} value={String(y)}>{ordinalYear(y)}</SelectItem>)}
          </SelectContent>
        </Select>
        <DepartmentPickSelect value={deptPick} onChange={onDeptPickChange} options={departmentPickOptions} className="min-w-56 flex-1" />
        <Select value={sectionFilter} onValueChange={setSectionPick}>
          <SelectTrigger className="min-w-36 flex-1"><SelectValue placeholder="All sections" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sections</SelectItem>
            <SelectItem value={UNASSIGNED_SECTION}>Unassigned</SelectItem>
            {sectionOptions.map((s) => <SelectItem key={s} value={s}>Section {s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="min-w-40 flex-1" aria-label="Student Type"><SelectValue placeholder="All student types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All student types</SelectItem>
            <SelectItem value="regular">Regular</SelectItem>
            <SelectItem value="lateral">Lateral</SelectItem>
          </SelectContent>
        </Select>
        <MentorFilterSelect value={mentorFilter} onChange={(v, n) => { setMentorFilter(v); setMentorName(n); }} options={mentorOptions} pickedName={mentorName} className="min-w-44 flex-1" />
        <Button
          type="button"
          onClick={handleLoad}
          disabled={isFetching || isMetadataLoading}
          className="whitespace-nowrap"
        >
          {isFetching ? "Loading…" : filtersChanged ? "Apply filters" : hasLoaded ? "Refresh" : "Load"}
        </Button>
      </div>
    </div>
  );

  function changeTab(next: StudentTabKey) {
    if (next === "promotion" || next === "detained") listStale.current = true;
    else if (next === "roster" && listStale.current) {
      listStale.current = false;
      setApplied((prev) => prev && { ...prev, nonce: prev.nonce + 1 });
    }
    setActiveTab(next);
  }

  return (
    <div className="space-y-6">
      <StudentsPageHeader
        title="Students Data"
        description={
          activeTab === "strength"
            ? "Student Data: Course, Department, Year, Section-wise"
            : activeTab === "promotion"
            ? "Move students to the next year or the next semester"
            : activeTab === "detained"
            ? "Manage students who are detained, discontinued or reinstated"
            : activeTab === "gatePasses"
            ? "Day Scholars' gate passes across the college (view only)"
            : activeTab === "graduates"
            ? "List of students who have completed their programme"
            : undefined
        }
        tabs={<StudentsViewTabs tabs={STUDENT_TABS} value={activeTab} onChange={changeTab} />}
        actions={
          activeTab === "roster" ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}><Download className="h-4 w-4 mr-2" />Export</Button>
              {/* The College Admin also runs the College Office's student import (add, map Regd. Nos, update, sync with the final list). */}
              {isCollegeAdmin && (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/college-office/students/import"><Upload className="h-4 w-4 mr-2" />Import</Link>
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {activeTab === "strength" ? (
        <StudentStrengthDashboard />
      ) : activeTab === "promotion" ? (
        <PromotionTab mode={promotionMode} onModeChange={setPromotionMode} />
      ) : activeTab === "detained" ? (
        <DetainedRegister />
      ) : activeTab === "gatePasses" ? (
        <CollegeReport />
      ) : activeTab === "graduates" ? (
        <GraduatedStudentsView showHeader={false} studentDetailHref={(id) => withListBack(`/principal/students/${id}`, listUrl, LIST_PATH)} />
      ) : (
        <>
          {hasLoaded && overviewQuery !== null && (
            <StudentsOverview key={overviewQuery} query={overviewQuery} reloadKey={applied} onData={setOverviewRows} onFocusChange={setOverviewFocus} onOpen={setPanelId}
              beforeList={overviewFocus ? filters : undefined} />
          )}

          {!overviewFocus && filters}

          {overviewFocus ? null : !hasLoaded ? (
            <div className="flex flex-col items-center justify-center py-20 text-center border rounded-lg bg-card">
              <Users className="h-10 w-10 text-muted-foreground mb-3" />
              <p className="font-medium text-base">Click Load to view students</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">Select filters above (or leave them as All) and choose Load to view the student list.</p>
            </div>
          ) : isFetching && students.length === 0 ? (
            <div className="space-y-2">
              {[1, 2, 3, 4, 5].map((i) => <div key={i} className="h-12 rounded-lg border bg-muted/30 animate-pulse" />)}
            </div>
          ) : students.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center border rounded-lg bg-card">
              <Users className="h-10 w-10 text-muted-foreground mb-3" />
              <p className="font-medium">{total === 0 ? "No students found" : "No students match your filters"}</p>
              <p className="text-sm text-muted-foreground mt-1">
                {total === 0 ? "Nothing has been added to the roster yet." : "Try adjusting your search or filters."}
              </p>
            </div>
          ) : (
            <Card>
              <CardContent className={`p-0 transition-opacity ${isFetching ? "opacity-60" : ""}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                        <th className="p-3 font-medium">S.No</th>
                        {COLUMNS.map((f) => (
                          <th key={f.key} className="p-3 font-medium whitespace-nowrap">{f.key === "course" ? "Course and Year of Study" : f.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {students.map((s, i) => (
                        <tr
                          key={s.id}
                          onClick={() => router.push(withListBack(`/principal/students/${s.id}`, listUrl, LIST_PATH))}
                          className={`border-b last:border-0 cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 0 ? "" : "bg-muted/20"}`}
                        >
                          <td className="p-3 text-muted-foreground whitespace-nowrap">{(page - 1) * pageSize + i + 1}</td>
                          {COLUMNS.map((f) => {
                            const value = f.key === "studentType" ? studentEntryType(s) : rosterFieldDisplay(f, s);
                            return (
                              <td key={f.key} className={`p-3 whitespace-nowrap ${f.key === "name" ? "font-medium" : ""}`}>
                                {f.key === "course" ? (
                                  <div className="space-y-0.5">
                                    <div className="font-medium">{courseYearLabel(s, departments) || <span className="text-muted-foreground/50">—</span>}</div>
                                    <div className="text-xs text-muted-foreground">
                                      <StudentDepartmentCell department={s.department} coreDepartment={s.secondaryDepartment} />
                                    </div>
                                  </div>
                                ) : value || <span className="text-muted-foreground/50">—</span>}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <StudentQuickPanel
            showDownloadProfile
            studentId={panelId}
            info={panelId ? overviewRows?.[panelId] ?? null : null}
            onClose={() => setPanelId(null)}
            onOpenProfile={(id) => router.push(withListBack(`/principal/students/${id}`, listUrl, LIST_PATH))}
            onOpenAttendance={(id) => router.push(withListBack(`/principal/students/${id}/attendance?name=${encodeURIComponent(overviewRows?.[id]?.n ?? "")}`, listUrl, LIST_PATH))}
          />

          {hasLoaded && total > 0 && !overviewFocus && (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
              disabled={isFetching}
            />
          )}
        </>
      )}
      <ExportStudentsDialog open={exportOpen} onOpenChange={setExportOpen} mode="college" departments={departments} courses={courses} years={years} mergeCourseColumn />
    </div>
  );
}

export default function PrincipalStudentsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading students...</div>}>
      <PrincipalStudentsContent />
    </Suspense>
  );
}
