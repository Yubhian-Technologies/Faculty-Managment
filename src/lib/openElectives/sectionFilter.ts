// The Section filter of the Electives screens: the sections that really hold students (waiting or enrolled), each
// shown with its department when the list spans more than one department.

export interface SectionRow { department?: string; section?: string }

/** One value per department + section; students with no section share the empty-section value. */
export const sectionKey = (r: SectionRow): string => `${r.department ?? ""}|${r.section ?? ""}`;

export function sectionOptions(rows: SectionRow[]): { value: string; label: string }[] {
  const keys = new Map<string, SectionRow>();
  for (const r of rows) if (!keys.has(sectionKey(r))) keys.set(sectionKey(r), r);
  const manyDepartments = new Set([...keys.values()].map((r) => r.department ?? "")).size > 1;
  return [...keys.entries()]
    .map(([value, r]) => {
      const name = r.section ? `Section ${r.section}` : "No Section";
      return { value, label: manyDepartments && r.department ? `${r.department} - ${name}` : name };
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** All rows when no section is picked; otherwise only that department + section. */
export function inSection<T extends SectionRow>(rows: T[], picked: string): T[] {
  return picked ? rows.filter((r) => sectionKey(r) === picked) : rows;
}
