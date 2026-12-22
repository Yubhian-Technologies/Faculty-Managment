import { UNIT_LABEL_BY_HEAD_ROLE } from "@/lib/attendance/collegeStaffUnits";

// Office units: the sections of the college office that are not academic departments - Exam Cell, IQAC, Library ...
// Non-technical (office) supporting staff belong to one of these instead of a department. A person's unit is stored the
// way a department is (`department` on their staff record and login = the unit's name), so every place that already
// reads `department` keeps working. The built-in units (College Office, Exam Cell, Library, Training & Placement) have a
// head login of their own and are always there; the college adds its own beside them (IQAC, Accounts, ...) in
// Settings > Office Units. Pure rules here; the route and the settings card use them.

export const MAX_OFFICE_UNITS = 30;
export const MAX_UNIT_NAME = 60;

/** The units every college has (each has a head login that marks its staff's attendance). */
export function builtInOfficeUnits(): string[] {
  return Object.values(UNIT_LABEL_BY_HEAD_ROLE).filter((v): v is string => !!v);
}

/** "  IQAC   Cell " -> "IQAC Cell" */
export function cleanUnitName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Validates the college's own list. Built-in names are dropped (they are always there), repeats are dropped, and a name
 * that is already an academic department is refused (it would make a person's "unit" read as a department).
 */
export function cleanOfficeUnits(raw: unknown, academicDepartmentNames: readonly string[]): { ok: true; units: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "units must be a list of names." };
  const builtIn = builtInOfficeUnits();
  const units: string[] = [];
  for (const item of raw) {
    const name = cleanUnitName(item);
    if (!name) continue;
    if (name.length > MAX_UNIT_NAME) return { ok: false, error: `A unit name can be at most ${MAX_UNIT_NAME} characters ("${name.slice(0, 20)}...").` };
    if (builtIn.some((b) => same(b, name)) || units.some((u) => same(u, name))) continue;
    if (academicDepartmentNames.some((d) => same(d, name))) return { ok: false, error: `"${name}" is already an academic department - pick a different name for the office unit.` };
    units.push(name);
  }
  if (units.length > MAX_OFFICE_UNITS) return { ok: false, error: `At most ${MAX_OFFICE_UNITS} office units.` };
  return { ok: true, units };
}

/** Every unit name: the built-in ones, then the college's own. */
export function allOfficeUnits(custom: readonly string[]): string[] {
  const builtIn = builtInOfficeUnits();
  return [...builtIn, ...custom.filter((c) => !builtIn.some((b) => same(b, c)))];
}

/** True when `department` (a staff record's department) names an office unit rather than an academic department. */
export function isOfficeUnitName(department: string | null | undefined, custom: readonly string[]): boolean {
  const d = cleanUnitName(department);
  return !!d && allOfficeUnits(custom).some((u) => same(u, d));
}
