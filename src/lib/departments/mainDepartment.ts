type Dept = { id: string; name: string; code?: string; parentDepartmentId?: string };

/**
 * The MAIN department for a department name: itself when it has no parent, otherwise the top of its
 * `parentDepartmentId` chain (e.g. a sub-department "AI & ML" -> "Artificial Intelligence"). Null when
 * the name is not a known department.
 *
 * Used where a heading must name the main department while the section still belongs to the
 * sub-department (the timetable's "DEPARTMENT OF ..." line and its "HOD-<code>" signature; the
 * "BRANCH :" line keeps the branch).
 */
export function mainDepartment(departments: Dept[], name: string | undefined): Dept | null {
  const key = name?.trim().toLowerCase();
  if (!key) return null;
  let current = departments.find((d) => d.name.trim().toLowerCase() === key);
  if (!current) return null;
  const seen = new Set<string>();
  while (current.parentDepartmentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent: Dept | undefined = departments.find((d) => d.id === current!.parentDepartmentId);
    if (!parent) break;
    current = parent;
  }
  return current;
}

/** The main department's name; the name given back unchanged when unknown, so a heading is never blanked. */
export function mainDepartmentName(departments: Dept[], name: string | undefined): string {
  return mainDepartment(departments, name)?.name ?? name?.trim() ?? "";
}

/** The main department's short code ("AI"), or "" when unknown / it has none. */
export function mainDepartmentCode(departments: Dept[], name: string | undefined): string {
  return mainDepartment(departments, name)?.code?.trim() ?? "";
}
