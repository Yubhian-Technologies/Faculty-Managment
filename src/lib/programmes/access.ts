import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { cleanTerm } from "@/lib/openElectives/enrollmentRules";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import type { StudentRecord } from "@/types";
import { loadOfferings, type Offering, type ProgrammeTerm } from "./server";

// Who may do what on the Honors / Minors tab. A student is added by their OWN HOD / Timetable Incharge; a class's
// faculty and periods belong to the department that offers the subject.

export type Authority = Awaited<ReturnType<typeof enrollAuthority>>;

export const managesClass = (auth: Authority, o: Offering) =>
  auth.canEnroll({ department: o.department, year: o.year } as StudentRecord);

export async function programmeContext(
  db: Firestore, session: { collegeId: string; uid: string; role: string }, q: { year: unknown; semester: unknown },
): Promise<{ error: string; status: number } | { term: ProgrammeTerm; year: number; auth: Authority; offerings: Offering[] }> {
  const year = Number(q.year);
  if (!Number.isInteger(year) || year < 1) return { error: "Select a year.", status: 400 };
  const term = cleanTerm(await resolveCollegeAcademicYear(db, session.collegeId), q.semester);
  if (!term.ok) return { error: term.error, status: 400 };
  const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
  if (!auth.any) return { error: "You do not have access to Honors and Minor classes.", status: 403 };
  const offerings = await loadOfferings(db, session.collegeId, year, term.semester);
  return { term: { academicYear: term.academicYear, semester: term.semester }, year, auth, offerings };
}

export function programmeErrorResponse(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
