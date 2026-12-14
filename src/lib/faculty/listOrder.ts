import { allPreviousExperienceEntries, experienceBreakdown } from "./experienceCalc";
import { facultyDisplayName } from "./facultyDisplayName";

// The default order of a faculty list (the HOD's register, the Principal's lists, the College Office list):
//   1. the HOD (every person holding an HOD seat) at the top,
//   2. then the Principal, when the list has them,
//   3. then everyone else by TOTAL experience (internal at this college + external, overlaps counted once) - highest first.
// Ties (and people with no experience, who count as 0) fall back to the name so the order never jumps around.
//
// Who holds which seat comes with each row as `seatRoleCodes` (added by GET /api/college/faculty?withSeats=1). A list that did
// not ask for seats simply has no HOD / Principal to pin and is ordered by internal experience alone.
// Only the default: when a person picks a sort arrow on the page, that choice wins.

type Row = Record<string, unknown>;

export type SeatRank = 0 | 1 | 2;

export function seatRank(f: Row): SeatRank {
  const roles = Array.isArray(f.seatRoleCodes) ? (f.seatRoleCodes as unknown[]) : [];
  if (roles.includes("HOD")) return 0;
  if (roles.includes("PRINCIPAL")) return 1;
  return 2;
}

/** Years served here since the Date of Joining (0 with no joining date, or a joining date in the future). */
export function internalExperienceYears(f: Row): number {
  return experienceBreakdown(
    allPreviousExperienceEntries(f.academicProfile as Parameters<typeof allPreviousExperienceEntries>[0]),
    f.joiningDate as Parameters<typeof experienceBreakdown>[1],
  ).internal;
}

/** Internal + external experience in years, the same Total the register shows. */
export function totalExperienceYears(f: Row): number {
  return experienceBreakdown(
    allPreviousExperienceEntries(f.academicProfile as Parameters<typeof allPreviousExperienceEntries>[0]),
    f.joiningDate as Parameters<typeof experienceBreakdown>[1],
  ).total;
}

/**
 * The HOD's own arrangement (lib/faculty/facultyOrder.ts stamps `orderRank` on rows of a department that has one):
 * arranged rows come first, grouped by department then by position; rows with no rank (a department nobody arranged)
 * come after, left to the default order. Members the HOD's list doesn't name tie at the end of their department.
 */
export function compareOrderRank(a: unknown, b: unknown): number {
  const x = a as Row;
  const y = b as Row;
  const rx = typeof x.orderRank === "number";
  const ry = typeof y.orderRank === "number";
  if (!rx || !ry) return rx === ry ? 0 : rx ? -1 : 1;
  const dept = String(x.department ?? "").localeCompare(String(y.department ?? ""));
  return dept !== 0 ? dept : (x.orderRank as number) - (y.orderRank as number);
}

/**
 * For a list whose own order is by name (or department then name): shows each department's people in that department's
 * arranged order. Nothing changes while no department in the list has an arrangement - the list keeps its order exactly.
 * Once one does, the list reads department by department (A-Z), the arranged departments in their arranged order (anyone the
 * arrangement doesn't name after the named ones) and the others as they were. `rank` is the person's position in their
 * department's arrangement (`orderRank`, see lib/faculty/facultyOrder.ts); no rank = not named.
 * A list with its own priority (`group`: "teaches this subject" first, "busy" last, ...) keeps it: people of different groups never
 * trade places, the groups stay in the order they first appear, and the arrangement applies inside each group.
 * Stable, never mutates `rows`, and the same for every list that uses it - so the order an HOD or the Principal arranged is
 * the order every such list shows.
 */
export function arrangeByDepartmentOrder<T>(rows: readonly T[], get: (row: T) => { department?: unknown; rank?: unknown; group?: unknown }): T[] {
  const groupIndex = new Map<string, number>();
  const items = rows.map((row, index) => {
    const g = get(row);
    const key = String(g.group ?? "");
    if (!groupIndex.has(key)) groupIndex.set(key, groupIndex.size);
    return { row, index, group: groupIndex.get(key)!, dept: String(g.department ?? "").trim(), rank: typeof g.rank === "number" ? g.rank : undefined };
  });
  const arranged = new Set(items.filter((x) => x.rank !== undefined).map((x) => x.dept));
  if (arranged.size === 0) return [...rows];
  return items
    .sort((a, b) => {
      if (a.group !== b.group) return a.group - b.group;
      if (a.dept !== b.dept) {
        if (!a.dept || !b.dept) return a.dept ? -1 : 1; // people with no department last
        return a.dept.localeCompare(b.dept);
      }
      if (arranged.has(a.dept)) {
        const ra = a.rank ?? Number.POSITIVE_INFINITY;
        const rb = b.rank ?? Number.POSITIVE_INFINITY;
        if (ra !== rb) return ra < rb ? -1 : 1;
      }
      return a.index - b.index;
    })
    .map((x) => x.row);
}

/** Array.sort() comparator: the HOD's arrangement when there is one, else HOD, then Principal, then total experience (highest first), then name. */
export function compareDefaultFacultyOrder(a: unknown, b: unknown): number {
  const x = a as Row;
  const y = b as Row;
  const arranged = compareOrderRank(x, y);
  if (arranged !== 0) return arranged;
  const rank = seatRank(x) - seatRank(y);
  if (rank !== 0) return rank;
  const diff = totalExperienceYears(y) - totalExperienceYears(x);
  if (diff !== 0) return diff;
  return facultyDisplayName(x as { legalName?: string; honorific?: string }).localeCompare(facultyDisplayName(y as { legalName?: string; honorific?: string }));
}
