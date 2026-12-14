import { resolveDepartmentCourseScope } from "@/lib/college/academicStructure";
import { managerTeachingYears, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import type { ClassRow } from "./classFilter";

// Which departments run each section. A section is filed under one department,
// but it is also a class of:
//  - that department's parent, when the parent has no sections of its own (e.g. Artificial Intelligence);
//  - a shared-year department (e.g. Basic Science - English) that manages or
//    cross-lists the filing department and teaches that year of that course.

export type OwnerDepartment = DepartmentYearRow & { name?: string; secondaryDepartments?: string[] };
export interface OwnerCourse { id: string; name?: string; departmentId?: string; catalogId?: string }
export interface OwnerSection { id: string; name?: string; year?: number; department?: string; courseId?: string; courseName?: string }

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

export function classRows(sections: OwnerSection[], departments: OwnerDepartment[], courses: OwnerCourse[]): ClassRow[] {
  const byName = new Map(departments.map((d) => [norm(d.name), d]));
  const byId = new Map(departments.map((d) => [d.id, d]));
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const parentOf = (d: OwnerDepartment | undefined) => (d?.parentDepartmentId ? byId.get(d.parentDepartmentId) : undefined);
  // A parent with sections of its own (ECE over EVT) reports only those.
  const filedUnder = new Set(sections.map((s) => norm(s.department)));

  return sections.map((s) => {
    const filed = byName.get(norm(s.department));
    const course = courseById.get(s.courseId ?? "");
    const courseName = course?.name ?? s.courseName;
    const year = Number(s.year);
    const owners = new Set<string>();
    const add = (d: OwnerDepartment | undefined) => {
      if (d?.name) owners.add(d.name);
      const parent = parentOf(d);
      if (parent?.name && !filedUnder.has(norm(parent.name))) owners.add(parent.name);
    };
    if (s.department) owners.add(s.department);
    add(filed);

    // The filing department, or its parent, is what a shared-year department groups.
    const grouped = [s.department, parentOf(filed)?.name].map(norm).filter(Boolean);
    for (const d of departments) {
      const catalogId = course?.catalogId;
      const names = [...(d.managedDepartments ?? []), ...(resolveDepartmentCourseScope(d as never, catalogId).secondaryDepartments ?? [])].map(norm);
      if (!names.some((n) => grouped.includes(n))) continue;
      // Only for a programme it (or its parent) actually holds - a shared B.Tech year is not the branch's M.Tech.
      const holders = [d.id, parentOf(d)?.id];
      const holds = courses.some(
        (c) => holders.includes(c.departmentId) && (catalogId && c.catalogId ? c.catalogId === catalogId : norm(c.name) === norm(courseName))
      );
      if (holds && managerTeachingYears(departments, d, catalogId).includes(year)) add(d);
    }

    return { id: s.id, name: s.name, year, department: s.department, courseName, departments: [...owners] };
  });
}
