"use client";

import { cachedFetch, clearCachedFetches, REFERENCE_REUSE_MS } from "@/lib/client/cachedFetch";
import { PermanentDeletionCard } from "@/components/deletion/PermanentDeletionCard";
import type { MentorOptions } from "@/components/students/MentorFilterSelect";
import { StudentQuickPanel, StudentsOverview, type OverviewStudent } from "@/components/students/hod/StudentsOverview";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Upload, Download, Users } from "lucide-react";
import { StudentsPageHeader } from "@/components/students/StudentsPageHeader";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/shared/Pagination";
import { toast } from "@/hooks/useToast";
import { departmentsOfferingCourse, yearOptionsForDepartment, yearOptionsForCourse } from "@/components/students/RosterFieldInputs";
import { StudentFormDialog } from "@/components/students/StudentFormDialog";

import { Card } from "@/components/ui/card";
import { GraduatedStudentsView } from "@/components/students/GraduatedStudentsView";
import { PromotionTab, type PromotionMode } from "@/components/students/PromotionTab";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";
import { StudentStrengthDashboard } from "@/components/students/StudentStrengthDashboard";
import { StudentsViewTabs } from "@/components/students/StudentsViewTabs";
import { ExportStudentsDialog } from "@/components/students/ExportStudentsDialog";
import type { StudentListItem, Department, AcademicYear, Course } from "@/types";
import { selectableYears } from "@/lib/college/courseYears";
import {
  buildDepartmentPickOptions, DEPARTMENT_PICK_ALL, departmentPickValue, dropEmptyFeederGroups, isDepartmentPickOffered, parseDepartmentPick,
} from "@/lib/departments/departmentPickTree";
import { sectionDepartmentNames, useCollegeSectionList } from "@/hooks/useSectionDepartments";
import { rollupDepartmentNamesForPick } from "@/lib/departments/departmentTree";
import { keepSectionPick, sectionFilterOptions } from "@/lib/students/sectionFilter";
import { useListUrlSync } from "@/hooks/useListUrlSync";
import { useListScroll } from "@/hooks/useListScroll";
import { useAuth } from "@/hooks/useAuth";
import { buildListUrl, withListBack } from "@/lib/listReturn";
import { StudentListFilterBar } from "@/components/students/office/StudentListFilterBar";
import { BulkActionBar } from "@/components/students/office/BulkActionBar";
import { StudentRosterTable } from "@/components/students/office/StudentRosterTable";
import { useStudentLogins } from "@/components/students/office/useStudentLogins";
import { useStudentSelection } from "@/components/students/office/useStudentSelection";
import {
  DEFAULT_PAGE_SIZE, STUDENT_TABS, filtersToParams, overviewQueryOf, restoreListState,
  type StudentListFilters, type StudentTabKey,
} from "@/components/students/office/listFilters";

// The Add and Edit forms collect every field the roster import collects, in the
// template's order - see src/lib/students/rosterFields.ts, the one definition
// all of this reads from. Previously Add asked for 7 of the 35, so a manually
// added student silently carried less than an imported one.
//
// Section is still not collected: like the import, every manual add is
// "unassigned" and the department (sub-)HOD sections the student later. Regd. No
// IS offered at intake (it's a template column, provisional only), but is
// read-only when editing - correcting it afterwards is the department's, and
// theirs is the only path that checks it for uniqueness.
// The Add/Edit form itself (fields, validation, save request) lives in
// StudentFormDialog - the single canonical implementation this page and the
// Student profile page's own Edit button both use.

const LIST_PATH = "/college-office/students";

function OfficeStudentsContent() {
  const router = useRouter();
  const { user } = useAuth();
  // What the list was showing (tab, applied filters, page) when a student was
  // opened from it, or when the page was refreshed - read once, on arrival; the
  // list then mirrors its own applied state back into the URL (listUrl below).
  const searchParams = useSearchParams();
  const [restored] = useState(() => restoreListState(searchParams));
  const [activeTab, setActiveTab] = useState<StudentTabKey>(restored.tab);
  const [promotionMode, setPromotionMode] = useState<PromotionMode>(restored.promo);
  const [students, setStudents] = useState<StudentListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [years, setYears] = useState<number[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseNames, setCourseNames] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  // A restored list loads itself on arrival, so it starts out loading rather
  // than flashing the "Load Students" prompt.
  const [isFetching, setIsFetching] = useState(restored.load);

  // The filter controls below (search, course, department, year, type, roll
  // range) only EDIT a draft - nothing is read from the database while they
  // change. `appliedFilters` is the snapshot of that draft taken when the user
  // presses Load (or Enter in a text box), and is the only thing the list
  // request is built from. It stays null until the first Load, so the page
  // reads no students on open. Paging and the page size re-read with the
  // applied snapshot - never with a half-edited draft.
  // A restored list starts with the draft equal to the snapshot it was showing.
  const [search, setSearch] = useState(restored.filters.search);
  // One Department pick: sub-departments and core branches are listed under their department.
  const [deptPick, setDeptPick] = useState(
    departmentPickValue(restored.filters.department === "all" ? "" : restored.filters.department, restored.filters.coreDepartment === "all" ? "" : restored.filters.coreDepartment)
  );
  const { department: pickedDept, coreDepartment: pickedCore } = parseDepartmentPick(deptPick);
  const deptFilter = pickedDept || "all";
  const coreDeptValue = pickedCore || "all";
  const [yearFilter, setYearFilter] = useState<string>(restored.filters.year);
  const [courseFilter, setCourseFilter] = useState<string>(restored.filters.course);
  const [studentTypeFilter, setStudentTypeFilter] = useState<string>(restored.filters.studentType);
  const [rollFrom, setRollFrom] = useState(restored.filters.rollFrom);
  const [rollTo, setRollTo] = useState(restored.filters.rollTo);
  // Mentor filter: the picked mentor (+ its name, to show it while the choices reload) and the choices the last
  // list response offered (mentors of the students the other filters match).
  const [mentorFilter, setMentorFilter] = useState<string>(restored.filters.mentor);
  const [mentorName, setMentorName] = useState("");
  const [mentorOptions, setMentorOptions] = useState<MentorOptions | null>(null);
  const [sectionPick, setSectionPick] = useState<string>(restored.filters.section);
  const [appliedFilters, setAppliedFilters] = useState<StudentListFilters | null>(restored.load ? restored.filters : null);
  const loadSeq = useRef(0);
  const [page, setPage] = useState(restored.page);
  const [pageSize, setPageSize] = useState(restored.pageSize);

  const [addOpen, setAddOpen] = useState(false);
  // Set when the dialog is editing an existing student rather than adding one -
  // StudentFormDialog tells them apart the same way.
  const [editTarget, setEditTarget] = useState<StudentListItem | null>(null);

  const [exportOpen, setExportOpen] = useState(false);

  const loadMetadata = useCallback(async () => {
    try {
      const [deptsRes, yearsRes, coursesRes] = await Promise.all([
        fetchDepartments().then((r) => r.json() as Promise<{ departments: Department[] }>),
        cachedFetch("/api/college/academic-years", REFERENCE_REUSE_MS).then((r) => r.json() as Promise<{ academicYears?: AcademicYear[] }>).catch(() => ({ academicYears: [] })),
        cachedFetch("/api/college/courses", REFERENCE_REUSE_MS).then((r) => r.json() as Promise<{ courses?: Course[] }>).catch(() => ({ courses: [] })),
      ]);
      setDepartments(deptsRes.departments ?? []);
      const loadedCourses = coursesRes.courses ?? [];
      setCourses(loadedCourses);
      // Every department owns its own Course doc for the same programme, so
      // the raw list repeats "Bachelor of Technology" once per department -
      // the picker wants the distinct programme names.
      setCourseNames(
        Array.from(new Set(loadedCourses.map((c) => c.name?.trim()).filter(Boolean) as string[]))
          .sort((a, b) => a.localeCompare(b))
      );
      // Prefer the college's configured academic years; failing that the years of the longest
      // course the college runs (selectableYears) - never an invented 1-4.
      const configured = (yearsRes.academicYears ?? []).map((y) => y.yearNumber).filter(Boolean);
      // The college-wide Academic Years list (Principal-managed, sequential
      // add/remove) has no idea which years any real course actually reaches
      // - it can carry more years than the longest course the college offers,
      // which would otherwise sit in the Year filter as a dead option no
      // student can ever have. Cap at the longest real course duration - the
      // same cap the Principal's own Years Taught editor already enforces.
      setYears(selectableYears(configured, loadedCourses));
    } catch {
      toast({ variant: "destructive", title: "Unable to load filter options" });
    }
  }, []);

  // The ids of the list as last loaded: turning a page then reads only that page's students. Load / Refresh, and
  // any change made here (reloadStudents), re-reads everything.
  const loadedIds = useRef<{ filters: unknown; ids: string[] } | null>(null);

  const loadStudents = useCallback(async () => {
    if (!appliedFilters) return;
    const seq = ++loadSeq.current;
    setIsFetching(true);
    try {
      const params = filtersToParams(appliedFilters);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      params.set("sem", "1"); // each student's running semester, for "Course and Year of Study"

      const known = loadedIds.current?.filters === appliedFilters ? loadedIds.current.ids : null;
      const pageIds = known?.slice((page - 1) * pageSize, page * pageSize);
      params.set("withIds", "1");
      const res = await cachedFetch(pageIds?.length ? `/api/college/students?sem=1&pageIds=${pageIds.join(",")}` : `/api/college/students?${params.toString()}`);
      const json = await res.json() as { students?: StudentListItem[]; total?: number; orderedIds?: string[]; error?: string; mentorOptions?: MentorOptions };
      if (seq !== loadSeq.current) return; // a newer Load / page change superseded this one
      if (json.mentorOptions) setMentorOptions(json.mentorOptions);
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to load students" });
        return;
      }
      const data = json.students ?? [];
      if (json.orderedIds) loadedIds.current = { filters: appliedFilters, ids: json.orderedIds };
      const grandTotal = json.total ?? (pageIds?.length ? known!.length : 0);
      // The page we asked for came back empty even though matches exist - the
      // row that used to be here was just deleted, or a filter change
      // narrowed the count out from under the page we were on. Step back to
      // the last real page instead of leaving a blank table.
      if (data.length === 0 && page > 1 && grandTotal > 0) {
        setPage(Math.max(1, Math.ceil(grandTotal / pageSize)));
        return;
      }
      setStudents(data);
      setTotal(grandTotal);
    } catch {
      if (seq === loadSeq.current) toast({ variant: "destructive", title: "Unable to load students" });
    } finally {
      if (seq === loadSeq.current) {
        setIsFetching(false);
        setIsLoading(false);
      }
    }
  }, [page, pageSize, appliedFilters]);

  const reloadStudents = useCallback(() => {
    loadedIds.current = null;
    return loadStudents();
  }, [loadStudents]);

  // Wrapped so the loaders' setState calls aren't reachable synchronously from
  // the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    void (async () => { await loadMetadata(); })();
  }, [loadMetadata]);

  // Reads students only once Load has produced an applied snapshot, and again
  // when that snapshot, the page or the page size changes - never because a
  // draft filter did.
  useEffect(() => {
    if (!appliedFilters) return;
    void (async () => { await loadStudents(); })();
  }, [loadStudents, appliedFilters]);

  // The list's own URL: tab, the APPLIED filters (what is on screen - not a
  // half-edited draft), page and page size. Kept in the address bar so a refresh
  // or the browser's Back button restores the view, and carried to a student's
  // profile in `?back=` for its Back button.
  const listUrl = useMemo(
    () => buildListUrl(
      LIST_PATH,
      {
        tab: activeTab,
        promo: activeTab === "promotion" ? promotionMode : "semester",
        load: appliedFilters !== null,
        q: appliedFilters?.search, department: appliedFilters?.department, coreDepartment: appliedFilters?.coreDepartment,
        years: appliedFilters?.years, course: appliedFilters?.course, year: appliedFilters?.year,
        studentType: appliedFilters?.studentType, rollFrom: appliedFilters?.rollFrom, rollTo: appliedFilters?.rollTo,
        section: appliedFilters?.section, mentor: appliedFilters?.mentor,
        page, pageSize,
      },
      { tab: "roster", promo: "semester", department: "all", coreDepartment: "all", course: "all", year: "all", studentType: "all", section: "all", mentor: "all", page: 1, pageSize: DEFAULT_PAGE_SIZE }
    ),
    [activeTab, promotionMode, appliedFilters, page, pageSize]
  );
  useListUrlSync(listUrl, LIST_PATH);

  // The whole-college overview above the list (number cards, a card per section, quick filters, focused list) - the
  // same one the HOD and Principal see, over the applied Department / Branch / Course / Year.
  const [overviewRows, setOverviewRows] = useState<Record<string, OverviewStudent> | null>(null);
  const [overviewFocus, setOverviewFocus] = useState(false);
  const [panelId, setPanelId] = useState<string | null>(null);
  const overviewQuery = useMemo(() => (appliedFilters ? overviewQueryOf(appliedFilters) : null), [appliedFilters]);
  // Back from a student's page: to the same place in the list (the cards above it must be in first).
  useListScroll(listUrl, activeTab === "roster" && !isFetching && students.length > 0 && overviewRows !== null);

  // Which departments a section is actually filed under - the Department
  // filter's options are drawn from these, not from the whole department list.
  const { sections: collegeSections, loaded: sectionsLoaded } = useCollegeSectionList();
  const sectionDepartments = useMemo(() => sectionDepartmentNames(collegeSections), [collegeSections]);

  const activeDepartments = useMemo(
    () => departments.filter((d) => d.isActive).sort((a, b) => a.name.localeCompare(b.name)),
    [departments]
  );

  // Course -> Department -> Year cascade: once a course is picked, only the
  // department(s) that actually own a Course doc for it are offered; once a
  // department is picked (with whichever course, if any, is set), only the
  // years that department actually teaches for it are offered. Reuses the
  // same resolution the Add/Edit form's own Course/Department/Year fields
  // already use (RosterFieldInputs.tsx), so a filter never suggests a
  // department/year combination that couldn't really exist.
  //
  // Narrowed once more to the departments that actually resolve to sections -
  // their own, or those of a branch they manage - plus a parent that organises
  // sub-departments (picking it means "all of them"), with each sub-department
  // listed beneath its parent. See lib/departments/departmentTree.ts.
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
    // No department picked yet - still cap by the chosen course's own Years
    // Taught duration (Course.durationYears, set by the Principal), rather
    // than falling all the way back to every college-configured year.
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

  // The draft as the exact filter set a request would carry.
  const draftFilters = useMemo<StudentListFilters>(() => ({
    search: search.trim().toLowerCase(),
    department: deptFilter,
    coreDepartment: coreDeptValue,
    // "All years" for a department means the years it actually teaches - the
    // same list the Year dropdown offers. Without this, picking a branch that
    // teaches years 2-4 also returned the 1st years its feeder department holds
    // for it, because a department filter matches Core Department too.
    years: deptFilter === "all" ? "" : yearFilterOptions.join(","),
    course: courseFilter,
    year: yearFilter,
    studentType: studentTypeFilter,
    rollFrom: rollFrom.trim(),
    rollTo: rollTo.trim(),
    section: sectionFilter,
    mentor: mentorFilter,
  }), [search, deptFilter, coreDeptValue, yearFilterOptions, courseFilter, yearFilter, studentTypeFilter, rollFrom, rollTo, sectionFilter, mentorFilter]);

  // True once a list is on screen and the filter bar has been edited since -
  // the table still shows the previous Load's results until Load is pressed.
  const filtersDirty = appliedFilters !== null
    && (Object.keys(draftFilters) as (keyof StudentListFilters)[]).some((k) => draftFilters[k] !== appliedFilters[k]);

  // Whether the list on screen was narrowed by any filter at all.
  const appliedIsFiltered = appliedFilters !== null && filtersToParams(appliedFilters).size > 0;

  // The only thing that reads the student list from the filter bar: freezes the
  // draft into the applied snapshot and goes back to page 1. A fresh object
  // every press, so pressing Load again with unchanged filters is a Refresh.
  function handleLoad() {
    clearCachedFetches(); // Load means "read it now"
    setAppliedFilters({ ...draftFilters });
    setPage(1);
  }

  function onCourseFilterChange(value: string) {
    const nextDeptOptions = value === "all"
      ? activeDepartments
      : activeDepartments.filter((d) => new Set(departmentsOfferingCourse(departments, courses, value).map((o) => o.id)).has(d.id));
    const deptStillValid = isDepartmentPickOffered(
      dropEmptyFeederGroups(buildDepartmentPickOptions(nextDeptOptions, departments, sectionDepartments), sectionDepartments),
      deptPick
    );
    const nextDept = deptStillValid ? deptFilter : "all";
    if (!deptStillValid) setDeptPick(DEPARTMENT_PICK_ALL);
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

  function onStudentTypeFilterChange(value: string) {
    setStudentTypeFilter(value);
  }

  function onPageSizeChange(value: number) {
    setPageSize(value);
    setPage(1);
  }

  const {
    selected, selectedIds, selectedCount, allPageSelected, somePageSelected, isSelectingAll,
    toggleSelectAllOnPage, toggleSelectOne, selectAllMatching, clearSelection,
  } = useStudentSelection(students, appliedFilters);

  function openAdd() {
    setEditTarget(null);
    setAddOpen(true);
  }

  function openEdit(s: StudentListItem) {
    setEditTarget(s);
    setAddOpen(true);
  }

  const logins = useStudentLogins({ selectedIds, students, reloadStudents, clearSelection });

  // Search and filters (and the Regd. No range), shown directly above the student list, below the number and section cards.
  const filtersBlock = (
    <StudentListFilterBar
      search={search} setSearch={setSearch} handleLoad={handleLoad}
      courseFilter={courseFilter} onCourseFilterChange={onCourseFilterChange} courseNames={courseNames}
      yearFilter={yearFilter} onYearFilterChange={onYearFilterChange} yearFilterOptions={yearFilterOptions}
      deptPick={deptPick} onDeptPickChange={onDeptPickChange} departmentPickOptions={departmentPickOptions}
      sectionFilter={sectionFilter} setSectionPick={setSectionPick} sectionOptions={sectionOptions}
      studentTypeFilter={studentTypeFilter} onStudentTypeFilterChange={onStudentTypeFilterChange}
      mentorFilter={mentorFilter} onMentorChange={(v, n) => { setMentorFilter(v); setMentorName(n); }} mentorOptions={mentorOptions} mentorName={mentorName}
      isFetching={isFetching} loaded={!!appliedFilters}
      rollFrom={rollFrom} setRollFrom={setRollFrom} rollTo={rollTo} setRollTo={setRollTo} filtersDirty={filtersDirty}
    />
  );
  const bulkBar = selectedCount > 0 && (
    <BulkActionBar
      selectedCount={selectedCount} allPageSelected={allPageSelected} total={total} isSelectingAll={isSelectingAll}
      onSelectAll={() => void selectAllMatching()} onClear={clearSelection}
      onCreateLogins={logins.createLogins} isCreatingLogins={logins.isBulkCreatingLogins}
    />
  );

  // Coming back to the list from a tab that changes students (promotion, detained / discontinued): read it again.
  function changeTab(next: StudentTabKey) {
    if (next === "roster" && (activeTab === "promotion" || activeTab === "detained")) setAppliedFilters((prev) => prev && { ...prev });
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
            ? "Move students to the next semester or the next year"
            : activeTab === "detained"
            ? "Manage students who are detained, discontinued or reinstated"
            : activeTab === "graduates"
            ? "List of students who have completed their programme"
            : undefined
        }
        tabs={<StudentsViewTabs tabs={STUDENT_TABS} value={activeTab} onChange={changeTab} />}
        actions={
          activeTab === "roster" ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}>
                <Download className="h-4 w-4 mr-2" />Export
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/college-office/students/import"><Upload className="h-4 w-4 mr-2" />Import</Link>
              </Button>
              <Button size="sm" onClick={openAdd}><Plus className="h-4 w-4 mr-2" />Add Student</Button>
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
      ) : activeTab === "graduates" ? (
        <GraduatedStudentsView showHeader={false} studentDetailHref={(id) => withListBack(`/college-office/students/${id}`, listUrl, LIST_PATH)} />
      ) : (
        <>
      {activeTab === "roster" && appliedFilters && overviewQuery !== null && (
        <StudentsOverview key={overviewQuery} query={overviewQuery} reloadKey={appliedFilters} onData={setOverviewRows} onFocusChange={setOverviewFocus} onOpen={setPanelId}
          beforeList={overviewFocus ? filtersBlock : undefined} />
      )}
      {!overviewFocus && filtersBlock}
      {bulkBar}
      <StudentQuickPanel
        showDownloadProfile={user?.realRole === "COLLEGE_ADMIN"}
        studentId={panelId}
        info={panelId ? overviewRows?.[panelId] ?? null : null}
        onClose={() => setPanelId(null)}
        onOpenProfile={(id) => router.push(withListBack(`/college-office/students/${id}`, listUrl, LIST_PATH))}
        onOpenAttendance={(id) => router.push(withListBack(`/college-office/students/${id}/attendance?name=${encodeURIComponent(overviewRows?.[id]?.n ?? "")}`, listUrl, LIST_PATH))}
      />

      {/* List */}
      {overviewFocus ? null : !appliedFilters ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <Users className="h-10 w-10 text-muted-foreground mb-3" />
          <p className="text-sm text-muted-foreground mb-4">Set filters (or none, for all students), then load the student list.</p>
          <Button onClick={handleLoad}>Load Students</Button>
        </div>
      ) : isLoading || (isFetching && students.length === 0 && total === 0) ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((i) => <div key={i} className="h-12 rounded-lg border bg-muted/30 animate-pulse" />)}
        </div>
      ) : students.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <Users className="h-10 w-10 text-muted-foreground mb-3" />
          <p className="font-medium">{appliedIsFiltered ? "No students match your filters" : "No students yet"}</p>
          <p className="text-sm text-muted-foreground mt-1 mb-4">
            {appliedIsFiltered ? "Try clearing the search or filters, then press Reload." : "Add a student manually or import a roster to get started."}
          </p>
          {!appliedIsFiltered && <Button onClick={openAdd}><Plus className="h-4 w-4 mr-2" />Add Student</Button>}
        </div>
      ) : (
        <Card>
          <StudentRosterTable
            students={students} departments={departments} page={page} pageSize={pageSize} isFetching={isFetching}
            selected={selected} allPageSelected={allPageSelected} somePageSelected={somePageSelected}
            toggleSelectAllOnPage={toggleSelectAllOnPage} toggleSelectOne={toggleSelectOne}
            onOpen={(id) => router.push(withListBack(`/college-office/students/${id}`, listUrl, LIST_PATH))}
            onDocuments={(id) => router.push(withListBack(`/college-office/students/${id}/documents`, listUrl, LIST_PATH))}
            onLogin={logins.createOrResetLogin}
            onEdit={openEdit}
          />
        </Card>
      )}

      {!isLoading && total > 0 && !overviewFocus && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={onPageSizeChange}
          disabled={isFetching}
        />
      )}
        </>
      )}

      <PermanentDeletionCard
        kind="student"
        onChanged={() => { clearSelection(); void reloadStudents(); }}
      />

      {/* ── Export ── */}
      <ExportStudentsDialog open={exportOpen} onOpenChange={setExportOpen} mode="college" departments={departments} courses={courses} years={years} mergeCourseColumn />

      {/* ── Add / Edit Student dialog ── */}
      <StudentFormDialog
        open={addOpen}
        onOpenChange={(o) => { setAddOpen(o); if (!o) setEditTarget(null); }}
        student={editTarget} rollEditable
        onSaved={() => { setAddOpen(false); setEditTarget(null); void reloadStudents(); }}
      />


      {logins.dialog}
    </div>
  );
}

export default function OfficeStudentsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading students...</div>}>
      <OfficeStudentsContent />
    </Suspense>
  );
}
