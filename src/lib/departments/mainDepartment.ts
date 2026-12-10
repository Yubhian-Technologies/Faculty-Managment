/**
 * The MAIN department's name for a department: itself when it has no parent, otherwise the top of its
 * `parentDepartmentId` chain (e.g. a sub-department "AI & ML" -> "Artificial Intelligence").
 *
 * Used where a heading must name the main department while the section still belongs to the
 * sub-department (the timetable's "DEPARTMENT OF ..." line; its "BRANCH :" line keeps the branch).
 * An unknown name or a broken chain gives the name back unchanged, so a heading is never blanked.
 */
export function mainDepartmentName(
  departments: { id: string; name: string; parentDepartmentId?: string }[],
  name: string | undefined
): string {
  const start = name?.trim() ?? "";
  if (!start) return "";
  const key = start.toLowerCase();
  let current = departments.find((d) => d.name.trim().toLowerCase() === key);
  if (!current) return start;
  const seen = new Set<string>();
  while (current.parentDepartmentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent: { id: string; name: string; parentDepartmentId?: string } | undefined =
      departments.find((d) => d.id === current!.parentDepartmentId);
    if (!parent) break;
    current = parent;
  }
  return current.name;
}
