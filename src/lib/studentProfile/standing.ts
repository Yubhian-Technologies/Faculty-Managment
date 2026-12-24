import type { StudentProfile } from "./assemble";

// Pure (no Firestore): read by the PDF in the browser and by the QR record on the server, so both print the same CGPA.

/** The CGPA the profile prints: the latest published semester's. Withheld there (a backlog under the college's
 *  show rule) = withheld now - an older semester's CGPA is never passed off as the current one. */
export function cgpaStanding(p: Pick<StudentProfile, "results">): { cgpa: number | null; withheld: boolean; semester: number | null; year: number | null } {
  const sems = p.results?.semesters ?? [];
  const last = sems[sems.length - 1];
  if (!last) return { cgpa: null, withheld: false, semester: null, year: null };
  return { cgpa: last.cgpaWithheld ? null : last.cgpa ?? null, withheld: !!last.cgpaWithheld, semester: last.semester, year: last.year ?? null };
}
