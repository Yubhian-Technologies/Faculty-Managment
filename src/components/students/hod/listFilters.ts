import type { StudentRow } from "./types";

// Students (view: cards, attendance, mentor, mobile - no allocation tools), Students Allocation (Distribute, select,
// Move / Assign, the incoming lists - a plain list), the live Strength report
// (components/students/StudentStrengthDashboard.tsx), Lab Batches, Semester Promotion and Detained & Discontinued
// (tabs, as on the Principal's Students Data page; their old pages /hod/students/batches, /hod/semester-promotion and
// /hod/detained-students still work).
export const HOD_VIEWS = [
  { key: "roster", label: "Students" },
  { key: "allocation", label: "Students Allocation" },
  { key: "strength", label: "Enrolled Students" },
  { key: "labBatches", label: "Lab Batches" },
  { key: "promotion", label: "Semester Promotion" },
  { key: "detained", label: "Detained & Discontinued" },
] as const;
export type HodView = (typeof HOD_VIEWS)[number]["key"];

// What the last Load asked for: the pickers are a draft, nothing is read until Load.
export type Applied = { view: string; dept: string; core: string; course: string; year: string; search: string; rollFrom: string; rollTo: string; mentor?: string; entry?: string; nonce: number };

/** The applied Department/Course/Year filters (or the incoming department) as query params. */
export function appliedParams(applied: Applied | null): URLSearchParams {
  const params = new URLSearchParams();
  if (!applied) return params;
  if (applied.rollFrom) params.set("rollFrom", applied.rollFrom);
  if (applied.rollTo) params.set("rollTo", applied.rollTo);
  if (applied.mentor && applied.mentor !== "all") params.set("mentor", applied.mentor);
  if (applied.entry && applied.entry !== "all") params.set("entry", applied.entry);
  if (applied.view !== "none") {
    params.set("incoming", applied.view);
    return params;
  }
  if (applied.dept !== "all") params.set("department", applied.dept);
  if (applied.core !== "all") params.set("coreDepartment", applied.core);
  if (applied.course !== "all") params.set("course", applied.course);
  if (applied.year !== "all") params.set("year", applied.year);
  return params;
}

/** The overview above the list follows the applied department roster only. */
export function overviewQueryOf(applied: Applied | null): string {
  const q = new URLSearchParams();
  if (!applied || applied.view !== "none") return "";
  if (applied.dept !== "all") q.set("department", applied.dept);
  if (applied.core !== "all") q.set("coreDepartment", applied.core);
  if (applied.course !== "all") q.set("course", applied.course);
  if (applied.year !== "all") q.set("year", applied.year);
  return q.toString();
}

/** Which rows the Department/Course/Year pickers keep in view - decides which SELECTED rows may still be acted on. */
export function matchesPickers(
  s: StudentRow,
  f: { rollupNames: string[] | null; core: string; course: string; year: string },
): boolean {
  // The manage table is this HOD's OWN roster only - a merely
  // cross-listed (accessLevel "secondary") student, pre-registered toward
  // one of this HOD's departments while still held by a Freshman's
  // Department elsewhere, isn't theirs to edit/assign yet. Surfaced
  // separately, view-only, via the Freshman's Department selector below.
  if (s.accessLevel === "secondary") return false;
  if (f.rollupNames && !f.rollupNames.includes(s.department)) return false;
  if (f.core !== "all" && s.secondaryDepartment !== f.core) return false;
  if (f.course !== "all" && s.course !== f.course) return false;
  if (f.year !== "all" && s.year !== Number(f.year)) return false;
  return true;
}
