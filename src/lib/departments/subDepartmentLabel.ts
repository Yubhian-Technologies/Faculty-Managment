// "Working as" entries for a sub-department: "Head of the Department - Computer Science and Business System" reads
// "Head of the Department - IT (Computer Science & Business System)" so it is clear whose
// sub-department it is. A sub-department whose own name already says its parent ("CSE [CYBER SECURITY]" under
// "COMPUTER SCIENCE AND ENGINEERING" / CSE, "BASIC SCIENCE - PHYSICS") is left as it is. Display only: no department
// is renamed and nothing is stored.

interface DeptLike { id?: string; name?: string; code?: string; parentDepartmentId?: string | null }

const norm = (s: string | undefined | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** True when the sub-department's name already names its parent (by full name, or by the parent's code as a word). */
export function nameMentionsParent(childName: string, parent: DeptLike): boolean {
  const child = norm(childName);
  const parentName = norm(parent.name);
  if (parentName && child.includes(parentName)) return true;
  const code = norm(parent.code);
  return !!code && child.split(" ").includes(code);
}

/** The label to show for a department's "Working as" entry: "Parent (Child)" for a sub-department, else the name. */
export function subDepartmentDisplayName(name: string, departments: readonly DeptLike[]): string {
  const dept = departments.find((d) => d.name === name);
  const parent = dept?.parentDepartmentId ? departments.find((d) => d.id === dept.parentDepartmentId) : undefined;
  if (!parent?.name || nameMentionsParent(name, parent)) return name;
  // The parent by its short code (IT) and the sub-department with "and" shown as "&": IT (Computer Science & Business System).
  return `${parent.code?.trim() || parent.name} (${name.replace(/\band\b/gi, "&")})`;
}

/** Rewrites the HOD contexts' labels ("<prefix> - <department>") with the department's display name. */
export function decorateContextLabels<C extends { key: string; label: string }>(
  contexts: C[],
  departmentOfContext: (key: string) => string | null,
  departments: readonly DeptLike[],
): C[] {
  if (departments.length === 0) return contexts;
  return contexts.map((c) => {
    const dept = departmentOfContext(c.key);
    if (!dept) return c;
    const shown = subDepartmentDisplayName(dept, departments);
    if (shown === dept) return c;
    const suffix = ` - ${dept}`;
    return c.label.endsWith(suffix) ? { ...c, label: `${c.label.slice(0, -suffix.length)} - ${shown}` } : c;
  });
}
