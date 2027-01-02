"use client";

import { cachedFetch, REFERENCE_REUSE_MS } from "@/lib/client/cachedFetch";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { Suspense, useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LoadButton } from "@/components/shared/LoadButton";
import { Users, Pencil, Trash2, Plus, GraduationCap, UserCog, Eye } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PasswordConfirmDialog, passwordProblem, withPassword } from "@/components/shared/PasswordConfirmDialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FreshmanDepartmentBadge } from "@/components/shared/FreshmanDepartmentBadge";
import { toast } from "@/hooks/useToast";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import {
  resolveScopeDepartments, buildCourseGroups, managedBranchYearsMap, yearsInScope, managerEffectiveYears,
  mergeOwnDepartmentOptions, deriveHodScope,
} from "@/lib/departments/hodScope";
import { Pagination } from "@/components/shared/Pagination";
import { usePagination } from "@/hooks/usePagination";
import { getFreshmanDepartmentIds, type DepartmentWithId } from "@/lib/college/academicStructure";
import type { SectionListItem, Course, Department } from "@/types";
import { useListUrlSync } from "@/hooks/useListUrlSync";
import { buildListUrl, readListInt, readListString, withListBack } from "@/lib/listReturn";
import { useFacultyDesignations, withDesignation } from "@/hooks/useFacultyDesignations";

type SectionRow = SectionListItem;

const YEAR_PALETTE = [
  "bg-purple-50 border-purple-200 text-purple-800",
  "bg-blue-50 border-blue-200 text-blue-800",
  "bg-emerald-50 border-emerald-200 text-emerald-800",
  "bg-amber-50 border-amber-200 text-amber-800",
  "bg-rose-50 border-rose-200 text-rose-800",
  "bg-cyan-50 border-cyan-200 text-cyan-800",
];
const YEAR_BADGE_PALETTE = [
  "bg-purple-100 text-purple-700",
  "bg-blue-100 text-blue-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-cyan-100 text-cyan-700",
];
function yearColor(year: number) { return YEAR_PALETTE[(year - 1) % YEAR_PALETTE.length]; }
function yearBadge(year: number) { return YEAR_BADGE_PALETTE[(year - 1) % YEAR_BADGE_PALETTE.length]; }
function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

// Pure, module-level (not a hook) so both deptOptions and yearTabOptions can
// call it directly instead of one depending on the other's memoized result -
// the real departments in scope, never a grouping container (sub-department
// or common parent) itself. See useCascadeFilter's comment for the two shapes.
const STUDENT_FACULTY_RATIO = 15;
const LIST_PATH = "/hod/sections";
const SECTIONS_PAGE_SIZE = 12;
const PAGE_SIZES = [SECTIONS_PAGE_SIZE, 10, 20, 30, 50];

function HODSectionsContent() {
  const router = useRouter();
  // The course / year / department / branch filters and the page this list was
  // showing when a section was opened from it, or when the page was refreshed -
  // read once, on arrival; the list then mirrors them back into the URL (listUrl
  // below).
  const searchParams = useSearchParams();
  const [restored] = useState(() => ({
    course: readListString(searchParams, "course", "all"),
    year: readListInt(searchParams, "year", 0),
    department: readListString(searchParams, "department", "all"),
    subDepartment: searchParams.get("subDepartment") || null,
    owned: searchParams.get("owned") || null,
    branch: searchParams.get("branch") || null,
    page: readListInt(searchParams, "page", 1),
    pageSize: readListInt(searchParams, "pageSize", SECTIONS_PAGE_SIZE, { allowed: PAGE_SIZES }),
  }));
  const myDepartments = useMyDepartments();
  // An HOD running two or more departments at once gets a flat list of every
  // owned department (+ their own sub-departments/managed branches) instead
  // of the two-tier Sub-Department -> Branch cascade below, which is a
  // single-root-at-a-time shape - see mergeOwnDepartmentOptions.
  const isMultiDept = myDepartments.length > 1;
  const [sections, setSections] = useState<SectionRow[]>([]);
  const designationOf = useFacultyDesignations(sections.map((x) => x.facultyInchargeUid));
  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeCourseKey, setActiveCourseKey] = useState<string>(restored.course);
  const [activeYear, setActiveYear] = useState<number | "all">(restored.year > 0 ? restored.year : "all");
  const [deptFilter, setDeptFilter] = useState<string>(restored.department);
  // Which sub-department's managed branches are currently drilled into (the
  // two-tier chip flow below) - null until one is picked.
  const [subDeptFilter, setSubDeptFilter] = useState<string | null>(restored.subDepartment);
  // Which of THIS HOD's own top-level departments (primary or secondary -
  // myDepartments) is currently focused, for the multi-department "Your
  // Departments" chip row below - null shows every owned department combined.
  const [ownedDeptFilter, setOwnedDeptFilter] = useState<string | null>(restored.owned);
  // Which cross-listed branch (Section.secondaryDepartments) is focused, for
  // the "Branches" chip row below - null shows every branch this department
  // feeds combined. Distinct from deptFilter/subDeptFilter above: those narrow
  // by a section's OWNING department (s.department, e.g. "Physics" itself for
  // every section here), while this narrows by which real branch a shared-year
  // section feeds into (s.secondaryDepartments) - the dimension a department
  // like Physics that cross-lists directly (no sub-department layer, so
  // useCascadeFilter never applies) has no other way to filter by at all.
  const [secondaryDeptFilter, setSecondaryDeptFilter] = useState<string | null>(restored.branch);

  const [deleteTarget, setDeleteTarget] = useState<SectionRow | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const [sectionsRes, coursesRes, deptsRes] = await Promise.all([
        cachedFetch("/api/college/sections").then((r) => r.json() as Promise<{ sections: SectionRow[] }>),
        cachedFetch("/api/college/courses", REFERENCE_REUSE_MS).then((r) => r.json() as Promise<{ courses: Course[] }>),
        fetchDepartments().then((r) => r.json() as Promise<{ departments: Department[] }>),
      ]);
      setSections(sectionsRes.sections ?? []);
      setCourses((coursesRes.courses ?? []).sort((a, b) => a.name.localeCompare(b.name)));
      setDepartments(deptsRes.departments ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load sections" });
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Invoked through an async wrapper so the loader's setState calls aren't
  // reachable synchronously from the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    void (async () => { await load(); })();
  }, [load]);

  // Own department + its sub-departments - the branches this (sub-)HOD manages.
  // For a multi-department HOD this is their FIRST department only - the
  // two-tier cascade below is single-root, and is disabled entirely for them
  // (isGroupingContainer/useCascadeFilter both forced off below); deptOptions
  // is what actually drives their (flat) filter tabs in that case.
  const ownDept = useMemo(() => departments.find((d) => d.name === myDepartments[0]) ?? null, [departments, myDepartments]);
  // A grouping container (e.g. "BS-Maths" grouping IT + CSE under a Sub-HOD) is
  // not a real department, so it's never a section's owner.
  const isGroupingContainer = !isMultiDept && (ownDept?.managedDepartments?.length ?? 0) > 0;
  // Own department's sub-departments, split into the ones that group real
  // branches (BS-Maths managing IT/CSBS) and plain ones that don't.
  const groupingChildren = useMemo(
    () => (ownDept ? departments.filter((d) => d.parentDepartmentId === ownDept.id && (d.managedDepartments?.length ?? 0) > 0) : []),
    [departments, ownDept]
  );
  const plainChildren = useMemo(
    () => (ownDept ? departments.filter((d) => d.parentDepartmentId === ownDept.id && (d.managedDepartments?.length ?? 0) === 0) : []),
    [departments, ownDept]
  );
  // Main/common HOD case (e.g. "Basic Science"): their own department isn't a
  // grouping container itself, but has sub-departments and at least one of
  // them groups real branches - so browsing goes Sub-Department -> Department
  // instead of a flat list, and neither the common department nor its
  // sub-departments (both mere containers) are ever offered as a filter target.
  const useCascadeFilter = !isMultiDept && !isGroupingContainer && Boolean(ownDept?.hasSubDepartments) && groupingChildren.length > 0;
  // A department the Principal has explicitly flagged as never running its
  // own sections (Department.parentRunsOwnSections === false) is excluded the
  // same way a grouping container is - see resolveScopeDepartments.
  const ownHasNoSections = !isMultiDept && Boolean(ownDept?.hasSubDepartments) && ownDept?.parentRunsOwnSections === false;

  // Real departments this (sub-)HOD manages, feeding the branch filter tabs -
  // never a grouping container (sub-department or common parent) itself. A
  // multi-department HOD gets the union of every owned department's own scope
  // instead (flat, no cascade - see mergeOwnDepartmentOptions).
  const deptOptions = useMemo(
    () => (isMultiDept
      ? mergeOwnDepartmentOptions(departments, myDepartments)
      : resolveScopeDepartments(ownDept, departments, isGroupingContainer, useCascadeFilter, groupingChildren, plainChildren, ownHasNoSections)),
    [isMultiDept, myDepartments, departments, ownDept, isGroupingContainer, useCascadeFilter, groupingChildren, plainChildren, ownHasNoSections]
  );

  // Each of THIS HOD's own top-level departments (myDepartments - the first is
  // "Primary", any rest "Secondary"), resolved to its FULL real scope (itself
  // plus its own sub-departments/managed branches, via deriveHodScope) - not
  // just an exact name match, since a department with sub-departments never
  // owns sections directly itself (see resolveScopeDepartments). Powers the
  // "Your Departments" chip row: a plain name-match filter would show zero
  // sections for a secondary department that groups branches, which is
  // exactly the confusion this row exists to clear up.
  const ownedDeptScopes = useMemo(
    () => (isMultiDept
      ? myDepartments.map((name) => ({ name, realNames: new Set(deriveHodScope(departments, name).deptOptions.map((d) => d.name)) }))
      : []),
    [isMultiDept, myDepartments, departments]
  );
  const activeOwnedScope = useMemo(
    () => (ownedDeptFilter ? ownedDeptScopes.find((s) => s.name === ownedDeptFilter) ?? null : null),
    [ownedDeptFilter, ownedDeptScopes]
  );
  // Clicking a department in that row jumps straight to ALL of its sections -
  // clearing the branch/course/year filters below rather than leaving some of
  // them stuck on a value that belonged to whatever was selected before.
  function selectOwnedDept(name: string | null) {
    setOwnedDeptFilter(name);
    setDeptFilter("all");
    setSubDeptFilter(null);
    setSecondaryDeptFilter(null);
    setActiveCourseKey("all");
    setActiveYear("all");
  }

  // The department/branch filter tabs - the real departments this (sub-)HOD
  // manages (never a grouping container), union-ed with any real department
  // already present on a loaded section so none is unreachable by a tab.
  // Narrowed to the focused owned department's own branches (ownedDeptFilter)
  // when one is picked from the "Your Departments" row above, so the two rows
  // read as a Department -> Branch drill-down for a multi-department HOD.
  const scopeDepartments = useMemo(() => {
    const names = new Set(deptOptions.map((d) => d.name));
    for (const s of sections) if (s.department && s.department !== ownDept?.name) names.add(s.department);
    let list = Array.from(names).filter(Boolean).sort();
    if (activeOwnedScope) list = list.filter((n) => activeOwnedScope.realNames.has(n));
    return list;
  }, [deptOptions, sections, ownDept, activeOwnedScope]);

  // A sub-department never owns a course of its own (it shares its parent's),
  // so `load()`'s default own-scope course fetch resolves to either ownDept
  // (plain HOD) or ownDept's parent (sub-HOD) - it never reaches a MANAGED
  // branch's own Course doc (e.g. IT's own "Bachelor of Technology"). Whenever
  // deptOptions includes something beyond ownDept itself, fetch each of those
  // departments' courses explicitly and merge them in, so the course tabs and
  // Add Section's course list both cover every real branch in scope.
  //
  // A genuinely foreign feeder (e.g. "Physics" cross-listing straight to this
  // HOD's "IT", with no sub-department/managed-branch layer at all) is never
  // in deptOptions either - sections GET still returns its sections
  // (accessLevel "secondary"), but without also fetching ITS Course doc, that
  // section's catalog course never resolves to the same group as IT's own
  // matching course, so it falls back to its raw courseId as its own group
  // key instead of collapsing into one shared course tab.
  const foreignFeederDeptNames = useMemo(() => {
    const inScope = new Set(deptOptions.map((d) => d.name));
    const names = new Set<string>();
    for (const s of sections) {
      if (s.accessLevel === "secondary" && s.department && !inScope.has(s.department)) names.add(s.department);
    }
    return names;
  }, [sections, deptOptions]);
  const extraCourseFetchDepts = useMemo(() => {
    const list = deptOptions.filter((d) => d.id !== ownDept?.id);
    for (const name of foreignFeederDeptNames) {
      const dept = departments.find((d) => d.name === name);
      if (dept && !list.some((d) => d.id === dept.id)) list.push(dept);
    }
    return list;
  }, [deptOptions, ownDept, foreignFeederDeptNames, departments]);
  const needsExtraCourseFetch = extraCourseFetchDepts.length > 0;
  useEffect(() => {
    if (!needsExtraCourseFetch) return;
    let cancelled = false;
    void (async () => {
      try {
        const lists = await Promise.all(
          extraCourseFetchDepts.map((d) =>
            fetch(`/api/college/courses?departmentId=${encodeURIComponent(d.id)}`)
              .then((r) => r.json() as Promise<{ courses: Course[] }>)
              .then((j) => j.courses ?? [])
          )
        );
        if (cancelled) return;
        setCourses((prev) => {
          const byId = new Map(prev.map((c) => [c.id, c]));
          for (const list of lists) for (const c of list) byId.set(c.id, c);
          return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
        });
      } catch {
        // Non-fatal - the default own-scope fetch from load() already covers the common case.
      }
    })();
    return () => { cancelled = true; };
  }, [needsExtraCourseFetch, extraCourseFetchDepts]);

  // The HOD's Course list unions courses across every related department - a
  // department fed by another (e.g. CSE fed by Basic Science's shared first-year
  // course) surfaces the feeder's course alongside its own. Both instances carry
  // the SAME catalog course, so without collapsing they render as two identical
  // "Bachelor of Technology" tabs, each filtering only the sections that happen
  // to store that particular course-doc id - splitting one program in two.
  // Group by catalog course (falling back to the normalized name for legacy
  // courses created before the catalog existed) and remember every underlying
  // course-doc id so a single tab filters sections across all of them.
  const courseGroups = useMemo(() => buildCourseGroups(courses), [courses]);

  const ownDeptIds = useMemo(
    () => new Set(myDepartments.map((n) => departments.find((d) => d.name === n)?.id).filter((id): id is string => !!id)),
    [myDepartments, departments]
  );

  function openCreate() {
    // Carry whichever department is currently being filtered on into the form,
    // so "Add Section" continues with the department already on screen instead
    // of resetting to whatever happens to come first. `deptFilter` names a real
    // department; with only a grouping sub-department picked (cascade shape,
    // deptFilter still "all") that sub-department is carried instead, which
    // seeds its own Department step.
    const scopedName = deptFilter !== "all" ? deptFilter : subDeptFilter;
    const scopedId = scopedName ? departments.find((d) => d.name === scopedName)?.id : undefined;
    const params = new URLSearchParams();

    const group = activeCourseKey !== "all" ? courseGroups.find((g) => g.key === activeCourseKey) ?? null : null;
    if (group) {
      // Prefer one of this HOD's own department's instance of the course so a
      // created section's stored courseId lines up with their department
      // rather than a feeder's - both share the same catalog, so year options
      // are identical.
      const own = group.courseIds.find((id) => ownDeptIds.has(courses.find((c) => c.id === id)?.departmentId ?? ""));
      params.set("courseId", own ?? group.courseIds[0]);
    }
    if (scopedId) params.set("departmentId", scopedId);

    const qs = params.toString();
    router.push(`/hod/sections/new${qs ? `?${qs}` : ""}`);
  }

  /** Null when done (other refusals are toasts); a wrong password returns its message. */
  async function handleDelete(password: string): Promise<string | null> {
    if (!deleteTarget) return null;
    try {
      const res = await fetch(`/api/college/sections/${deleteTarget.id}`, withPassword("DELETE", password));
      const json = await res.json().catch(() => ({})) as { error?: string; code?: string };
      const problem = passwordProblem(json);
      if (problem) return problem;
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to delete" });
        return null;
      }
      toast({ variant: "success", title: `Section ${deleteTarget.name} deleted` });
      setDeleteTarget(null);
      void load();
    } catch {
      toast({ variant: "destructive", title: "Network error" });
    }
    return null;
  }

  const activeGroup = activeCourseKey !== "all" ? courseGroups.find((g) => g.key === activeCourseKey) ?? null : null;
  const activeCourseIds = activeGroup ? new Set(activeGroup.courseIds) : null;

  // Whether THIS (sub-)HOD actually views branches through a managed
  // relationship - as the main common HOD via the cascade, or as a sub-HOD who
  // IS the grouping container. A plain HOD (e.g. CSE's own dedicated HOD) is
  // neither, even when CSE happens to be managed by some sub-department
  // elsewhere for a shared year - that shared year is never theirs to see, so
  // a managed branch's years must never apply to their own department for them.
  const viewsManagedBranchYears = useCascadeFilter || isGroupingContainer;

  // Year filter tabs follow the department's assigned years ("Years Taught"),
  // not the raw course span - so a department teaching [1,2,3] shows only those,
  // mirroring what the Add Section dropdown now offers. When a specific branch
  // tab is active, use that branch's assigned years (unioned with its managing
  // sub-department's, for a managed branch); otherwise union every department
  // in this (sub-)HOD's scope. Falls back to the full course span when nothing
  // is assigned yet.
  // Read straight off courseGroups/activeCourseKey (both provably stable -
  // courseGroups is itself memoized, activeCourseKey a plain string) rather
  // than off activeGroup: the React Compiler can't see inside
  // buildCourseGroups to prove the group object is never mutated afterwards,
  // and bails out of optimizing the whole component when a memo depends on
  // something it can't rule that out for.
  const activeDurationYears = useMemo(
    () => (activeCourseKey !== "all" ? courseGroups.find((g) => g.key === activeCourseKey)?.durationYears ?? 0 : 0),
    [courseGroups, activeCourseKey]
  );
  // Only a real catalog course (not a legacy, pre-catalog one - see
  // CourseGroup) can have a per-course academic-structure override; a legacy
  // group falls back to each department's flat fields, same as always.
  const activeCatalogId = useMemo(
    () => (activeCourseKey !== "all" ? courseGroups.find((g) => g.key === activeCourseKey)?.catalogId : undefined),
    [courseGroups, activeCourseKey]
  );
  const yearTabOptions = useMemo(() => {
    if (!activeDurationYears) return [] as number[];
    const courseYears = Array.from({ length: activeDurationYears }, (_, i) => i + 1);
    // Recomputed per active course - cheap enough (a college's department
    // count is small) to compute inline rather than its own memo.
    const managedBranchYearsForActiveCourse = managedBranchYearsMap(departments, activeCatalogId);

    if (deptFilter !== "all") {
      // A specific branch is the active filter - its own years for this
      // course, plus whatever shared year its manager contributes.
      const relevant = departments.filter((d) => d.name === deptFilter);
      // A branch reached only by being managed (not this HOD's own / a true child) contributes just
      // the manager's shared year(s) - never its own later years, which are its own HOD's.
      const directNames = new Set([ownDept?.name, ...plainChildren.map((d) => d.name), ...groupingChildren.map((d) => d.name)]);
      const managedOnly = new Set(
        viewsManagedBranchYears && !directNames.has(deptFilter) && managedBranchYearsForActiveCourse.has(deptFilter) ? [deptFilter] : []
      );
      return yearsInScope(activeDurationYears, relevant, managedBranchYearsForActiveCourse, viewsManagedBranchYears, activeCatalogId, departments, managedOnly);
    }

    if (viewsManagedBranchYears) {
      // Nothing (or only a sub-department) picked yet - covers BOTH shapes
      // that reach branches through a managed relationship: the main common
      // HOD browsing "All Departments" via the cascade (subDeptFilter may or
      // may not be set), and a sub-department's OWN HOD logged in directly
      // (isGroupingContainer - subDeptFilter is never set for them, so
      // `manager` resolves straight to their own department). Either way,
      // only the shared structure's own years for this course are "in view"
      // here. A managed branch's own later years (e.g. EEE's own years 2-4 of
      // a B.Tech Basic Science - English only shares year 1 of) belong to
      // that branch's own dedicated HOD, not to the manager, and only become
      // relevant once that specific branch is picked above (the deptFilter
      // branch below) - unioning every managed branch's own years in here is
      // exactly what let this page offer years the manager was never
      // assigned for a course.
      const manager = subDeptFilter ? groupingChildren.find((c) => c.name === subDeptFilter) : ownDept;
      if (!manager) return [];
      const managerYears = managerEffectiveYears(manager, departments, activeCatalogId);
      // No Years Taught for the manager = no years (never every year of the course).
      return courseYears.filter((y) => managerYears.includes(y));
    }

    const relevant = resolveScopeDepartments(ownDept, departments, isGroupingContainer, useCascadeFilter, groupingChildren, plainChildren, ownHasNoSections);
    return yearsInScope(activeDurationYears, relevant, managedBranchYearsForActiveCourse, viewsManagedBranchYears, activeCatalogId, departments);
  }, [
    activeDurationYears, activeCatalogId, deptFilter, departments, ownDept, useCascadeFilter, groupingChildren,
    plainChildren, isGroupingContainer, ownHasNoSections, viewsManagedBranchYears, subDeptFilter,
  ]);

  // courseId -> catalogId, so each section (which only stores courseId) can be
  // resolved against its OWN course's per-course scope - a department's years
  // are decided per course (Department.courseScopes), so a section's
  // visibility must follow its own course's catalogId, not a single flat
  // per-department value (that was the bug: an M.Tech section in a department
  // whose OTHER course, e.g. B.Tech, has different years would be wrongly
  // hidden/shown based on the wrong course's years).
  const catalogIdByCourseId = useMemo(() => {
    const m = new Map<string, string | undefined>();
    for (const c of courses) m.set(c.id, c.catalogId);
    return m;
  }, [courses]);

  const deptByName = useMemo(() => {
    const m = new Map<string, Department>();
    for (const d of departments) m.set(d.name, d);
    return m;
  }, [departments]);

  // Names of every one of the college's shared/common first-year departments
  // (there can be more than one, independent of each other - see
  // getFreshmanDepartmentIds's own doc-comment) - used to annotate the
  // department filter tabs the same way the per-card badge marks them
  // (FreshmanDepartmentBadge), without re-deriving the structure per tab.
  const freshmanDeptNames = useMemo(() => {
    const ids = getFreshmanDepartmentIds(departments as DepartmentWithId[]);
    return new Set(departments.filter((d) => ids.has(d.id)).map((d) => d.name));
  }, [departments]);

  // Each section is scoped to the years its OWN department teaches THAT
  // section's own course (managerEffectiveYears - per-course override, falling
  // back to the department's legacy flat fields/parent chain). A section whose
  // year that course no longer covers (e.g. narrowed after the section was
  // created) drops out of the view, so the list tracks the Principal's year
  // selection. A department/course with nothing resolved yet is left
  // unrestricted. A managed branch also stays visible for any year its
  // managing sub-department teaches for that course, even though the branch's
  // own years don't include it - but only for a viewer who actually reaches it
  // that way (viewsManagedBranchYears); the branch's own dedicated HOD stays
  // strictly within its own resolved years.
  const yearScopedSections = useMemo(() => sections.filter((s) => {
    // A read-only section is one sections GET has already decided belongs to
    // this department while being owned by its shared-year manager. The year
    // scoping here exists to hide a department's own stale years, not to
    // second-guess that - without this the section would be fetched and then
    // immediately filtered away, which is the whole bug: CSE's HOD could not
    // see the 1st year CSE sections Basic Science runs for them, because
    // CSE's own assigned years are 2-4.
    if (s.accessLevel === "secondary") return true;
    const dept = deptByName.get(s.department);
    const catalogId = catalogIdByCourseId.get(s.courseId);
    const assigned = dept ? managerEffectiveYears(dept, departments, catalogId) : [];
    if (assigned.length === 0 || assigned.includes(s.year)) return true;
    const branchYears = managedBranchYearsMap(departments, catalogId).get(s.department) ?? [];
    return viewsManagedBranchYears && branchYears.includes(s.year);
  }), [sections, deptByName, catalogIdByCourseId, departments, viewsManagedBranchYears]);

  // The course + owned-department scoped universe, BEFORE the branch filter
  // itself narrows it further - what the "Branches" row's own counts (and its
  // "All" chip) are computed against, so picking a branch never moves the
  // baseline the other chips report against.
  const courseAndOwnedScopedSections = useMemo(
    () => yearScopedSections.filter((s) => {
      if (activeOwnedScope && !activeOwnedScope.realNames.has(s.department)) return false;
      if (activeCourseIds && !activeCourseIds.has(s.courseId)) return false;
      return true;
    }),
    [yearScopedSections, activeOwnedScope, activeCourseIds]
  );

  // The year tabs the scope resolves, unioned with any year a read-only
  // section actually occupies. Those years are by definition outside this
  // department's own assigned ones (that is why the manager owns them), so
  // without the union such a section would be reachable under "All" and have
  // no year tab of its own - present but unfindable.
  const visibleYearTabs = useMemo(() => {
    const set = new Set<number>(yearTabOptions);
    for (const sec of courseAndOwnedScopedSections) {
      if (sec.accessLevel === "secondary") set.add(sec.year);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [yearTabOptions, courseAndOwnedScopedSections]);
  // Every real branch a section in view feeds into (Section.secondaryDepartments,
  // 0 or 1 entries per section - see sectionLabel.ts), with a live count each -
  // e.g. Physics cross-listing straight to IT/ME with no sub-department layer,
  // where deptFilter/scopeDepartments can't tell those sections apart at all
  // since every one of them is owned by "Physics" itself. Empty (row hidden)
  // for a department that doesn't cross-list, unchanged from before this existed.
  const secondaryDeptCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of courseAndOwnedScopedSections) {
      for (const n of s.secondaryDepartments ?? []) if (n) m.set(n, (m.get(n) ?? 0) + 1);
    }
    return m;
  }, [courseAndOwnedScopedSections]);
  const secondaryDeptOptions = useMemo(
    () => Array.from(secondaryDeptCounts.keys()).sort(),
    [secondaryDeptCounts]
  );

  // Live section count per owned department (Your Departments row) - counted
  // across that department's full scope (ownedDeptScopes), same year-scoped
  // universe as the summary strip above.
  const ownedDeptCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const { name, realNames } of ownedDeptScopes) {
      m.set(name, yearScopedSections.filter((s) => realNames.has(s.department)).length);
    }
    return m;
  }, [ownedDeptScopes, yearScopedSections]);

  // Sub-department drill-down (only reachable when useCascadeFilter is active):
  // with a sub-department picked but no specific branch yet, show every section
  // across every branch it manages; once a branch chip is picked, deptFilter
  // narrows to that one branch same as the flat (non-cascading) case below.
  const subDeptBranchNames = useMemo(() => {
    if (!subDeptFilter) return null;
    const dept = groupingChildren.find((c) => c.name === subDeptFilter);
    return dept ? new Set(dept.managedDepartments ?? []) : new Set<string>();
  }, [subDeptFilter, groupingChildren]);

  // The cascade as ONE dropdown: each grouping sub-department with the branches it manages listed
  // under it. A pick is still the same (subDeptFilter, deptFilter) pair the two dropdowns used to set.
  const CASCADE_SEP = "\u001f";
  const cascadeValue = subDeptFilter
    ? (deptFilter === "all" ? `sub${CASCADE_SEP}${subDeptFilter}` : `br${CASCADE_SEP}${subDeptFilter}${CASCADE_SEP}${deptFilter}`)
    : deptFilter;
  function pickCascade(v: string) {
    const [kind, a, b] = v.split(CASCADE_SEP);
    if (kind === "sub") { setSubDeptFilter(a); setDeptFilter("all"); return; }
    if (kind === "br") { setSubDeptFilter(a); setDeptFilter(b); return; }
    setSubDeptFilter(null); setDeptFilter(v);
  }

  const filteredSections = yearScopedSections.filter((s) => {
    if (activeOwnedScope && !activeOwnedScope.realNames.has(s.department)) return false;
    if (activeCourseIds && !activeCourseIds.has(s.courseId)) return false;
    if (secondaryDeptFilter && !(s.secondaryDepartments ?? []).includes(secondaryDeptFilter)) return false;
    if (activeGroup && activeYear !== "all" && s.year !== activeYear) return false;
    if (deptFilter !== "all") {
      if (s.department !== deptFilter) return false;
    } else if (subDeptBranchNames && !subDeptBranchNames.has(s.department)) {
      return false;
    }
    return true;
  });

  // Group by course, then by year within each course. Sections keyed by the
  // collapsed course group (not the raw course-doc id) so two instances of the
  // same catalog course - e.g. a feeder's and the fed department's "Bachelor of
  // Technology" - land in one group instead of two identically-labeled cards.
  const groupKeyByCourseId = new Map<string, string>();
  for (const cg of courseGroups) for (const id of cg.courseIds) groupKeyByCourseId.set(id, cg.key);
  type Group = { key: string; courseName: string; year: number; sections: SectionRow[] };
  const groups: Group[] = [];
  for (const s of filteredSections) {
    const gk = groupKeyByCourseId.get(s.courseId) ?? s.courseId;
    let g = groups.find((x) => x.key === gk && x.year === s.year);
    if (!g) {
      g = { key: gk, courseName: s.courseName ?? "Unknown Course", year: s.year, sections: [] };
      groups.push(g);
    }
    g.sections.push(s);
  }
  groups.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.year - b.year);

  // Paginated over the flat section list (in group order), so a page can end
  // mid-group; the group header keeps its FULL-group counts either way.
  const sectionPager = usePagination(groups.flatMap((g) => g.sections), SECTIONS_PAGE_SIZE, { page: restored.page, pageSize: restored.pageSize });

  // The list's own URL: the filters and page above. Kept in the address bar so a
  // refresh or the browser's Back button restores them, and carried to a section's
  // page in `?back=` so its Back button returns to the same view. (The page is
  // clamped to the data, so until the sections arrive the restored one is kept.)
  const listUrl = buildListUrl(
    LIST_PATH,
    {
      course: activeCourseKey, year: activeYear === "all" ? 0 : activeYear, department: deptFilter,
      subDepartment: subDeptFilter, owned: ownedDeptFilter, branch: secondaryDeptFilter,
      page: isLoading ? restored.page : sectionPager.page, pageSize: sectionPager.pageSize,
    },
    { course: "all", year: 0, department: "all", page: 1, pageSize: SECTIONS_PAGE_SIZE }
  );
  useListUrlSync(listUrl, LIST_PATH);
  const pageSectionIds = new Set(sectionPager.pageItems.map((x) => x.id));
  const pageGroups = groups
    .map((g) => ({ g, shown: g.sections.filter((x) => pageSectionIds.has(x.id)) }))
    .filter((x) => x.shown.length > 0);

  const totalStudents = yearScopedSections.reduce((sum, s) => sum + (s.studentCount ?? 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Section Management"
        description="Create and manage sections, assign faculty in-charges, and monitor student enrolment."
        actions={
          <Button onClick={openCreate} disabled={courses.length === 0}>
            <Plus className="h-4 w-4 mr-2" />Add Section
          </Button>
        }
      />

      {!isLoading && courses.length === 0 && (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No courses have been set up for your department yet. Ask the Principal to add courses under Departments before creating sections.
        </div>
      )}

      {/* Summary strip */}
      <div className="flex flex-wrap gap-4 text-sm">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <GraduationCap className="h-4 w-4" />
          <span>Total Sections: <strong className="text-foreground">{yearScopedSections.length}</strong></span>
        </div>
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Users className="h-4 w-4" />
          <span>Total Students: <strong className="text-foreground">{totalStudents}</strong></span>
        </div>
        {totalStudents > 0 && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <UserCog className="h-4 w-4" />
            <span>
              Faculty Required <span className="text-xs">(1:{STUDENT_FACULTY_RATIO} Student–Faculty Ratio)</span>:{" "}
              <strong className="text-foreground">{Math.ceil(totalStudents / STUDENT_FACULTY_RATIO)}</strong>
            </span>
          </div>
        )}
      </div>

      {/* "Your Departments" row - only for an HOD heading more than one
          department at once. Every owned department (primary + secondary) gets
          its own chip with a live section count, so it's immediately obvious
          which departments/sections belong to this login. Clicking a chip jumps
          straight to ALL of that department's sections, clearing the branch/
          course/year filters below rather than leaving the view accidentally
          narrowed to whatever was picked before. */}
      {isMultiDept && (
        <div className="flex gap-2 flex-wrap items-center rounded-lg border bg-muted/20 p-3">
          <span className="text-xs font-medium text-muted-foreground mr-1">Your departments:</span>
          <button
            onClick={() => selectOwnedDept(null)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
              ownedDeptFilter === null
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background border-border hover:bg-muted"
            }`}
          >
            All departments · {yearScopedSections.length}
          </button>
          {myDepartments.map((name, idx) => (
            <button
              key={name}
              onClick={() => selectOwnedDept(name)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm border transition-colors ${
                ownedDeptFilter === name
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background border-border hover:bg-muted"
              }`}
            >
              {name}
              <span
                className={`rounded-full px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide ${
                  ownedDeptFilter === name ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground"
                }`}
              >
                {idx === 0 ? "Primary" : "Secondary"}
              </span>
              <span className="opacity-75">· {ownedDeptCounts.get(name) ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      {/* Course filter - a dropdown rather than one pill per course, so this
          row stays compact as the college's course catalog grows. Picking
          any value (including "All Courses") resets Year/Branch the same way
          every option here always has. */}
      {courses.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Course:</span>
          <Select
            value={activeCourseKey}
            onValueChange={(v) => { setActiveCourseKey(v); setActiveYear("all"); setSecondaryDeptFilter(null); }}
          >
            <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Courses</SelectItem>
              {courseGroups.map((g) => (
                <SelectItem key={g.key} value={g.key}>{g.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* "Branches" row - only for a department that cross-lists sections
          straight to real branches (Section.secondaryDepartments), e.g.
          Physics feeding IT and ME with no sub-department layer between them.
          Every section here is owned by Physics itself (s.department), so the
          Department/branch tabs below can never tell them apart - this is the
          only place that filters by which branch a section actually feeds. */}
      {secondaryDeptOptions.length > 0 && (
        <div className="flex gap-2 flex-wrap items-center rounded-lg border bg-muted/20 p-3">
          <span className="text-xs font-medium text-muted-foreground mr-1">Branches:</span>
          <button
            onClick={() => setSecondaryDeptFilter(null)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
              secondaryDeptFilter === null
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background border-border hover:bg-muted"
            }`}
          >
            All branches · {courseAndOwnedScopedSections.length}
          </button>
          {secondaryDeptOptions.map((name) => (
            <button
              key={name}
              onClick={() => setSecondaryDeptFilter(name)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                secondaryDeptFilter === name
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background border-border hover:bg-muted"
              }`}
            >
              {name} · {secondaryDeptCounts.get(name) ?? 0}
            </button>
          ))}
        </div>
      )}

      {/* Department / branch filter - dropdown(s) rather than one pill per
          department, so this row stays compact as more departments/branches
          get added. Two shapes, same as before pills:
          - Main/common HOD (useCascadeFilter): a Sub-Department dropdown -
            never the common department or a sub-department itself, since
            neither owns sections directly. Picking a grouping sub-department
            reveals a second Branch dropdown, just the real branches it
            manages (e.g. BS-Maths -> IT, CSBS) - this only appears once the
            first is picked, i.e. course, then department, then branch.
          - Everyone else (plain HOD, or a Sub-HOD logged in directly): the
            existing flat dropdown - own department plus every branch grouped
            under them, so a Sub-HOD can jump between the departments assigned
            to them (All, CSE, IT, ...). */}
      {useCascadeFilter ? (
        <>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">Department:</span>
            <Select value={cascadeValue} onValueChange={pickCascade}>
              <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Departments</SelectItem>
                {plainChildren.map((c) => <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>)}
                {groupingChildren.flatMap((c) => [
                  <SelectItem key={c.id} value={`sub${CASCADE_SEP}${c.name}`}>{c.name}</SelectItem>,
                  ...Array.from(new Set(c.managedDepartments ?? [])).sort().map((name) => (
                    <SelectItem key={`${c.id}-${name}`} value={`br${CASCADE_SEP}${c.name}${CASCADE_SEP}${name}`} className="pl-8">{name}</SelectItem>
                  )),
                ])}
              </SelectContent>
            </Select>
          </div>
        </>
      ) : (
        scopeDepartments.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">Department:</span>
            <Select value={deptFilter} onValueChange={setDeptFilter}>
              <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Departments</SelectItem>
                {scopeDepartments.map((d) => (
                  <SelectItem key={d} value={d}>{d}{freshmanDeptNames.has(d) ? " · Freshman's Department" : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )
      )}

      {/* Year filter tabs (only when a specific course is selected) */}
      {activeGroup && (
        <div className="flex gap-2 flex-wrap">
          {(["all", ...visibleYearTabs] as (number | "all")[]).map((y) => (
            <button
              key={y}
              onClick={() => setActiveYear(y)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                activeYear === y
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background border-border hover:bg-muted"
              }`}
            >
              {y === "all" ? "All Years" : ordinalYear(y)}
            </button>
          ))}
        </div>
      )}

      <div className="flex justify-end">
        <LoadButton dirty={false} loading={isLoading} onClick={() => void load()} />
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 rounded-xl border bg-muted/30 animate-pulse" />
          ))}
        </div>
      )}

      {/* Empty state - keyed off the year-scoped set so a department whose only
          sections fall outside its assigned years doesn't render a blank page. */}
      {!isLoading && courses.length > 0 && yearScopedSections.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <GraduationCap className="h-10 w-10 text-muted-foreground mb-3" />
          <p className="font-medium">{sections.length === 0 ? "No sections yet" : "No sections for the assigned years"}</p>
          <p className="text-sm text-muted-foreground mt-1 mb-4">
            {sections.length === 0
              ? "Create your first section to get started"
              : "This department's sections fall outside its currently assigned years."}
          </p>
          <Button onClick={openCreate}><Plus className="h-4 w-4 mr-2" />Add Section</Button>
        </div>
      )}

      {/* Sections grouped by course + year */}
      {!isLoading && groups.length > 0 && (
        <div className="space-y-8">
          {pageGroups.map(({ g, shown }) => {
            const sts = g.sections.reduce((s, r) => s + (r.studentCount ?? 0), 0);
            const req = sts > 0 ? Math.ceil(sts / STUDENT_FACULTY_RATIO) : 0;
            return (
              <div key={`${g.key}_${g.year}`}>
                <div className="flex items-center gap-3 mb-3">
                  <h2 className="font-semibold text-base">
                    {activeCourseKey === "all" ? `${g.courseName} · ${ordinalYear(g.year)}` : ordinalYear(g.year)}
                  </h2>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${yearBadge(g.year)}`}>
                    {g.sections.length} section{g.sections.length !== 1 ? "s" : ""} · {sts} students
                    {req > 0 && <span className="ml-1 opacity-75">· {req} faculty needed</span>}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {shown.map((sec) => (
                    <div
                      key={sec.id}
                      className={`rounded-xl border-2 p-5 flex flex-col gap-3 ${yearColor(sec.year)}`}
                    >
                      {/* Header row */}
                      <div className="flex items-start justify-between">
                        <Link href={withListBack(`/hod/sections/${sec.id}`, listUrl, LIST_PATH)} className="hover:underline">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-2xl font-semibold tracking-tight">{sec.name}</p>
                            {sec.accessLevel === "secondary" && (
                              <Badge variant="secondary" className="text-xs">View only</Badge>
                            )}
                            {sec.department && deptByName.get(sec.department) && (
                              <FreshmanDepartmentBadge
                                departmentId={deptByName.get(sec.department)!.id}
                                allDepartments={departments as DepartmentWithId[]}
                              />
                            )}
                          </div>
                          {/* Regulation shown here (not just inside Edit Section) so it's
                              visible at a glance regardless of the Edit form's own picker -
                              omitted entirely for a section with none set, rather than
                              showing an empty/dash placeholder. */}
                          <p className="text-sm opacity-70 mt-0.5">
                            {sec.batch}{sec.regulation ? ` · ${sec.regulation}` : ""}
                          </p>
                        </Link>
                        <div className="flex gap-1">
                          <button
                            onClick={() => router.push(withListBack(`/hod/sections/${sec.id}`, listUrl, LIST_PATH))}
                            className="p-1.5 rounded-md hover:bg-black/10 transition-colors"
                            title="View students"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          {sec.accessLevel !== "secondary" && (
                            <>
                              <button
                                onClick={() => router.push(withListBack(`/hod/sections/${sec.id}/edit`, listUrl, LIST_PATH))}
                                className="p-1.5 rounded-md hover:bg-black/10 transition-colors"
                                title="Edit section"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() => setDeleteTarget(sec)}
                                className="p-1.5 rounded-md hover:bg-red-200/60 transition-colors text-red-700"
                                title="Delete section"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Faculty incharge */}
                      <div className="flex items-center gap-2">
                        <UserCog className="h-4 w-4 opacity-50 shrink-0" />
                        <span className="text-sm">
                          {sec.facultyInchargeName
                            ? <strong>{withDesignation(sec.facultyInchargeName, designationOf(sec.facultyInchargeUid))}</strong>
                            : <span className="opacity-50 italic">No incharge assigned</span>
                          }
                        </span>
                      </div>

                      {/* Student intake + faculty ratio */}
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 opacity-50 shrink-0" />
                        <span className="text-sm">
                          <strong>{sec.studentCount ?? 0}</strong> students
                        </span>
                      </div>
                      {(sec.studentCount ?? 0) > 0 && (
                        <div className="flex items-center gap-2 mt-0.5">
                          <GraduationCap className="h-4 w-4 opacity-50 shrink-0" />
                          <span className="text-sm">
                            <strong>{Math.ceil((sec.studentCount ?? 0) / STUDENT_FACULTY_RATIO)}</strong> faculty needed
                            <span className="text-xs opacity-60 ml-1">(1:{STUDENT_FACULTY_RATIO})</span>
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          <Pagination
            page={sectionPager.page}
            pageSize={sectionPager.pageSize}
            total={sectionPager.total}
            onPageChange={sectionPager.setPage}
            onPageSizeChange={sectionPager.setPageSize}
          />
        </div>
      )}

      {/* ── Delete Confirm ── */}
      <PasswordConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={`Delete Section ${deleteTarget?.name ?? ""}?`}
        description={
          (deleteTarget?.studentCount ?? 0) > 0
            ? `This section has ${deleteTarget?.studentCount} student(s). Remove all students before deleting.`
            : `This will permanently delete Section ${deleteTarget?.name ?? ""} (${deleteTarget?.batch ?? ""}). This cannot be undone.`
        }
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function HODSectionsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading sections...</div>}>
      <HODSectionsContent />
    </Suspense>
  );
}
