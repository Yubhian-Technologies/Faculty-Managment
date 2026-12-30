import { useMemo } from "react";
import { yearOptionsForCourse, yearOptionsForDepartment } from "@/components/students/RosterFieldInputs";
import { useSectionDepartmentState } from "@/hooks/useSectionDepartments";
import { noOwnSectionsChildren, type DepartmentWithId } from "@/lib/college/academicStructure";
import { selectableYears } from "@/lib/college/courseYears";
import { buildDepartmentPickOptions, departmentPickValue, parseDepartmentPick } from "@/lib/departments/departmentPickTree";
import { rollupDepartmentNamesForPick } from "@/lib/departments/departmentTree";
import type { AcademicYear, Course, Department } from "@/types";
import type { StudentRow } from "./types";

/** What the Course / Department / Year pickers offer, and Export's departments and courses. */
export function useHodFilterOptions({
  metaDepartmentNames, departments, courses, academicYears, students, deptFilter, courseFilter, yearFilter, setYearFilter, setCourseFilter, setDeptPick,
}: {
  metaDepartmentNames: string[]; departments: Department[]; courses: Course[]; academicYears: AcademicYear[]; students: StudentRow[];
  deptFilter: string; courseFilter: string; yearFilter: string;
  setYearFilter: (v: string) => void; setCourseFilter: (v: string) => void; setDeptPick: (v: string) => void;
}) {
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

  return { courseNames, departmentPickOptions, yearFilterOptions, deptFilterRollupNames, exportDepartments, exportCourses, onCourseFilterChange, onDeptPickChange };
}
