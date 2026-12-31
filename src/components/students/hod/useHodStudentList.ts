import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cachedFetch, clearCachedFetches, REFERENCE_REUSE_MS } from "@/lib/client/cachedFetch";
import type { MentorOptions } from "@/components/students/MentorFilterSelect";
import { toast } from "@/hooks/useToast";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { departmentPickValue, parseDepartmentPick } from "@/lib/departments/departmentPickTree";
import { HOD_STUDENTS_LIST_PATH, buildHodStudentsListUrl, type parseHodStudentsListState } from "@/lib/students/hodListReturn";
import type { AcademicYear, Course, Department } from "@/types";
import { appliedParams, type Applied } from "./listFilters";
import type { SectionRow, StudentRow } from "./types";

/** The HOD list: its pickers, what was loaded, paging, the address bar and the small collections beside it. */
export function useHodStudentList(restored: ReturnType<typeof parseHodStudentsListState>) {
  // Only the CURRENT PAGE of the roster (or of the read-only incoming list) is
  // ever held here - never the whole department. The list is fetched on Load
  // and paged on the server (see lib/students/hodPagedList.ts); everything that
  // used to be derived from the full list now has its own on-demand source.
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [unassignedTotal, setUnassignedTotal] = useState(0);
  const [page, setPage] = useState(restored.page);
  const [pageSize, setPageSize] = useState(restored.pageSize);
  // A restored list loads itself on arrival (no second press of Load), so it
  // starts out loading rather than flashing the empty state.
  const [isFetching, setIsFetching] = useState(restored.load);
  const [search, setSearch] = useState(restored.search);
  // The pickers below are a DRAFT; nothing is read until Load. `applied` is what the last Load asked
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
        cachedFetch("/api/college/courses", REFERENCE_REUSE_MS).then((r) => r.json() as Promise<{ courses?: Course[] }>).catch(() => ({ courses: [] })),
        cachedFetch("/api/college/academic-years", REFERENCE_REUSE_MS).then((r) => r.json() as Promise<{ academicYears?: AcademicYear[] }>).catch(() => ({ academicYears: [] })),
        cachedFetch("/api/college/students?hodMeta=1").then((r) => r.json() as Promise<{ departmentNames?: string[]; freshmanDepartments?: string[] }>),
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
      const res = await cachedFetch("/api/college/sections").then((r) => r.json() as Promise<{ sections: SectionRow[] }>);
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
  const filterQuery = useCallback((): URLSearchParams => appliedParams(applied), [applied]);

  const executeLoad = useCallback(async (targetPage: number, targetSize: number) => {
    const seq = ++requestSeq.current;
    setIsFetching(true);
    try {
      const params = filterQuery();
      params.set("page", String(targetPage));
      params.set("pageSize", String(targetSize));
      if (applied?.search) params.set("search", applied.search);
      if (freshNext.current) { params.set("fresh", "1"); freshNext.current = false; }
      const res = await cachedFetch(`/api/college/students?${params.toString()}`);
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
        const res = await cachedFetch(`/api/college/students?${params.toString()}`);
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
    clearCachedFetches(); // Load means "read it now"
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
      const meta = await cachedFetch("/api/college/students?hodMeta=1").then((r) => r.json() as Promise<{ departmentNames?: string[]; freshmanDepartments?: string[] }>);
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

  return {
    students, total, unassignedTotal, page, pageSize, isFetching, search, onSearchChange, mentorFilter, setMentorFilter,
    mentorName, setMentorName, mentorOptions, entryFilter, setEntryFilter, applied, setApplied, hasLoaded, appliedView,
    metaDepartmentNames, exportOpen, setExportOpen, freshmanDeptOptions, sections, departments, courses, academicYears,
    isLoading, deptPick, setDeptPick, deptFilter, coreDeptFilter, courseFilter, setCourseFilter, yearFilter, setYearFilter,
    freshmanView, setFreshmanView, rollFrom, setRollFrom, rollTo, setRollTo, sectionsLoaded, loadSections,
    filterQuery, listUrl, showPage, filtersChanged, handleLoad, reload,
  };
}
