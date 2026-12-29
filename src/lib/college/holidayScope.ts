// Holidays given to only some years of study and / or branches (Holiday.years / Holiday.departments). Pure.
//
//   Students / classes: a scoped holiday closes a class only when the class's year is in `years` (none = any
//   year) AND its branch is in `departments` (none = any branch). A section's branches are its department and
//   the branch it feeds (`secondaryDepartments`, e.g. a 1st-year Basic Science section feeding CSE).
//   Faculty: off only when `departments` names their department (every year of it). A years-only holiday is for
//   students alone - the faculty of every branch still teach the other years.
//   Nothing chosen = the whole college, exactly as before. A students-only holiday (appliesTo STUDENTS) is never a
//   faculty day off, scoped or not.
//
// ponytail: branches are matched by department NAME (what sections and faculty records hold); a department
// rename doesn't rewrite saved holidays - re-pick the branch on the holiday if one is renamed.

export interface HolidayScopeFields {
  years?: number[];
  departments?: string[];
  appliesTo?: string;
}

/** The class a question is about: its year and branch names (department + the branch it feeds). */
export interface ClassScope {
  year: number;
  departments: string[];
  /** The class's course - what Mid exam days are matched by (lib/midTimetable/examDays.ts). */
  courseId?: string;
}

export function isScopedHoliday(h: HolidayScopeFields): boolean {
  return !!(h.years?.length || h.departments?.length);
}

/** A section's scope: `{ year, department, secondaryDepartments }` -> ClassScope. */
export function classScopeOf(section: { year?: number; courseId?: string; department?: string; secondaryDepartments?: string[] }): ClassScope {
  return {
    ...(section.courseId ? { courseId: section.courseId } : {}),
    year: Number(section.year) || 0,
    departments: [section.department ?? "", ...(section.secondaryDepartments ?? [])].filter(Boolean),
  };
}

/**
 * Does this holiday close classes for `who`? Whole-college holidays: always. Scoped: only for a matching class;
 * with no class given (a college-wide question) a scoped holiday does NOT close the day - other classes run.
 */
export function holidayAppliesToClass(h: HolidayScopeFields, who?: ClassScope | null): boolean {
  if (!isScopedHoliday(h)) return true;
  if (!who) return false;
  if (h.years?.length && !h.years.includes(who.year)) return false;
  if (h.departments?.length) {
    const mine = new Set(who.departments.map(norm));
    if (!h.departments.some((d) => mine.has(norm(d)))) return false;
  }
  return true;
}

/** Is this holiday a day off for a faculty member of `department`? (unknown department: whole-college ones only.) */
export function holidayAppliesToFaculty(h: HolidayScopeFields, department?: string | null): boolean {
  if (h.appliesTo === "STUDENTS") return false;
  if (!isScopedHoliday(h)) return true;
  if (!h.departments?.length || !department) return false;
  return h.departments.some((d) => norm(d) === norm(department));
}

/** Request body -> stored fields. Years 1..8 (whole numbers); branches must be the college's departments. */
export function cleanHolidayScope(
  body: { years?: unknown; departments?: unknown },
  departmentNames: string[]
): { ok: true; years: number[]; departments: string[] } | { ok: false; error: string } {
  const years = Array.isArray(body.years) ? body.years.map(Number) : [];
  if (years.some((y) => !Number.isInteger(y) || y < 1 || y > 8)) return { ok: false, error: "Select valid years." };
  const known = new Map(departmentNames.map((n) => [norm(n), n]));
  const raw = Array.isArray(body.departments) ? body.departments.map((d) => String(d)) : [];
  const departments: string[] = [];
  for (const d of raw) {
    const name = known.get(norm(d));
    if (!name) return { ok: false, error: `Branch "${d}" is not a department of this college.` };
    if (!departments.includes(name)) departments.push(name);
  }
  return { ok: true, years: [...new Set(years)].sort((a, b) => a - b), departments: departments.sort() };
}

/** "Year I, III · CSE, ECE"; "" for a whole-college holiday. */
export function holidayScopeLabel(h: HolidayScopeFields): string {
  const roman = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
  const parts: string[] = [];
  if (h.years?.length) parts.push(`Year ${h.years.map((y) => roman[y] ?? String(y)).join(", ")}`);
  if (h.departments?.length) parts.push(h.departments.join(", "));
  return parts.join(" · ");
}

function norm(s: string): string {
  return s.trim().toUpperCase();
}
